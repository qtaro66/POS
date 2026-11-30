using System.Text.Json;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<ManualDrawerLease?> ClaimManualDrawerAsync(string branch, string worker, DateTimeOffset now,
        TimeSpan duration, CancellationToken token)
    {
        ValidateReportId(branch); ValidateReportId(worker); RequireClosingReportUtc(now);
        if (duration <= TimeSpan.Zero || duration > TimeSpan.FromHours(1)) { throw new ArgumentException("Invalid drawer lease duration."); }
        // Expiration never returns an event to Pending. Even a pre-send crash is
        // terminal, so an operator must make another explicitly authorized request.
        using (var expired = CreateCommand("""
            SELECT request_id FROM manual_drawer_events WHERE branch_id=$branch
                AND status IN ('Pending','Dispatching') AND lease_owner IS NOT NULL ORDER BY rowid;
            """))
        {
            expired.Parameters.AddWithValue("$branch", branch);
            var requests = new List<string>();
            await using (var reader = await expired.ExecuteReaderAsync(token))
            {
                while (await reader.ReadAsync(token))
                {
                    if (reader.GetValue(0) is not string request) { throw InvalidDrawerEvent(); }
                    requests.Add(request);
                }
            }
            foreach (var request in requests)
            {
                var record = await ReadDrawerRecordAsync(branch, request, token) ?? throw InvalidDrawerEvent();
                if (record.Expires <= now)
                { await SetDrawerTerminalAsync(record, record.Status == "Dispatching" ? "Unknown" : "Failed", now, token); }
            }
        }
        string? next;
        using (var read = CreateCommand("""
            SELECT request_id FROM manual_drawer_events WHERE branch_id=$branch AND status='Pending'
                AND lease_owner IS NULL ORDER BY rowid LIMIT 1;
            """))
        {
            read.Parameters.AddWithValue("$branch", branch);
            var value = await read.ExecuteScalarAsync(token);
            if (value is null) { return null; }
            next = value as string ?? throw InvalidDrawerEvent();
        }
        var selected = await ReadDrawerRecordAsync(branch, next, token) ?? throw InvalidDrawerEvent();
        var leaseToken = Guid.NewGuid().ToString("D"); var expires = now.Add(duration);
        using var claim = CreateCommand("""
            UPDATE manual_drawer_events SET lease_owner=$worker,lease_token=$lease,lease_expires_at=$expires
            WHERE drawer_event_id=$event AND branch_id=$branch AND status='Pending' AND lease_owner IS NULL;
            """);
        claim.Parameters.AddWithValue("$worker", worker); claim.Parameters.AddWithValue("$lease", leaseToken);
        claim.Parameters.AddWithValue("$expires", DrawerTime(expires)); claim.Parameters.AddWithValue("$event", selected.Receipt.DrawerEventId);
        claim.Parameters.AddWithValue("$branch", branch);
        if (await claim.ExecuteNonQueryAsync(token) != 1) { throw InvalidDrawerEvent(); }
        return new(branch, selected.Receipt.DrawerEventId, worker, leaseToken, expires, selected.Receipt, selected.Printer,
            Convert.FromHexString(selected.Printer.DrawerPulseCommandHex!));
    }

    private async Task<DrawerRecord?> ReadOwnedDrawerLeaseAsync(ManualDrawerLease lease, DateTimeOffset now, CancellationToken token)
    {
        ArgumentNullException.ThrowIfNull(lease); ValidateReportId(lease.BranchId); ValidateReportId(lease.WorkerId); RequireClosingReportUtc(now);
        var record = await ReadDrawerRecordAsync(lease.BranchId, lease.Receipt.RequestId, token);
        if (record is null || record.Receipt != lease.Receipt || record.Receipt.DrawerEventId != lease.DrawerEventId ||
            record.Owner != lease.WorkerId || record.Token != lease.LeaseToken || record.Expires != lease.LeaseExpiresAt || record.Expires <= now)
        { return null; }
        if (DrawerHash(JsonSerializer.Serialize(lease.Printer)) != record.ProfileHash ||
            !lease.Pulse.Span.SequenceEqual(Convert.FromHexString(record.Printer.DrawerPulseCommandHex!)))
        { throw InvalidDrawerEvent(); }
        return record;
    }

    internal async Task<bool> BeginManualDrawerDispatchAsync(ManualDrawerLease lease, DateTimeOffset now, CancellationToken token)
    {
        var record = await ReadOwnedDrawerLeaseAsync(lease, now, token);
        if (record is null || record.Status != "Pending") { return false; }
        var configuration = await ReadDrawerConfigurationAsync(lease.BranchId, now, token);
        if (!configuration.Readiness.ConfigurationReady || configuration.Printer is null ||
            configuration.Readiness.StoreSessionId != record.Receipt.StoreSessionId || configuration.Readiness.ShiftId != record.Receipt.ShiftId ||
            DrawerHash(JsonSerializer.Serialize(configuration.Printer)) != record.ProfileHash)
        {
            await SetDrawerTerminalAsync(record, "Failed", now, token); return false;
        }
        using var begin = CreateCommand("UPDATE manual_drawer_events SET status='Dispatching',attempt_count=1 WHERE drawer_event_id=$event;");
        begin.Parameters.AddWithValue("$event", record.Receipt.DrawerEventId); await begin.ExecuteNonQueryAsync(token);
        await AppendDrawerAuditAsync(record.Command, record.Receipt, "Dispatching", 1, now, token);
        return true;
    }

    internal async Task<bool> CompleteManualDrawerAsync(ManualDrawerLease lease, string outcome, DateTimeOffset now, CancellationToken token)
    {
        if (outcome is not ("Dispatched" or "Failed" or "Unknown")) { throw new ArgumentException("Invalid drawer outcome."); }
        var record = await ReadOwnedDrawerLeaseAsync(lease, now, token);
        if (record is null || record.Status is not ("Pending" or "Dispatching")) { return false; }
        if (record.Status == "Pending" && outcome != "Failed") { throw new ArgumentException("No sending checkpoint exists."); }
        if (record.Status == "Dispatching" && outcome == "Failed") { outcome = "Unknown"; }
        await SetDrawerTerminalAsync(record, outcome, now, token);
        return true;
    }

    private async Task SetDrawerTerminalAsync(DrawerRecord record, string outcome, DateTimeOffset now, CancellationToken token)
    {
        using var update = CreateCommand("""
            UPDATE manual_drawer_events SET status=$status,lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL
            WHERE drawer_event_id=$event AND status IN ('Pending','Dispatching');
            """);
        update.Parameters.AddWithValue("$status", outcome); update.Parameters.AddWithValue("$event", record.Receipt.DrawerEventId);
        if (await update.ExecuteNonQueryAsync(token) != 1) { throw InvalidDrawerEvent(); }
        await AppendDrawerAuditAsync(record.Command, record.Receipt, outcome, record.Count, now, token);
    }
}
