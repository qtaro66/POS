namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<ManualDrawerAuditLease?> ClaimManualDrawerAuditAsync(string branchId, string workerId, DateTimeOffset now,
        TimeSpan leaseDuration, CancellationToken token = default) => ExecuteAtomicallyAsync((tx, ct) =>
            ((SqliteTableSessionCommandTransaction)tx).ClaimManualDrawerAuditAsync(branchId, workerId, now, leaseDuration, ct), token);
    public Task<bool> ConfirmManualDrawerAuditAsync(ManualDrawerAuditLease lease, DateTimeOffset now, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((tx, ct) => ((SqliteTableSessionCommandTransaction)tx).FinishManualDrawerAuditAsync(lease, now, null, null, ct), token);
    public Task<bool> RetryManualDrawerAuditAsync(ManualDrawerAuditLease lease, DateTimeOffset now, TimeSpan retryDelay,
        ManualDrawerAuditDeliveryFailure failure, CancellationToken token = default) => ExecuteAtomicallyAsync((tx, ct) =>
            ((SqliteTableSessionCommandTransaction)tx).FinishManualDrawerAuditAsync(lease, now, retryDelay, failure, ct), token);
    public Task<ManualDrawerAuditDeliveryStatus> ReadManualDrawerAuditDeliveryAsync(string branchId, string requesterEmployeeId,
        string deviceId, DateTimeOffset now, CancellationToken token = default) => ExecuteAtomicallyAsync((tx, ct) =>
            ((SqliteTableSessionCommandTransaction)tx).ReadManualDrawerAuditDeliveryAsync(branchId, requesterEmployeeId, deviceId, now, ct), token);
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    private sealed record DrawerDelivery(string Outbox, string Audit, string Payload, string Hash, DateTimeOffset Available,
        int Attempts, string? Lease, string? Owner, DateTimeOffset? Expires, DateTimeOffset? Delivered, string? Failure);
    private const string DrawerDeliveryJoin = """
        FROM manual_drawer_sync_outbox o
        JOIN manual_drawer_audit a ON a.audit_id=o.audit_id
        JOIN manual_drawer_requests r ON r.drawer_event_id=a.drawer_event_id
        LEFT JOIN manual_drawer_delivery d ON d.outbox_id=o.outbox_id
        """;
    private async Task<DrawerDelivery?> ReadDrawerDeliveryAsync(string branch, string outbox, CancellationToken token)
    {
        using var command = CreateCommand("""
            SELECT r.request_id,o.outbox_id,o.audit_id,o.content_json,o.content_sha256,d.available_at,d.attempt_count,
                d.lease_id,d.lease_owner,d.lease_expires_at,d.delivered_at,d.last_failure
            """ + "\n" + DrawerDeliveryJoin + " WHERE r.branch_id=$branch AND o.outbox_id=$outbox;");
        command.Parameters.AddWithValue("$branch", branch); command.Parameters.AddWithValue("$outbox", outbox);
        await using var reader = await command.ExecuteReaderAsync(token);
        if (!await reader.ReadAsync(token)) { return null; }
        if (Enumerable.Range(0, 6).Any(i => reader.GetValue(i) is not string) || reader.GetValue(6) is not long attempts ||
            attempts is < 0 or > int.MaxValue || Enumerable.Range(7, 5).Any(i => !reader.IsDBNull(i) && reader.GetValue(i) is not string))
        { throw InvalidDrawerEvent(); }
        string? Text(int i) => reader.IsDBNull(i) ? null : reader.GetString(i);
        var request = reader.GetString(0);
        var result = new DrawerDelivery(reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetString(4),
            ProductionTimestamp(reader.GetString(5)), (int)attempts, Text(7), Text(8), Text(9) is { } expires ? ProductionTimestamp(expires) : null,
            Text(10) is { } delivered ? ProductionTimestamp(delivered) : null, Text(11));
        if ((result.Lease is null) != (result.Owner is null) || (result.Lease is null) != (result.Expires is null) ||
            result.Lease is not null && (!Guid.TryParseExact(result.Lease, "D", out var id) || id.ToString("D") != result.Lease || result.Attempts == 0) ||
            result.Delivered is not null && (result.Lease is not null || result.Attempts == 0 || result.Failure is not null) ||
            result.Failure is not null && (result.Attempts == 0 || !Enum.TryParse<ManualDrawerAuditDeliveryFailure>(result.Failure, out var failure) ||
                !Enum.IsDefined(failure) || failure.ToString() != result.Failure)) { throw InvalidDrawerEvent(); }
        if (result.Owner is not null) { try { ValidateReportId(result.Owner); } catch (ArgumentException error) { throw new InvalidDataException("Saved drawer delivery is unavailable.", error); } }
        await reader.DisposeAsync();
        var record = await ReadDrawerRecordAsync(branch, request, token) ?? throw InvalidDrawerEvent();
        if (result.Outbox != "drawer-sync:" + result.Audit || !result.Audit.StartsWith(record.Receipt.DrawerEventId + ":", StringComparison.Ordinal) ||
            result.Hash != DrawerHash(result.Payload)) { throw InvalidDrawerEvent(); }
        return result;
    }

    internal async Task<ManualDrawerAuditLease?> ClaimManualDrawerAuditAsync(string branch, string worker, DateTimeOffset now,
        TimeSpan duration, CancellationToken token)
    {
        ValidateReportId(branch); ValidateReportId(worker); RequireClosingReportUtc(now);
        if (duration <= TimeSpan.Zero || duration > TimeSpan.FromMinutes(10)) { throw new ArgumentException("Invalid audit publication lease."); }
        using var select = CreateCommand("SELECT o.outbox_id " + DrawerDeliveryJoin +
            " WHERE r.branch_id=$branch AND d.delivered_at IS NULL ORDER BY o.rowid;");
        select.Parameters.AddWithValue("$branch", branch);
        var candidates = new List<string>();
        await using (var reader = await select.ExecuteReaderAsync(token))
        { while (await reader.ReadAsync(token)) { if (reader.GetValue(0) is not string candidate) { throw InvalidDrawerEvent(); } candidates.Add(candidate); } }
        DrawerDelivery? saved = null;
        foreach (var candidate in candidates)
        {
            // Parse saved times before eligibility checks. Corrupt metadata must
            // not silently disappear from the publication queue.
            var record = await ReadDrawerDeliveryAsync(branch, candidate, token) ?? throw InvalidDrawerEvent();
            if (record.Available <= now && (record.Expires is null || record.Expires <= now)) { saved = record; break; }
        }
        if (saved is null) { return null; }
        var outbox = saved.Outbox;
        var lease = Guid.NewGuid().ToString("D"); var expires = now.Add(duration); var attempts = checked(saved.Attempts + 1);
        using var claim = CreateCommand("UPDATE manual_drawer_delivery SET lease_id=$lease,lease_owner=$owner,lease_expires_at=$expires,attempt_count=$attempts WHERE outbox_id=$outbox;");
        claim.Parameters.AddWithValue("$lease", lease); claim.Parameters.AddWithValue("$owner", worker);
        claim.Parameters.AddWithValue("$expires", DrawerTime(expires)); claim.Parameters.AddWithValue("$attempts", attempts); claim.Parameters.AddWithValue("$outbox", outbox);
        if (await claim.ExecuteNonQueryAsync(token) != 1) { throw InvalidDrawerEvent(); }
        return new(branch, outbox, saved.Audit, saved.Payload, saved.Hash, lease, worker, expires, attempts);
    }

    internal async Task<bool> FinishManualDrawerAuditAsync(ManualDrawerAuditLease lease, DateTimeOffset now, TimeSpan? delay,
        ManualDrawerAuditDeliveryFailure? failure, CancellationToken token)
    {
        ArgumentNullException.ThrowIfNull(lease); ValidateReportId(lease.BranchId); RequireClosingReportUtc(now);
        if (failure is not null && !Enum.IsDefined(failure.Value) || delay is not null && (delay <= TimeSpan.Zero || delay > TimeSpan.FromHours(1)))
        { throw new ArgumentException("Invalid audit publication retry."); }
        var saved = await ReadDrawerDeliveryAsync(lease.BranchId, lease.OutboxId, token);
        if (saved is null || saved.Delivered is not null || saved.Lease != lease.LeaseId || saved.Owner != lease.LeaseOwner ||
            saved.Expires != lease.LeaseExpiresAt || saved.Expires <= now || saved.Attempts != lease.AttemptCount) { return false; }
        if (saved.Audit != lease.AuditId || saved.Payload != lease.PayloadJson || saved.Hash != lease.PayloadSha256) { throw InvalidDrawerEvent(); }
        using var finish = CreateCommand("""
            UPDATE manual_drawer_delivery SET delivered_at=$delivered,available_at=$available,last_failure=$failure,
                lease_id=NULL,lease_owner=NULL,lease_expires_at=NULL WHERE outbox_id=$outbox;
            """);
        finish.Parameters.AddWithValue("$delivered", failure is null ? DrawerTime(now) : DBNull.Value);
        finish.Parameters.AddWithValue("$available", DrawerTime(delay is null ? now : now.Add(delay.Value)));
        finish.Parameters.AddWithValue("$failure", failure is null ? DBNull.Value : failure.Value.ToString()); finish.Parameters.AddWithValue("$outbox", lease.OutboxId);
        if (await finish.ExecuteNonQueryAsync(token) != 1) { throw InvalidDrawerEvent(); }
        return true;
    }

    internal async Task<ManualDrawerAuditDeliveryStatus> ReadManualDrawerAuditDeliveryAsync(string branch, string requester,
        string device, DateTimeOffset now, CancellationToken token)
    {
        foreach (var id in new[] { branch, requester, device }) { ValidateReportId(id); }
        RequireClosingReportUtc(now);
        using var select = CreateCommand("SELECT o.outbox_id " + DrawerDeliveryJoin + " WHERE r.branch_id=$branch AND r.requester_employee_id=$requester AND r.device_id=$device ORDER BY o.rowid;");
        select.Parameters.AddWithValue("$branch", branch); select.Parameters.AddWithValue("$requester", requester); select.Parameters.AddWithValue("$device", device);
        var ids = new List<string>();
        await using (var reader = await select.ExecuteReaderAsync(token))
        { while (await reader.ReadAsync(token)) { if (reader.GetValue(0) is not string id) { throw InvalidDrawerEvent(); } ids.Add(id); } }
        var pending = 0; var leased = 0; var delivered = 0; DateTimeOffset? last = null;
        foreach (var id in ids)
        {
            var saved = await ReadDrawerDeliveryAsync(branch, id, token) ?? throw InvalidDrawerEvent();
            if (saved.Delivered is { } at) { delivered++; if (last is null || at > last) { last = at; } }
            else { pending++; if (saved.Expires > now) { leased++; } }
        }
        return new(1, branch, now, pending, leased, delivered, last);
    }
}
