using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Application.Printing;
using Pos.Application.TableSessions;
using Pos.Contracts.Ordering;
using Pos.Domain.Billing;
using Pos.Domain.TableSessions;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed class DiscountStateException(string code) : Exception(code) { public string Code { get; } = code; }
public static class DiscountCommandRules
{
    public static void Validate(BranchDiscountCommand command)
    {
        ArgumentNullException.ThrowIfNull(command);
        static bool Id(string? value, int maximum) => !string.IsNullOrWhiteSpace(value) && value.Length <= maximum && value == value.Trim() && !value.Any(char.IsControl);
        if (command.SchemaVersion != 1 || !Guid.TryParseExact(command.CommandRequestId, "D", out var id) || id.ToString("D") != command.CommandRequestId ||
            !Id(command.TableSessionId, 128) || command.ExpectedVersion < 1 || command.ExpectedVersion == long.MaxValue || command.OrderLineId is not null && !Id(command.OrderLineId, 1024) ||
            (command.DiscountKind is null) != (command.RequestedValue is null) || command.DiscountKind is not (null or "FixedAmount" or "Percentage") ||
            command.RequestedValue is < 0 || command.DiscountKind == "Percentage" && command.RequestedValue > 100) throw new ArgumentException("Invalid discount command.");
    }
}

