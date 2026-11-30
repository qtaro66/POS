using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<ManualDrawerReceipt> QueueManualDrawerAsync(string branchId, ManualDrawerCommand command, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((tx, ct) => ((SqliteTableSessionCommandTransaction)tx).QueueManualDrawerAsync(branchId, command, ct), token);
    public Task<ManualDrawerStatus?> ReadManualDrawerStatusAsync(string branchId, string requesterEmployeeId, string deviceId,
        string requestId, DateTimeOffset now, CancellationToken token = default) => ExecuteAtomicallyAsync((tx, ct) =>
        ((SqliteTableSessionCommandTransaction)tx).ReadManualDrawerStatusAsync(branchId, requesterEmployeeId, deviceId, requestId, now, ct), token);
    public Task<ManualDrawerLease?> ClaimManualDrawerAsync(string branchId, string workerId, DateTimeOffset now, TimeSpan leaseDuration,
        CancellationToken token = default) => ExecuteAtomicallyAsync((tx, ct) =>
        ((SqliteTableSessionCommandTransaction)tx).ClaimManualDrawerAsync(branchId, workerId, now, leaseDuration, ct), token);
    public Task<bool> BeginManualDrawerDispatchAsync(ManualDrawerLease lease, DateTimeOffset now, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((tx, ct) => ((SqliteTableSessionCommandTransaction)tx).BeginManualDrawerDispatchAsync(lease, now, ct), token);
    public Task<bool> CompleteManualDrawerAsync(ManualDrawerLease lease, string outcome, DateTimeOffset now, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((tx, ct) => ((SqliteTableSessionCommandTransaction)tx).CompleteManualDrawerAsync(lease, outcome, now, ct), token);
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    private static readonly JsonSerializerOptions DrawerEventJson = new() { RespectRequiredConstructorParameters = true };
    private sealed record DrawerRecord(ManualDrawerCommand Command, ManualDrawerReceipt Receipt, PrinterProfile Printer,
        string ProfileHash, string Status, int Count, string? Owner, string? Token, DateTimeOffset? Expires);
    private sealed record DrawerAuditEnvelope(int SchemaVersion, string Kind, ManualDrawerReceipt Receipt, string RequesterEmployeeId,
        string ApproverEmployeeId, string DeviceId, string Status, int AttemptCount, DateTimeOffset OccurredAt);
    private static string DrawerHash(string json) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(json)));
    private static string DrawerTime(DateTimeOffset value) => value.ToString("O", CultureInfo.InvariantCulture);
    private static InvalidDataException InvalidDrawerEvent() => new("Saved drawer event is unavailable.");
    private static void ValidateDrawerCommand(string branch, ManualDrawerCommand command)
    {
        ArgumentNullException.ThrowIfNull(command); ValidateReportId(branch);
        foreach (var id in new[] { command.RequestId, command.StoreSessionId, command.ShiftId, command.DeviceId, command.RequesterEmployeeId, command.ApproverEmployeeId }) { ValidateReportId(id); }
        RequireClosingReportUtc(command.QueuedAt);
    }
    private static T DrawerDocument<T>(string json)
    {
        if (Encoding.UTF8.GetByteCount(json) > 65536) { throw InvalidDrawerEvent(); }
        try
        {
            using var document = JsonDocument.Parse(json); CashEvidenceObject(document.RootElement);
            return JsonSerializer.Deserialize<T>(json, DrawerEventJson) ?? throw InvalidDrawerEvent();
        }
        catch (Exception error) when (error is JsonException or ArgumentException or InvalidOperationException or FormatException)
        { throw new InvalidDataException("Saved drawer event is unavailable.", error); }
    }
    private static bool DrawerPulseValid(PrinterProfile profile) => profile.Protocol == PrinterProtocol.RawTcpEscPos && profile.SupportsCashDrawer &&
        profile.ProductionStationId == "Cashier" && profile.DrawerPulseCommandHex is { Length: 10 } pulse && pulse.StartsWith("1B70", StringComparison.OrdinalIgnoreCase) &&
        (pulse.Substring(4, 2) == "00" || pulse.Substring(4, 2) == "01");

    internal async Task<ManualDrawerReceipt> QueueManualDrawerAsync(string branch, ManualDrawerCommand command, CancellationToken token)
    {
        ValidateDrawerCommand(branch, command);
        var prior = await ReadDrawerRecordAsync(branch, command.RequestId, token);
        if (prior is not null)
        {
            if (prior.Command with { QueuedAt = command.QueuedAt } != command) { throw new ManualDrawerConflictException(); }
            return prior.Receipt;
        }
        using (var collision = CreateCommand("""
            SELECT 1 FROM command_receipts WHERE branch_id=$branch AND request_id=$request
            UNION ALL SELECT 1 FROM cash_sales WHERE branch_id=$branch AND request_id=$request
            UNION ALL SELECT 1 FROM store_lifecycle_commands WHERE branch_id=$branch AND request_id=$request
            UNION ALL SELECT 1 FROM kitchen_reprint_requests WHERE branch_id=$branch AND request_id=$request LIMIT 1;
            """))
        {
            collision.Parameters.AddWithValue("$branch", branch); collision.Parameters.AddWithValue("$request", command.RequestId);
            if (await collision.ExecuteScalarAsync(token) is not null) { throw new ManualDrawerConflictException(); }
        }
        var configuration = await ReadDrawerConfigurationAsync(branch, command.QueuedAt, token);
        if (!configuration.Readiness.ConfigurationReady || configuration.Printer is null ||
            configuration.Readiness.StoreSessionId != command.StoreSessionId || configuration.Readiness.ShiftId != command.ShiftId)
        { throw new ManualDrawerNotReadyException(configuration.Readiness.Blockers.Count == 0 ? ["ContextChanged"] : configuration.Readiness.Blockers); }
        var printer = configuration.Printer;
        if (!DrawerPulseValid(printer)) { throw InvalidDrawerEvent(); }
        var profileJson = JsonSerializer.Serialize(printer); var hash = DrawerHash(profileJson);
        var receipt = new ManualDrawerReceipt(1, branch, command.RequestId, $"{branch}:{command.RequestId}:drawer-event:1", command.StoreSessionId, command.ShiftId, command.QueuedAt);
        using var write = CreateCommand("""
            INSERT INTO manual_drawer_events(drawer_event_id,branch_id,request_id,store_session_id,shift_id,printer_id,profile_json,profile_sha256,created_at,status,attempt_count)
            VALUES($event,$branch,$request,$store,$shift,$printer,$profile,$hash,$time,'Pending',0);
            INSERT INTO manual_drawer_requests(branch_id,request_id,drawer_event_id,requester_employee_id,approver_employee_id,device_id,command_json,receipt_json,created_at)
            VALUES($branch,$request,$event,$requester,$approver,$device,$command,$receipt,$time);
            """);
        foreach (var (key, value) in new (string, object)[] { ("$event", receipt.DrawerEventId), ("$branch", branch), ("$request", command.RequestId),
            ("$store", command.StoreSessionId), ("$shift", command.ShiftId), ("$printer", printer.PrinterId), ("$profile", profileJson), ("$hash", hash),
            ("$time", DrawerTime(command.QueuedAt)), ("$requester", command.RequesterEmployeeId), ("$approver", command.ApproverEmployeeId),
            ("$device", command.DeviceId), ("$command", JsonSerializer.Serialize(command)), ("$receipt", JsonSerializer.Serialize(receipt)) })
        { write.Parameters.AddWithValue(key, value); }
        await write.ExecuteNonQueryAsync(token);
        await AppendDrawerAuditAsync(command, receipt, "Pending", 0, command.QueuedAt, token);
        return receipt;
    }

    internal async Task<ManualDrawerStatus?> ReadManualDrawerStatusAsync(string branch, string requester, string device, string request,
        DateTimeOffset now, CancellationToken token)
    {
        foreach (var id in new[] { branch, requester, device, request }) { ValidateReportId(id); }
        RequireClosingReportUtc(now);
        using (var owner = CreateCommand("SELECT 1 FROM manual_drawer_requests WHERE branch_id=$branch AND request_id=$request AND requester_employee_id=$employee AND device_id=$device;"))
        {
            owner.Parameters.AddWithValue("$branch", branch); owner.Parameters.AddWithValue("$request", request);
            owner.Parameters.AddWithValue("$employee", requester); owner.Parameters.AddWithValue("$device", device);
            if (await owner.ExecuteScalarAsync(token) is null) { return null; }
        }
        var record = await ReadDrawerRecordAsync(branch, request, token) ?? throw InvalidDrawerEvent();
        if (record.Command.RequesterEmployeeId != requester || record.Command.DeviceId != device) { throw InvalidDrawerEvent(); }
        return new(1, branch, now, record.Receipt, record.Status, record.Count);
    }

    private async Task<DrawerRecord?> ReadDrawerRecordAsync(string branch, string request, CancellationToken token)
    {
        using var read = CreateCommand("""
            SELECT r.command_json,r.receipt_json,r.requester_employee_id,r.approver_employee_id,r.device_id,r.created_at,r.drawer_event_id,
                e.branch_id,e.request_id,e.store_session_id,e.shift_id,e.printer_id,e.profile_json,e.profile_sha256,e.created_at,e.status,e.attempt_count,
                e.lease_owner,e.lease_token,e.lease_expires_at
            FROM manual_drawer_requests r LEFT JOIN manual_drawer_events e ON e.drawer_event_id=r.drawer_event_id
            WHERE r.branch_id=$branch AND r.request_id=$request;
            """);
        read.Parameters.AddWithValue("$branch", branch); read.Parameters.AddWithValue("$request", request);
        await using var reader = await read.ExecuteReaderAsync(token);
        if (!await reader.ReadAsync(token)) { return null; }
        if (Enumerable.Range(0, 16).Any(i => reader.GetValue(i) is not string) || reader.GetValue(16) is not long count || count is < 0 or > 1 ||
            new[] { 17, 18, 19 }.Any(i => !reader.IsDBNull(i) && reader.GetValue(i) is not string)) { throw InvalidDrawerEvent(); }
        var command = DrawerDocument<ManualDrawerCommand>(reader.GetString(0)); var receipt = DrawerDocument<ManualDrawerReceipt>(reader.GetString(1));
        try { ValidateDrawerCommand(branch, command); } catch (ArgumentException error) { throw new InvalidDataException("Saved drawer event is unavailable.", error); }
        if (command.RequestId != request || receipt != new ManualDrawerReceipt(1, branch, request, $"{branch}:{request}:drawer-event:1", command.StoreSessionId, command.ShiftId, command.QueuedAt) ||
            reader.GetString(2) != command.RequesterEmployeeId || reader.GetString(3) != command.ApproverEmployeeId || reader.GetString(4) != command.DeviceId ||
            ProductionTimestamp(reader.GetString(5)) != command.QueuedAt || reader.GetString(6) != receipt.DrawerEventId || reader.GetString(7) != branch || reader.GetString(8) != request ||
            reader.GetString(9) != command.StoreSessionId || reader.GetString(10) != command.ShiftId || ProductionTimestamp(reader.GetString(14)) != command.QueuedAt)
        { throw InvalidDrawerEvent(); }
        var profileJson = reader.GetString(12); var profileHash = reader.GetString(13);
        if (DrawerHash(profileJson) != profileHash) { throw InvalidDrawerEvent(); }
        var printer = DrawerDocument<PrinterProfile>(profileJson);
        if (printer.BranchId != branch || printer.PrinterId != reader.GetString(11) || !DrawerPulseValid(printer)) { throw InvalidDrawerEvent(); }
        var status = reader.GetString(15);
        if (status is not ("Pending" or "Dispatching" or "Dispatched" or "Failed" or "Unknown") ||
            (status is "Pending" or "Failed" ? count != 0 : count != 1)) { throw InvalidDrawerEvent(); }
        string? Text(int index) => reader.IsDBNull(index) ? null : reader.GetString(index);
        var owner = Text(17); var leaseToken = Text(18); var expires = Text(19);
        if ((owner is null) != (leaseToken is null) || (owner is null) != (expires is null) || status == "Dispatching" && owner is null ||
            status is "Dispatched" or "Failed" or "Unknown" && owner is not null) { throw InvalidDrawerEvent(); }
        DateTimeOffset? expiry = null;
        if (owner is not null)
        {
            try { ValidateReportId(owner); } catch (ArgumentException error) { throw new InvalidDataException("Saved drawer lease unavailable.", error); }
            if (!Guid.TryParseExact(leaseToken, "D", out var parsed) || parsed.ToString("D") != leaseToken) { throw InvalidDrawerEvent(); }
            expiry = ProductionTimestamp(expires!);
        }
        var record = new DrawerRecord(command, receipt, printer, profileHash, status, (int)count, owner, leaseToken, expiry);
        await reader.DisposeAsync();
        await ValidateDrawerAuditAsync(record, token);
        return record;
    }

    private async Task AppendDrawerAuditAsync(ManualDrawerCommand command, ManualDrawerReceipt receipt, string status, int count, DateTimeOffset now, CancellationToken token)
    {
        var json = JsonSerializer.Serialize(new DrawerAuditEnvelope(1, "ManualOpen", receipt, command.RequesterEmployeeId, command.ApproverEmployeeId, command.DeviceId, status, count, now));
        var audit = receipt.DrawerEventId + ":" + status;
        using var write = CreateCommand("""
            INSERT INTO manual_drawer_audit(audit_id,drawer_event_id,status,content_json,content_sha256,created_at) VALUES($audit,$event,$status,$json,$hash,$time);
            INSERT INTO manual_drawer_sync_outbox(outbox_id,audit_id,content_json,content_sha256,created_at) VALUES($outbox,$audit,$json,$hash,$time);
            """);
        write.Parameters.AddWithValue("$audit", audit); write.Parameters.AddWithValue("$event", receipt.DrawerEventId); write.Parameters.AddWithValue("$status", status);
        write.Parameters.AddWithValue("$json", json); write.Parameters.AddWithValue("$hash", DrawerHash(json)); write.Parameters.AddWithValue("$time", DrawerTime(now));
        write.Parameters.AddWithValue("$outbox", "drawer-sync:" + audit); await write.ExecuteNonQueryAsync(token);
    }

    private async Task ValidateDrawerAuditAsync(DrawerRecord record, CancellationToken token)
    {
        var expected = record.Status switch
        {
            "Pending" => new[] { "Pending" },
            "Dispatching" => ["Pending", "Dispatching"],
            "Failed" => ["Pending", "Failed"],
            _ => ["Pending", "Dispatching", record.Status]
        };
        using var read = CreateCommand("""
            SELECT a.audit_id,a.status,a.content_json,a.content_sha256,a.created_at,o.outbox_id,o.content_json,o.content_sha256,o.created_at
            FROM manual_drawer_audit a LEFT JOIN manual_drawer_sync_outbox o ON o.audit_id=a.audit_id
            WHERE a.drawer_event_id=$event ORDER BY a.rowid;
            """);
        read.Parameters.AddWithValue("$event", record.Receipt.DrawerEventId);
        await using var reader = await read.ExecuteReaderAsync(token); var index = 0;
        while (await reader.ReadAsync(token))
        {
            if (index >= expected.Length || Enumerable.Range(0, 9).Any(i => reader.GetValue(i) is not string)) { throw InvalidDrawerEvent(); }
            var status = expected[index++]; var auditId = record.Receipt.DrawerEventId + ":" + status;
            var json = reader.GetString(2); var hash = DrawerHash(json); var envelope = DrawerDocument<DrawerAuditEnvelope>(json);
            if (reader.GetString(0) != auditId || reader.GetString(1) != status || reader.GetString(3) != hash || reader.GetString(5) != "drawer-sync:" + auditId ||
                reader.GetString(6) != json || reader.GetString(7) != hash || reader.GetString(8) != reader.GetString(4) ||
                envelope != new DrawerAuditEnvelope(1, "ManualOpen", record.Receipt, record.Command.RequesterEmployeeId, record.Command.ApproverEmployeeId,
                    record.Command.DeviceId, status, status == "Pending" || status == "Failed" ? 0 : 1, ProductionTimestamp(reader.GetString(4))) ||
                status == "Pending" && envelope.OccurredAt != record.Command.QueuedAt)
            { throw InvalidDrawerEvent(); }
        }
        if (index != expected.Length) { throw InvalidDrawerEvent(); }
    }
}
