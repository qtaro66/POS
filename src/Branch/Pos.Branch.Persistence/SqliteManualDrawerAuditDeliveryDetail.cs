namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<ManualDrawerAuditDeliveryDetail?> ReadManualDrawerAuditRequestDeliveryAsync(string branchId,
        string requesterEmployeeId, string deviceId, string requestId, DateTimeOffset now, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((tx, ct) => ((SqliteTableSessionCommandTransaction)tx)
            .ReadManualDrawerAuditRequestDeliveryAsync(branchId, requesterEmployeeId, deviceId, requestId, now, ct), token);
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<ManualDrawerAuditDeliveryDetail?> ReadManualDrawerAuditRequestDeliveryAsync(string branch,
        string requester, string device, string request, DateTimeOffset now, CancellationToken token)
    {
        foreach (var id in new[] { branch, requester, device, request }) { ValidateReportId(id); }
        RequireClosingReportUtc(now);
        // Establish visibility before examining any saved evidence, including
        // malformed records belonging to another employee or terminal.
        using (var owner = CreateCommand("""
            SELECT 1 FROM manual_drawer_requests WHERE branch_id=$branch AND request_id=$request
                AND requester_employee_id=$requester AND device_id=$device;
            """))
        {
            owner.Parameters.AddWithValue("$branch", branch); owner.Parameters.AddWithValue("$request", request);
            owner.Parameters.AddWithValue("$requester", requester); owner.Parameters.AddWithValue("$device", device);
            if (await owner.ExecuteScalarAsync(token) is null) { return null; }
        }
        if (!Guid.TryParseExact(request, "D", out var guid) || guid.ToString("D") != request) { throw InvalidDrawerEvent(); }
        var record = await ReadDrawerRecordAsync(branch, request, token) ?? throw InvalidDrawerEvent();
        if (record.Command.RequesterEmployeeId != requester || record.Command.DeviceId != device) { throw InvalidDrawerEvent(); }
        using var select = CreateCommand("SELECT audit_id,content_json FROM manual_drawer_audit WHERE drawer_event_id=$event ORDER BY rowid;");
        select.Parameters.AddWithValue("$event", record.Receipt.DrawerEventId);
        var audits = new List<(string Id, string Json)>();
        await using (var reader = await select.ExecuteReaderAsync(token))
        {
            while (await reader.ReadAsync(token))
            {
                if (reader.GetValue(0) is not string id || reader.GetValue(1) is not string json) { throw InvalidDrawerEvent(); }
                audits.Add((id, json));
            }
        }
        if (audits.Count is < 1 or > 3) { throw InvalidDrawerEvent(); }
        var items = new List<ManualDrawerAuditDeliveryEntry>();
        foreach (var (id, json) in audits)
        {
            var audit = DrawerDocument<DrawerAuditEnvelope>(json);
            var delivery = await ReadDrawerDeliveryAsync(branch, "drawer-sync:" + id, token) ?? throw InvalidDrawerEvent();
            if (delivery.Audit != id || delivery.Payload != json) { throw InvalidDrawerEvent(); }
            var status = delivery.Delivered is not null ? "Delivered" : delivery.Expires > now ? "Leased" : "Pending";
            items.Add(new(id, audit.Status, audit.OccurredAt, status, delivery.Attempts, delivery.Available,
                delivery.Failure, delivery.Delivered));
        }
        return new(1, branch, now, record.Receipt, record.Status, record.Count, items);
    }
}
