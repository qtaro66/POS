namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<ManualDrawerHistoryPage> ReadManualDrawerHistoryAsync(string branchId, string requesterEmployeeId,
        string deviceId, DateTimeOffset now, ManualDrawerHistoryQuery query, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((tx, ct) => ((SqliteTableSessionCommandTransaction)tx)
            .ReadManualDrawerHistoryAsync(branchId, requesterEmployeeId, deviceId, now, query, ct), token);
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<ManualDrawerHistoryPage> ReadManualDrawerHistoryAsync(string branchId, string requesterEmployeeId,
        string deviceId, DateTimeOffset now, ManualDrawerHistoryQuery query, CancellationToken token)
    {
        ArgumentNullException.ThrowIfNull(query);
        foreach (var id in new[] { branchId, requesterEmployeeId, deviceId }) { ValidateReportId(id); }
        RequireClosingReportUtc(now);
        ValidateHistoryPrintQuery(new(query.Limit, query.Cursor));
        if (query.Publication is not (null or "Pending" or "Delivered"))
        { throw new ArgumentException("Invalid drawer history publication filter.", nameof(query)); }
        if (query.Status is not (null or "Pending" or "Dispatching" or "Dispatched" or "Failed" or "Unknown"))
        { throw new ArgumentException("Invalid drawer history status filter.", nameof(query)); }
        // Preserve every previous publication-only cursor binding when status is absent.
        var filterScope = query.Status is null ? query.Publication : $"status={query.Status};publication={query.Publication}";
        var cookie = await HistoryPrintSchemaCookie(token);
        var cursor = query.Cursor is null ? null : DecodeHistoryPrintCursor(query.Cursor, branchId, requesterEmployeeId,
            deviceId, "", "ManualDrawerHistory", filterScope, query.Limit, cookie);
        const string scope = "branch_id=$branch AND requester_employee_id=$requester AND device_id=$device";
        using var maximum = CreateCommand($"SELECT COALESCE(MAX(rowid),0) FROM manual_drawer_requests WHERE {scope};");
        maximum.Parameters.AddWithValue("$branch", branchId);
        maximum.Parameters.AddWithValue("$requester", requesterEmployeeId);
        maximum.Parameters.AddWithValue("$device", deviceId);
        var high = cursor?.HighWater ?? Convert.ToInt64(await maximum.ExecuteScalarAsync(token), System.Globalization.CultureInfo.InvariantCulture);
        using var read = CreateCommand($"""
            SELECT rowid,request_id FROM manual_drawer_requests r WHERE {scope}
                AND rowid<=$high AND ($before IS NULL OR rowid<$before)
                AND ($status IS NULL
                    OR NOT EXISTS (SELECT 1 FROM manual_drawer_events e WHERE e.drawer_event_id=r.drawer_event_id)
                    OR EXISTS (SELECT 1 FROM manual_drawer_events e WHERE e.drawer_event_id=r.drawer_event_id AND e.status=$status))
                AND ($publication IS NULL
                    OR NOT EXISTS (SELECT 1 FROM manual_drawer_audit a WHERE a.drawer_event_id=r.drawer_event_id AND a.status='Pending')
                    OR EXISTS (
                        SELECT 1 FROM manual_drawer_audit a
                        LEFT JOIN manual_drawer_sync_outbox o ON o.audit_id=a.audit_id
                        LEFT JOIN manual_drawer_delivery d ON d.outbox_id=o.outbox_id
                        WHERE a.drawer_event_id=r.drawer_event_id AND (o.outbox_id IS NULL OR d.outbox_id IS NULL))
                    OR ($publication='Pending' AND EXISTS (
                        SELECT 1 FROM manual_drawer_audit a
                        JOIN manual_drawer_sync_outbox o ON o.audit_id=a.audit_id
                        JOIN manual_drawer_delivery d ON d.outbox_id=o.outbox_id
                        WHERE a.drawer_event_id=r.drawer_event_id AND d.delivered_at IS NULL))
                    OR ($publication='Delivered' AND NOT EXISTS (
                        SELECT 1 FROM manual_drawer_audit a
                        JOIN manual_drawer_sync_outbox o ON o.audit_id=a.audit_id
                        JOIN manual_drawer_delivery d ON d.outbox_id=o.outbox_id
                        WHERE a.drawer_event_id=r.drawer_event_id AND d.delivered_at IS NULL)))
                ORDER BY rowid DESC LIMIT $limit;
            """);
        read.Parameters.AddWithValue("$branch", branchId);
        read.Parameters.AddWithValue("$requester", requesterEmployeeId);
        read.Parameters.AddWithValue("$device", deviceId);
        read.Parameters.AddWithValue("$publication", (object?)query.Publication ?? DBNull.Value);
        read.Parameters.AddWithValue("$status", (object?)query.Status ?? DBNull.Value);
        BindHistoryPrintPage(read, query.Limit, high, cursor?.Before);
        var selected = new List<(long Row, string Request)>();
        await using (var reader = await read.ExecuteReaderAsync(token))
        {
            while (await reader.ReadAsync(token))
            {
                if (reader.GetValue(0) is not long row || row < 1 || reader.GetValue(1) is not string request ||
                    !Guid.TryParseExact(request, "D", out var guid) || guid.ToString("D") != request)
                { throw InvalidDrawerEvent(); }
                selected.Add((row, request));
            }
        }
        string? next = null;
        if (selected.Count > query.Limit)
        {
            selected.RemoveAt(selected.Count - 1);
            next = EncodeHistoryPrintCursor(new(1, HistoryPrintScopeHash(branchId, requesterEmployeeId, deviceId,
                "", "ManualDrawerHistory", filterScope), query.Limit, cookie, high, selected[^1].Row));
        }
        var items = new List<ManualDrawerHistoryItem>();
        foreach (var (_, request) in selected)
        {
            var record = await ReadDrawerRecordAsync(branchId, request, token) ?? throw InvalidDrawerEvent();
            if (record.Command.RequesterEmployeeId != requesterEmployeeId || record.Command.DeviceId != deviceId ||
                query.Status is not null && record.Status != query.Status)
            { throw InvalidDrawerEvent(); }
            using var audit = CreateCommand("SELECT content_json FROM manual_drawer_audit WHERE drawer_event_id=$event ORDER BY rowid;");
            audit.Parameters.AddWithValue("$event", record.Receipt.DrawerEventId);
            var transitions = new List<ManualDrawerHistoryTransition>();
            await using (var reader = await audit.ExecuteReaderAsync(token))
            {
                while (await reader.ReadAsync(token))
                {
                    if (reader.GetValue(0) is not string json) { throw InvalidDrawerEvent(); }
                    var entry = DrawerDocument<DrawerAuditEnvelope>(json);
                    transitions.Add(new(entry.Status, entry.AttemptCount, entry.OccurredAt));
                }
            }
            if (transitions.Count is < 1 or > 3) { throw InvalidDrawerEvent(); }
            var delivery = await ReadManualDrawerAuditRequestDeliveryAsync(branchId, requesterEmployeeId,
                deviceId, request, now, token) ?? throw InvalidDrawerEvent();
            if (delivery.Receipt != record.Receipt || delivery.EventStatus != record.Status ||
                delivery.EventAttemptCount != record.Count || delivery.Items.Count != transitions.Count ||
                delivery.Items.Where((entry, index) => entry.EventStatus != transitions[index].Status ||
                    entry.OccurredAt != transitions[index].OccurredAt).Any())
            { throw InvalidDrawerEvent(); }
            var delivered = delivery.Items.Count(entry => entry.DeliveryStatus == "Delivered");
            var publication = new ManualDrawerHistoryPublication(delivery.Items.Count, delivery.Items.Count - delivered,
                delivered, delivery.Items.Count(entry => entry.DeliveryStatus == "Leased"),
                delivery.Items.Select(entry => entry.AcknowledgedAt).Max());
            items.Add(new(record.Receipt, record.Status, record.Count, transitions, publication));
        }
        return new(1, branchId, now, items, next, query.Publication, query.Status);
    }
}