internal static class DiscountMath
{
    internal static BillCalculation Calculate(BillPolicySnapshot value, OrderLineSnapshot[] rows) => rows.Length > 0 ? BillCalculator.Calculate(value, rows) :
        new(value, [], 0, 0, 0, new(EmptyRequested(value), 0), 0, 0, 0, 0, 0, 0, 0);
    private static decimal EmptyRequested(BillPolicySnapshot policy) => decimal.Round(policy.BillDiscount?.Kind == DiscountKind.FixedAmount ? policy.BillDiscount.RequestedValue : 0,
        policy.CurrencyScale, policy.RoundingMode switch
        {
            MonetaryRoundingMode.AwayFromZero => MidpointRounding.AwayFromZero,
            MonetaryRoundingMode.ToEven => MidpointRounding.ToEven,
            MonetaryRoundingMode.ToZero => MidpointRounding.ToZero,
            MonetaryRoundingMode.ToNegativeInfinity => MidpointRounding.ToNegativeInfinity,
            MonetaryRoundingMode.ToPositiveInfinity => MidpointRounding.ToPositiveInfinity,
            _ => throw new ArgumentOutOfRangeException(nameof(policy))
        });
    internal static BranchDiscountState State(BillCalculation bill, int index)
    {
        var value = index < 0 ? bill.Policy.BillDiscount : bill.Lines[index].Snapshot.Discount;
        var calculation = index < 0 ? bill.BillDiscount : bill.Lines[index].Discount;
        return new(value?.Kind.ToString(), value?.RequestedValue, index < 0 ? bill.ItemNetAmount : bill.Lines[index].GrossAmount, calculation.RequestedAmount, calculation.AppliedAmount);
    }
    internal static BranchTransferItemsTotals Totals(BillCalculation bill) => new(bill.ItemGrossAmount, bill.LineDiscountAmount, bill.BillDiscount.AppliedAmount, bill.ServiceChargeAmount, bill.VatInclusiveAmount, bill.RoundingAdjustment, bill.AmountDue);
    internal static void ValidateEvidence(JsonElement evidence, BranchDiscountReceipt receipt)
    {
        var policy = evidence.GetProperty("BeforePolicy").Deserialize<BillPolicySnapshot>() ?? throw new InvalidDataException("Missing discount policy.");
        var lines = evidence.GetProperty("BeforeLines").Deserialize<OrderLineSnapshot[]>() ?? throw new InvalidDataException("Missing discount lines.");
        if (lines.Any(line => line is null)) throw new InvalidDataException("Invalid discount line evidence.");
        var request = receipt.Command;
        var index = request.OrderLineId is null ? -1 : Array.FindIndex(lines, line => line.OrderLineId == request.OrderLineId);
        if (request.OrderLineId is not null && index < 0) throw new InvalidDataException("Missing discount target.");
        var discount = request.DiscountKind is null ? null : new DiscountSnapshot(Enum.Parse<DiscountKind>(request.DiscountKind), request.RequestedValue!.Value);
        var nextPolicy = index < 0 ? new BillPolicySnapshot(policy.MasterDataVersion, policy.CalculationPolicyVersion, policy.VatRate, policy.ServiceChargeRate, policy.CurrencyScale, policy.RoundingMode, discount) : policy;
        var nextLines = lines.ToArray();
        if (index >= 0) { var line = lines[index]; nextLines[index] = new(line.OrderLineId, line.SellableItemId, line.DisplayName, line.Quantity, line.UnitPrice, line.FulfillmentType, line.Comment, line.Options, discount); }
        var before = Calculate(policy, lines); var after = Calculate(nextPolicy, nextLines);
        if (JsonSerializer.Serialize(nextPolicy) != evidence.GetProperty("AfterPolicy").GetRawText() || JsonSerializer.Serialize(nextLines) != evidence.GetProperty("AfterLines").GetRawText() ||
            State(before, index) != receipt.Before || State(after, index) != receipt.After || Totals(before) != receipt.BeforeTotals || Totals(after) != receipt.AfterTotals)
            throw new InvalidDataException("Contradictory discount evidence.");
    }
}

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<BranchDiscountReceipt> ApplyDiscountAsync(string branch, string device, string requester, string approver,
        BranchDiscountCommand command, DateTimeOffset now, Func<bool> stillAuthorized, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((transaction, cancellation) => ((SqliteTableSessionCommandTransaction)transaction).ApplyDiscountAsync(branch, device, requester, approver, command, now, stillAuthorized, cancellation), token);

    public async Task<BranchDiscountReceipt?> ReadDiscountAsync(string branch, string device, string requester, string id, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        return await ReadDiscountRecordAsync(connection, transaction, branch, device, requester, id, token);
    }
    internal static async Task<BranchDiscountReceipt?> ReadDiscountRecordAsync(SqliteConnection connection, SqliteTransaction transaction,
        string branch, string device, string requester, string id, CancellationToken token)
    {
        using var query = TransferItemsPlan.Command(connection, transaction, """
            SELECT request_json,receipt_json,evidence_json,evidence_sha256,created_at,approver_employee_id,table_session_id
            FROM discount_commands WHERE branch_id=$branch AND request_id=$id AND device_id=$device AND requester_employee_id=$requester;
            """, branch);
        query.Parameters.AddWithValue("$id", id); query.Parameters.AddWithValue("$device", device); query.Parameters.AddWithValue("$requester", requester);
        string requestJson, receiptJson, evidenceJson, hash, at, approver, session;
        await using (var reader = await query.ExecuteReaderAsync(token))
        {
            if (!await reader.ReadAsync(token)) return null;
            requestJson = reader.GetString(0); receiptJson = reader.GetString(1); evidenceJson = reader.GetString(2); hash = reader.GetString(3); at = reader.GetString(4); approver = reader.GetString(5); session = reader.GetString(6);
        }
        var receipt = JsonSerializer.Deserialize<BranchDiscountReceipt>(receiptJson) ?? throw new InvalidDataException("Missing discount receipt.");
        try { DiscountCommandRules.Validate(receipt.Command); } catch (ArgumentException error) { throw new InvalidDataException("Invalid stored discount command.", error); }
        using var evidence = JsonDocument.Parse(evidenceJson);
        if (Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(evidenceJson))) != hash || evidence.RootElement.GetProperty("Receipt").GetRawText() != receiptJson ||
            JsonSerializer.Serialize(receipt) != receiptJson || JsonSerializer.Serialize(receipt.Command) != requestJson || receipt.SchemaVersion != 1 ||
            receipt.BranchId != branch || receipt.DeviceId != device || receipt.RequesterEmployeeId != requester || receipt.InitiatorEmployeeId != requester ||
            receipt.ApproverEmployeeId != approver || string.IsNullOrWhiteSpace(approver) || receipt.Command.CommandRequestId != id || receipt.Command.TableSessionId != session ||
            receipt.TableVersion != receipt.Command.ExpectedVersion + 1 || receipt.CommittedAt.Offset != TimeSpan.Zero || receipt.CommittedAt.ToString("O", CultureInfo.InvariantCulture) != at ||
            receipt.Before is null || receipt.After is null || receipt.BeforeTotals is null || receipt.AfterTotals is null) throw new InvalidDataException("Invalid discount evidence.");
        try { DiscountMath.ValidateEvidence(evidence.RootElement, receipt); } catch (ArgumentException error) { throw new InvalidDataException("Invalid stored discount calculation.", error); }
        using var audit = TransferItemsPlan.Command(connection, transaction, """
            SELECT COUNT(*) FROM table_session_audit WHERE branch_id=$branch AND request_id=$id AND action='ApplyDiscount'
                AND table_session_id=$session AND employee_id=$requester AND device_id=$device AND table_version=$version
                AND previous_status='Ordering' AND current_status='Ordering' AND occurred_at=$at;
            """, branch);
        foreach (var (key, value) in new (string, object)[] { ("$id", id), ("$session", session), ("$requester", requester), ("$device", device), ("$version", receipt.TableVersion), ("$at", at) }) audit.Parameters.AddWithValue(key, value);
        if (Convert.ToInt64(await audit.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 1) throw new InvalidDataException("Missing discount actor audit.");
        using var generic = TransferItemsPlan.Command(connection, transaction, """
            SELECT COUNT(*) FROM command_receipts WHERE branch_id=$branch AND request_id=$id AND device_id=$device AND employee_id=$requester
                AND table_session_id=$session AND table_version=$version AND outcome='BranchAccepted' AND session_status='Ordering' AND error_code IS NULL AND server_received_at=$at;
            """, branch);
        foreach (var (key, value) in new (string, object)[] { ("$id", id), ("$device", device), ("$requester", requester), ("$session", session), ("$version", receipt.TableVersion), ("$at", at) }) generic.Parameters.AddWithValue(key, value);
        if (Convert.ToInt64(await generic.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 1) throw new InvalidDataException("Missing discount command receipt.");
        return receipt;
    }
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<BranchDiscountReceipt> ApplyDiscountAsync(string branch, string device, string requester, string approver,
        BranchDiscountCommand request, DateTimeOffset now, Func<bool> authorized, CancellationToken token)
    {
        DiscountCommandRules.Validate(request); RequireClosingReportUtc(now);
        if (!authorized()) throw new UnauthorizedAccessException();
        using (var previous = CreateCommand("SELECT device_id,requester_employee_id,request_json FROM discount_commands WHERE branch_id=$branch AND request_id=$request;"))
        {
            previous.Parameters.AddWithValue("$branch", branch); previous.Parameters.AddWithValue("$request", request.CommandRequestId);
            var exists = false;
            await using (var reader = await previous.ExecuteReaderAsync(token))
                if (await reader.ReadAsync(token)) { exists = true; if (reader.GetString(0) != device || reader.GetString(1) != requester || reader.GetString(2) != JsonSerializer.Serialize(request)) throw new BranchCommandRequestIdConflictException(); }
            if (exists) return await SqliteTableSessionCommandStore.ReadDiscountRecordAsync(_connection, _transaction, branch, device, requester, request.CommandRequestId, token) ?? throw new InvalidDataException("Missing discount replay.");
        }
        if (await FindReceiptAsync(branch, request.CommandRequestId, token) is not null) throw new BranchCommandRequestIdConflictException();
        using (var collisions = CreateCommand("SELECT 1 FROM kitchen_reprint_requests WHERE branch_id=$branch AND request_id=$request UNION ALL SELECT 1 FROM store_lifecycle_commands WHERE branch_id=$branch AND request_id=$request UNION ALL SELECT 1 FROM transfer_notice_reprints WHERE branch_id=$branch AND request_id=$request LIMIT 1;"))
        {
            collisions.Parameters.AddWithValue("$branch", branch); collisions.Parameters.AddWithValue("$request", request.CommandRequestId);
            if (await collisions.ExecuteScalarAsync(token) is not null) throw new BranchCommandRequestIdConflictException();
        }
        string table;
        using (var session = CreateCommand("SELECT table_id,status,version FROM table_sessions WHERE branch_id=$branch AND table_session_id=$session;"))
        {
            session.Parameters.AddWithValue("$branch", branch); session.Parameters.AddWithValue("$session", request.TableSessionId);
            await using var reader = await session.ExecuteReaderAsync(token);
            if (!await reader.ReadAsync(token)) throw new DiscountStateException("TableSessionNotFound");
            if (reader.GetString(1) != "Ordering") throw new DiscountStateException("InvalidTableSessionState");
            if (reader.GetInt64(2) != request.ExpectedVersion) throw new DiscountStateException("TableVersionConflict");
            table = reader.GetString(0);
        }
        var capture = new BillPreviewCaptureRequest(branch, request.CommandRequestId, TableSessionId.From(request.TableSessionId), TableId.From(table), now);
        var policy = await SqliteBillPreviewContentSource.ReadPolicyAsync(_connection, _transaction, capture, token);
        var lines = (await SqliteBillPreviewContentSource.ReadLinesAsync(_connection, _transaction, capture, token)).Select(line => line.Snapshot).ToArray();
        var index = request.OrderLineId is null ? -1 : Array.FindIndex(lines, line => line.OrderLineId == request.OrderLineId);
        if (request.OrderLineId is not null && index < 0) throw new DiscountStateException("InvalidDiscountTarget");
        var discount = request.DiscountKind is null ? null : new DiscountSnapshot(Enum.Parse<DiscountKind>(request.DiscountKind), request.RequestedValue!.Value);
        var afterPolicy = request.OrderLineId is null ? new BillPolicySnapshot(policy.MasterDataVersion, policy.CalculationPolicyVersion, policy.VatRate, policy.ServiceChargeRate, policy.CurrencyScale, policy.RoundingMode, discount) : policy;
        var afterLines = lines.ToArray();
        if (index >= 0) { var line = lines[index]; afterLines[index] = new(line.OrderLineId, line.SellableItemId, line.DisplayName, line.Quantity, line.UnitPrice, line.FulfillmentType, line.Comment, line.Options, discount); }
        var beforeBill = DiscountMath.Calculate(policy, lines); var afterBill = DiscountMath.Calculate(afterPolicy, afterLines);
        var receipt = new BranchDiscountReceipt(1, branch, device, requester, requester, approver, request, DiscountMath.State(beforeBill, index), DiscountMath.State(afterBill, index), DiscountMath.Totals(beforeBill), DiscountMath.Totals(afterBill), request.ExpectedVersion + 1, now);
        var evidence = JsonSerializer.Serialize(new { BeforePolicy = policy, BeforeLines = lines, AfterPolicy = afterPolicy, AfterLines = afterLines, Receipt = receipt });
        using (var update = CreateCommand(index < 0 ? "UPDATE table_session_billing_policy SET bill_discount_kind=$kind,bill_discount_requested_value=$value WHERE branch_id=$branch AND table_session_id=$session;" :
            "UPDATE order_lines SET discount_kind=$kind,discount_requested_value=$value WHERE branch_id=$branch AND table_session_id=$session AND order_line_id=$line AND active_quantity>0 AND status='Active';"))
        {
            update.Parameters.AddWithValue("$branch", branch); update.Parameters.AddWithValue("$session", request.TableSessionId); update.Parameters.AddWithValue("$line", (object?)request.OrderLineId ?? DBNull.Value);
            update.Parameters.AddWithValue("$kind", (object?)request.DiscountKind ?? DBNull.Value); update.Parameters.AddWithValue("$value", (object?)request.RequestedValue?.ToString(CultureInfo.InvariantCulture) ?? DBNull.Value);
            if (await update.ExecuteNonQueryAsync(token) != 1) throw new DiscountStateException("InvalidDiscountTarget");
        }
        using (var update = CreateCommand("UPDATE table_sessions SET version=version+1 WHERE branch_id=$branch AND table_session_id=$session AND status='Ordering' AND version=$version;"))
        {
            update.Parameters.AddWithValue("$branch", branch); update.Parameters.AddWithValue("$session", request.TableSessionId); update.Parameters.AddWithValue("$version", request.ExpectedVersion);
            if (await update.ExecuteNonQueryAsync(token) != 1) throw new DiscountStateException("TableVersionConflict");
        }
        using (var write = CreateCommand("INSERT INTO discount_commands VALUES($branch,$id,$session,$device,$requester,$approver,$request,$receipt,$evidence,$hash,$at);"))
        {
            foreach (var (key, value) in new (string, object)[] { ("$branch", branch), ("$id", request.CommandRequestId), ("$session", request.TableSessionId), ("$device", device), ("$requester", requester), ("$approver", approver),
                ("$request", JsonSerializer.Serialize(request)), ("$receipt", JsonSerializer.Serialize(receipt)), ("$evidence", evidence), ("$hash", Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(evidence)))), ("$at", FormatTimestamp(now)) }) write.Parameters.AddWithValue(key, value);
            await write.ExecuteNonQueryAsync(token);
        }
        var transition = new TableSessionTransitioned(TableSessionId.From(request.TableSessionId), TableSessionAction.ApplyDiscount, TableSessionStatus.Ordering, TableSessionStatus.Ordering,
            TableId.From(table), TableId.From(table), receipt.TableVersion, requester, device, now, null);
        await AddAuditAsync(new($"{branch}:{request.CommandRequestId}:discount-audit", branch, request.CommandRequestId, transition), token);
        await AddCloudOutboxAsync(new($"{branch}:{request.CommandRequestId}:discount-cloud", branch, request.CommandRequestId, TableSessionId.From(request.TableSessionId), TableSessionAction.ApplyDiscount, receipt.TableVersion, now), token);
        await AddReceiptAsync(new(request.CommandRequestId, branch, device, requester, now, BranchCommandOutcome.BranchAccepted, TableSessionId.From(request.TableSessionId), TableSessionStatus.Ordering, receipt.TableVersion, null, now), token);
        if (!authorized()) throw new UnauthorizedAccessException();
        return receipt;
    }
}
