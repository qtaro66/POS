using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Application.TableSessions;
using Pos.Contracts.Ordering;
using Pos.Domain.TableSessions;

namespace Pos.Branch.Infrastructure.Sqlite;

public static class CancelBillRules
{
    public static void Validate(BranchCancelBillCommand command)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.SchemaVersion != 1 || !Guid.TryParseExact(command.CommandRequestId, "D", out var id) || id.ToString("D") != command.CommandRequestId ||
            string.IsNullOrWhiteSpace(command.TableSessionId) || command.TableSessionId.Length > 128 || command.TableSessionId != command.TableSessionId.Trim() || command.TableSessionId.Any(char.IsControl) ||
            command.ExpectedVersion < 1 || command.ExpectedVersion == long.MaxValue || command.Reason is not null && (command.Reason.Length > 500 || command.Reason != command.Reason.Trim() || command.Reason.Any(char.IsControl))) throw new ArgumentException("Invalid bill cancellation command.");
    }
}

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<BranchCancelBillReceipt> CancelBillAsync(string branch, string device, string requester, string approver,
        BranchCancelBillCommand command, DateTimeOffset now, Func<bool> authorized, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((transaction, cancellation) => ((SqliteTableSessionCommandTransaction)transaction).CancelBillAsync(branch, device, requester, approver, command, now, authorized, cancellation), token);

    public async Task<BranchCancelBillReceipt?> ReadCancelBillAsync(string branch, string device, string requester, string id, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        return await ReadCancelBillRecordAsync(connection, transaction, branch, device, requester, id, token);
    }

    internal static async Task<BranchCancelBillReceipt?> ReadCancelBillRecordAsync(SqliteConnection connection, SqliteTransaction transaction, string branch, string device, string requester, string id, CancellationToken token)
    {
        using var query = TransferItemsPlan.Command(connection, transaction, """
            SELECT request_json,receipt_json,evidence_json,evidence_sha256,created_at,approver_employee_id,table_session_id
            FROM cancel_bill_commands WHERE branch_id=$branch AND request_id=$id AND device_id=$device AND requester_employee_id=$requester;
            """, branch);
        query.Parameters.AddWithValue("$id", id); query.Parameters.AddWithValue("$device", device); query.Parameters.AddWithValue("$requester", requester);
        string request, json, evidence, hash, at, approver, session;
        await using (var reader = await query.ExecuteReaderAsync(token))
        {
            if (!await reader.ReadAsync(token)) return null;
            request = reader.GetString(0); json = reader.GetString(1); evidence = reader.GetString(2); hash = reader.GetString(3); at = reader.GetString(4); approver = reader.GetString(5); session = reader.GetString(6);
        }
        var receipt = JsonSerializer.Deserialize<BranchCancelBillReceipt>(json) ?? throw new InvalidDataException("Missing cancellation receipt.");
        try { CancelBillRules.Validate(receipt.Command); }
        catch (ArgumentException error) { throw new InvalidDataException("Invalid stored cancellation command.", error); }
        using var document = JsonDocument.Parse(evidence);
        if (Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(evidence))) != hash || document.RootElement.GetProperty("Receipt").GetRawText() != json || JsonSerializer.Serialize(receipt) != json ||
            JsonSerializer.Serialize(receipt.Command) != request || receipt.SchemaVersion != 1 || receipt.BranchId != branch || receipt.DeviceId != device || receipt.RequesterEmployeeId != requester || receipt.InitiatorEmployeeId != requester ||
            receipt.ApproverEmployeeId != approver || string.IsNullOrWhiteSpace(approver) || receipt.Command.CommandRequestId != id || receipt.Command.TableSessionId != session || string.IsNullOrWhiteSpace(receipt.TableId) ||
            receipt.TableVersion != receipt.Command.ExpectedVersion + 1 || receipt.CommittedAt.Offset != TimeSpan.Zero || receipt.CommittedAt.ToString("O", CultureInfo.InvariantCulture) != at || receipt.PreviousStatus != "Ordering" || receipt.Status != "Cancelled" || receipt.PreviousAmountDue != 0 ||
            document.RootElement.GetProperty("Lines").GetArrayLength() != receipt.HistoricalLineCount || receipt.HistoricalLineCount < 0) throw new InvalidDataException("Invalid cancellation evidence.");
        using var proof = TransferItemsPlan.Command(connection, transaction, """
            SELECT COUNT(*) FROM table_session_audit audit
            JOIN command_receipts receipt ON receipt.branch_id=audit.branch_id AND receipt.request_id=audit.request_id
            JOIN cloud_sync_outbox cloud ON cloud.branch_id=audit.branch_id AND cloud.request_id=audit.request_id
            WHERE audit.branch_id=$branch AND audit.request_id=$id AND audit.table_session_id=$session AND audit.employee_id=$requester AND audit.device_id=$device
              AND audit.action='CancelBill' AND audit.previous_status='Ordering' AND audit.current_status='Cancelled' AND audit.table_version=$version AND audit.occurred_at=$at AND audit.reason IS $reason
              AND receipt.device_id=$device AND receipt.employee_id=$requester AND receipt.table_session_id=$session AND receipt.outcome='BranchAccepted' AND receipt.session_status='Cancelled'
              AND receipt.table_version=$version AND receipt.server_received_at=$at AND receipt.error_code IS NULL
              AND cloud.table_session_id=$session AND cloud.action='CancelBill' AND cloud.table_version=$version AND cloud.created_at=$at;
            """, branch);
        foreach (var (key, value) in new (string, object)[] { ("$id", id), ("$session", session), ("$requester", requester), ("$device", device), ("$version", receipt.TableVersion), ("$at", at), ("$reason", (object?)receipt.Command.Reason is string reason && reason.Length > 0 ? reason : DBNull.Value) }) proof.Parameters.AddWithValue(key, value);
        if (Convert.ToInt64(await proof.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 1) throw new InvalidDataException("Missing cancellation provenance.");
        return receipt;
    }
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<bool> CancelBillExistsAsync(string branch, string id, CancellationToken token)
    {
        using var query = CreateCommand("SELECT 1 FROM cancel_bill_commands WHERE branch_id=$branch AND request_id=$id;");
        query.Parameters.AddWithValue("$branch", branch); query.Parameters.AddWithValue("$id", id); return await query.ExecuteScalarAsync(token) is not null;
    }

    internal async Task<BranchCancelBillReceipt> CancelBillAsync(string branch, string device, string requester, string approver, BranchCancelBillCommand request, DateTimeOffset now, Func<bool> authorized, CancellationToken token)
    {
        CancelBillRules.Validate(request); RequireClosingReportUtc(now);
        if (!authorized()) throw new UnauthorizedAccessException();
        if (await CancelBillExistsAsync(branch, request.CommandRequestId, token))
        {
            var previous = await SqliteTableSessionCommandStore.ReadCancelBillRecordAsync(_connection, _transaction, branch, device, requester, request.CommandRequestId, token);
            if (previous is null || previous.Command != request) throw new BranchCommandRequestIdConflictException();
            if (!authorized()) throw new UnauthorizedAccessException();
            return previous;
        }
        if (await FindReceiptAsync(branch, request.CommandRequestId, token) is not null) throw new BranchCommandRequestIdConflictException();
        using (var collisions = CreateCommand("SELECT 1 FROM kitchen_reprint_requests WHERE branch_id=$branch AND request_id=$id UNION ALL SELECT 1 FROM store_lifecycle_commands WHERE branch_id=$branch AND request_id=$id UNION ALL SELECT 1 FROM transfer_notice_reprints WHERE branch_id=$branch AND request_id=$id LIMIT 1;"))
        {
            collisions.Parameters.AddWithValue("$branch", branch); collisions.Parameters.AddWithValue("$id", request.CommandRequestId);
            if (await collisions.ExecuteScalarAsync(token) is not null) throw new BranchCommandRequestIdConflictException();
        }
        var session = await FindSessionAsync(branch, TableSessionId.From(request.TableSessionId), token) ?? throw new PriceOverrideStateException("TableSessionNotFound");
        if (session.Version != request.ExpectedVersion) throw new PriceOverrideStateException("TableVersionConflict");
        if (session.Status != TableSessionStatus.Ordering) throw new PriceOverrideStateException("InvalidTableSessionState");
        if (await HasCloseTableItemsAsync(branch, session.Id, token)) throw new PriceOverrideStateException("BillRequiresItemCancellation");
        if (await HasOpenCancellationRequestAsync(branch, session.Id, token)) throw new PriceOverrideStateException("OpenCancellationRequest");
        if (await HasReceivedPaymentAsync(branch, session.Id, token)) throw new PriceOverrideStateException("BillHasEffectivePayment");
        // Capture historical lines without deleting, repricing or changing their production state.
        var lines = new List<Dictionary<string, object?>>();
        using (var history = CreateCommand("SELECT order_line_id,sellable_item_id,display_name,original_quantity,active_quantity,status,unit_price,master_unit_price,fulfillment_type,comment FROM order_lines WHERE branch_id=$branch AND table_session_id=$session ORDER BY order_line_id;"))
        {
            history.Parameters.AddWithValue("$branch", branch); history.Parameters.AddWithValue("$session", request.TableSessionId);
            await using var reader = await history.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token)) { var row = new Dictionary<string, object?>(); for (var index = 0; index < reader.FieldCount; index++) row.Add(reader.GetName(index), reader.IsDBNull(index) ? null : reader.GetValue(index)); lines.Add(row); }
        }
        var receipt = new BranchCancelBillReceipt(1, branch, device, requester, requester, approver, request, session.CurrentTableId.Value, "Ordering", "Cancelled", lines.Count, 0, request.ExpectedVersion + 1, now);
        var evidence = JsonSerializer.Serialize(new { Receipt = receipt, Lines = lines });
        using (var write = CreateCommand("INSERT INTO cancel_bill_commands VALUES($branch,$id,$session,$device,$requester,$approver,$request,$receipt,$evidence,$hash,$at);"))
        {
            foreach (var (key, value) in new (string, object)[] { ("$branch", branch), ("$id", request.CommandRequestId), ("$session", request.TableSessionId), ("$device", device), ("$requester", requester), ("$approver", approver), ("$request", JsonSerializer.Serialize(request)), ("$receipt", JsonSerializer.Serialize(receipt)), ("$evidence", evidence), ("$hash", Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(evidence)))), ("$at", FormatTimestamp(now)) }) write.Parameters.AddWithValue(key, value);
            await write.ExecuteNonQueryAsync(token);
        }
        session.CancelBill(new(requester, device, now, string.IsNullOrEmpty(request.Reason) ? null : request.Reason));
        await UpdateSessionAsync(branch, session, request.ExpectedVersion, token);
        await AddAuditAsync(new($"{branch}:{request.CommandRequestId}:cancel-bill-audit", branch, request.CommandRequestId, session.Transitions[^1]), token);
        await AddCloudOutboxAsync(new($"{branch}:{request.CommandRequestId}:cancel-bill-cloud", branch, request.CommandRequestId, session.Id, TableSessionAction.CancelBill, receipt.TableVersion, now), token);
        await AddReceiptAsync(new(request.CommandRequestId, branch, device, requester, now, BranchCommandOutcome.BranchAccepted, session.Id, session.Status, receipt.TableVersion, null, now), token);
        if (!authorized()) throw new UnauthorizedAccessException();
        return receipt;
    }
}
