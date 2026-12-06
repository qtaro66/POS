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

public sealed class PriceOverrideStateException(string code) : Exception(code) { public string Code { get; } = code; }
public static class PriceOverrideRules
{
    public static void Validate(BranchPriceOverrideCommand command)
    {
        ArgumentNullException.ThrowIfNull(command);
        static bool Id(string? value, int max) => !string.IsNullOrWhiteSpace(value) && value.Length <= max && value == value.Trim() && !value.Any(char.IsControl);
        if (command.SchemaVersion != 1 || !Guid.TryParseExact(command.CommandRequestId, "D", out var id) || id.ToString("D") != command.CommandRequestId ||
            !Id(command.TableSessionId, 128) || !Id(command.OrderLineId, 1024) || command.ExpectedVersion < 1 || command.ExpectedVersion == long.MaxValue || command.NewUnitPrice < 0 ||
            command.Reason is not null && (command.Reason.Length > 500 || command.Reason != command.Reason.Trim() || command.Reason.Any(char.IsControl))) throw new ArgumentException("Invalid price override command.");
    }
}
internal static class PriceOverrideMath
{
    internal static OrderLineSnapshot Replace(OrderLineSnapshot line, decimal price) => new(line.OrderLineId, line.SellableItemId, line.DisplayName, line.Quantity, price, line.FulfillmentType, line.Comment, line.Options, line.Discount);
    internal static BranchTransferItemsTotals Totals(BillCalculation bill) => new(bill.ItemGrossAmount, bill.LineDiscountAmount, bill.BillDiscount.AppliedAmount, bill.ServiceChargeAmount, bill.VatInclusiveAmount, bill.RoundingAdjustment, bill.AmountDue);
    internal static BranchDiscountState State(BillCalculation bill, int index)
    {
        var value = index < 0 ? bill.Policy.BillDiscount : bill.Lines[index].Snapshot.Discount;
        var discount = index < 0 ? bill.BillDiscount : bill.Lines[index].Discount;
        return new(value?.Kind.ToString(), value?.RequestedValue, index < 0 ? bill.ItemNetAmount : bill.Lines[index].GrossAmount, discount.RequestedAmount, discount.AppliedAmount);
    }
    internal static void ValidateEvidence(JsonElement evidence, BranchPriceOverrideReceipt receipt)
    {
        var policy = evidence.GetProperty("Policy").Deserialize<BillPolicySnapshot>() ?? throw new InvalidDataException("Missing price policy.");
        var lines = evidence.GetProperty("BeforeLines").Deserialize<OrderLineSnapshot[]>() ?? throw new InvalidDataException("Missing price lines.");
        if (lines.Length == 0 || lines.Any(line => line is null)) throw new InvalidDataException("Invalid price lines.");
        var index = Array.FindIndex(lines, line => line.OrderLineId == receipt.Command.OrderLineId);
        if (index < 0 || lines[index].UnitPrice != receipt.PreviousUnitPrice || evidence.GetProperty("MasterUnitPrice").GetDecimal() != receipt.MasterUnitPrice) throw new InvalidDataException("Invalid price target.");
        var after = lines.ToArray(); after[index] = Replace(lines[index], receipt.Command.NewUnitPrice);
        var beforeCalculation = BillCalculator.Calculate(policy, lines); var afterCalculation = BillCalculator.Calculate(policy, after);
        if (JsonSerializer.Serialize(beforeCalculation) != evidence.GetProperty("BeforeCalculation").GetRawText() || JsonSerializer.Serialize(afterCalculation) != evidence.GetProperty("AfterCalculation").GetRawText() ||
            State(beforeCalculation, index) != receipt.BeforeLineDiscount || State(afterCalculation, index) != receipt.AfterLineDiscount || State(beforeCalculation, -1) != receipt.BeforeBillDiscount || State(afterCalculation, -1) != receipt.AfterBillDiscount ||
            JsonSerializer.Serialize(after) != evidence.GetProperty("AfterLines").GetRawText() || Totals(BillCalculator.Calculate(policy, lines)) != receipt.BeforeTotals || Totals(BillCalculator.Calculate(policy, after)) != receipt.AfterTotals)
            throw new InvalidDataException("Contradictory price evidence.");
    }
}

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<BranchPriceOverrideReceipt> OverrideItemPriceAsync(string branch, string device, string requester, string approver,
        BranchPriceOverrideCommand command, DateTimeOffset now, Func<bool> stillAuthorized, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((transaction, cancellation) => ((SqliteTableSessionCommandTransaction)transaction).OverrideItemPriceAsync(branch, device, requester, approver, command, now, stillAuthorized, cancellation), token);

    public async Task<BranchPriceOverrideReceipt?> ReadPriceOverrideAsync(string branch, string device, string requester, string id, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        return await ReadPriceOverrideRecordAsync(connection, transaction, branch, device, requester, id, token);
    }
    internal static async Task<BranchPriceOverrideReceipt?> ReadPriceOverrideRecordAsync(SqliteConnection connection, SqliteTransaction transaction,
        string branch, string device, string requester, string id, CancellationToken token)
    {
        using var query = TransferItemsPlan.Command(connection, transaction, """
            SELECT request_json,receipt_json,evidence_json,evidence_sha256,created_at,approver_employee_id,table_session_id
            FROM price_override_commands WHERE branch_id=$branch AND request_id=$id AND device_id=$device AND requester_employee_id=$requester;
            """, branch);
        query.Parameters.AddWithValue("$id", id); query.Parameters.AddWithValue("$device", device); query.Parameters.AddWithValue("$requester", requester);
        string requestJson, receiptJson, evidenceJson, hash, at, approver, session;
        await using (var reader = await query.ExecuteReaderAsync(token))
        {
            if (!await reader.ReadAsync(token)) return null;
            requestJson = reader.GetString(0); receiptJson = reader.GetString(1); evidenceJson = reader.GetString(2); hash = reader.GetString(3); at = reader.GetString(4); approver = reader.GetString(5); session = reader.GetString(6);
        }
        var receipt = JsonSerializer.Deserialize<BranchPriceOverrideReceipt>(receiptJson) ?? throw new InvalidDataException("Missing price override receipt.");
        try { PriceOverrideRules.Validate(receipt.Command); } catch (ArgumentException error) { throw new InvalidDataException("Invalid stored price override command.", error); }
        using var evidence = JsonDocument.Parse(evidenceJson);
        if (Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(evidenceJson))) != hash || evidence.RootElement.GetProperty("Receipt").GetRawText() != receiptJson ||
            JsonSerializer.Serialize(receipt) != receiptJson || JsonSerializer.Serialize(receipt.Command) != requestJson || receipt.SchemaVersion != 1 ||
            receipt.BranchId != branch || receipt.DeviceId != device || receipt.RequesterEmployeeId != requester || receipt.InitiatorEmployeeId != requester ||
            receipt.ApproverEmployeeId != approver || string.IsNullOrWhiteSpace(approver) || receipt.Command.CommandRequestId != id || receipt.Command.TableSessionId != session ||
            receipt.TableVersion != receipt.Command.ExpectedVersion + 1 || receipt.CommittedAt.Offset != TimeSpan.Zero || receipt.CommittedAt.ToString("O", CultureInfo.InvariantCulture) != at ||
            receipt.MasterUnitPrice < 0 || receipt.PreviousUnitPrice < 0 || receipt.EffectiveUnitPrice != receipt.Command.NewUnitPrice || receipt.BeforeTotals is null || receipt.AfterTotals is null) throw new InvalidDataException("Invalid price override evidence.");
        try { PriceOverrideMath.ValidateEvidence(evidence.RootElement, receipt); } catch (ArgumentException error) { throw new InvalidDataException("Invalid stored price override calculation.", error); }
        using var audit = TransferItemsPlan.Command(connection, transaction, """
            SELECT COUNT(*) FROM table_session_audit WHERE branch_id=$branch AND request_id=$id AND action='OverrideItemPrice'
                AND table_session_id=$session AND employee_id=$requester AND device_id=$device AND table_version=$version
                AND previous_status='Ordering' AND current_status='Ordering' AND occurred_at=$at AND reason IS $reason;
            """, branch);
        foreach (var (key, value) in new (string, object)[] { ("$id", id), ("$session", session), ("$requester", requester), ("$device", device), ("$version", receipt.TableVersion), ("$at", at) }) audit.Parameters.AddWithValue(key, value);
        audit.Parameters.AddWithValue("$reason", string.IsNullOrEmpty(receipt.Command.Reason) ? DBNull.Value : receipt.Command.Reason);
        if (Convert.ToInt64(await audit.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 1) throw new InvalidDataException("Missing price override actor audit.");
        using var generic = TransferItemsPlan.Command(connection, transaction, """
            SELECT COUNT(*) FROM command_receipts WHERE branch_id=$branch AND request_id=$id AND device_id=$device AND employee_id=$requester
                AND table_session_id=$session AND table_version=$version AND outcome='BranchAccepted' AND session_status='Ordering' AND error_code IS NULL AND server_received_at=$at;
            """, branch);
        foreach (var (key, value) in new (string, object)[] { ("$id", id), ("$device", device), ("$requester", requester), ("$session", session), ("$version", receipt.TableVersion), ("$at", at) }) generic.Parameters.AddWithValue(key, value);
        if (Convert.ToInt64(await generic.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 1) throw new InvalidDataException("Missing price override command receipt.");
        return receipt;
    }
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<BranchPriceOverrideReceipt> OverrideItemPriceAsync(string branch, string device, string requester, string approver,
        BranchPriceOverrideCommand request, DateTimeOffset now, Func<bool> authorized, CancellationToken token)
    {
        PriceOverrideRules.Validate(request); RequireClosingReportUtc(now);
        if (!authorized()) throw new UnauthorizedAccessException();
        using (var previous = CreateCommand("SELECT device_id,requester_employee_id,request_json FROM price_override_commands WHERE branch_id=$branch AND request_id=$request;"))
        {
            previous.Parameters.AddWithValue("$branch", branch); previous.Parameters.AddWithValue("$request", request.CommandRequestId);
            var exists = false;
            await using (var reader = await previous.ExecuteReaderAsync(token))
                if (await reader.ReadAsync(token)) { exists = true; if (reader.GetString(0) != device || reader.GetString(1) != requester || reader.GetString(2) != JsonSerializer.Serialize(request)) throw new BranchCommandRequestIdConflictException(); }
            if (exists) return await SqliteTableSessionCommandStore.ReadPriceOverrideRecordAsync(_connection, _transaction, branch, device, requester, request.CommandRequestId, token) ?? throw new InvalidDataException("Missing price override replay.");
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
            if (!await reader.ReadAsync(token)) throw new PriceOverrideStateException("TableSessionNotFound");
            if (reader.GetString(1) != "Ordering") throw new PriceOverrideStateException("InvalidTableSessionState");
            if (reader.GetInt64(2) != request.ExpectedVersion) throw new PriceOverrideStateException("TableVersionConflict");
            table = reader.GetString(0);
        }
        var capture = new BillPreviewCaptureRequest(branch, request.CommandRequestId, TableSessionId.From(request.TableSessionId), TableId.From(table), now);
        var policy = await SqliteBillPreviewContentSource.ReadPolicyAsync(_connection, _transaction, capture, token);
        var lines = (await SqliteBillPreviewContentSource.ReadLinesAsync(_connection, _transaction, capture, token)).Select(line => line.Snapshot).ToArray();
        var index = Array.FindIndex(lines, line => line.OrderLineId == request.OrderLineId);
        if (index < 0) throw new PriceOverrideStateException("InvalidPriceOverrideTarget");
        var master = await ReadCapturedMasterPriceAsync(branch, request.OrderLineId, token);
        var afterLines = lines.ToArray(); afterLines[index] = PriceOverrideMath.Replace(lines[index], request.NewUnitPrice);
        var beforeCalculation = BillCalculator.Calculate(policy, lines); var afterCalculation = BillCalculator.Calculate(policy, afterLines);
        var receipt = new BranchPriceOverrideReceipt(1, branch, device, requester, requester, approver, request, master, lines[index].UnitPrice, request.NewUnitPrice,
            PriceOverrideMath.State(beforeCalculation, index), PriceOverrideMath.State(afterCalculation, index), PriceOverrideMath.State(beforeCalculation, -1), PriceOverrideMath.State(afterCalculation, -1),
            PriceOverrideMath.Totals(beforeCalculation), PriceOverrideMath.Totals(afterCalculation), request.ExpectedVersion + 1, now);
        var evidence = JsonSerializer.Serialize(new { Policy = policy, BeforeLines = lines, AfterLines = afterLines, BeforeCalculation = beforeCalculation, AfterCalculation = afterCalculation, MasterUnitPrice = master, Receipt = receipt });
        using (var update = CreateCommand("UPDATE order_lines SET unit_price=$price WHERE branch_id=$branch AND table_session_id=$session AND order_line_id=$line AND status='Active' AND active_quantity>0;"))
        {
            update.Parameters.AddWithValue("$branch", branch); update.Parameters.AddWithValue("$session", request.TableSessionId); update.Parameters.AddWithValue("$line", request.OrderLineId); update.Parameters.AddWithValue("$price", request.NewUnitPrice.ToString(CultureInfo.InvariantCulture));
            if (await update.ExecuteNonQueryAsync(token) != 1) throw new PriceOverrideStateException("InvalidPriceOverrideTarget");
        }
        using (var update = CreateCommand("UPDATE table_sessions SET version=version+1 WHERE branch_id=$branch AND table_session_id=$session AND status='Ordering' AND version=$version;"))
        {
            update.Parameters.AddWithValue("$branch", branch); update.Parameters.AddWithValue("$session", request.TableSessionId); update.Parameters.AddWithValue("$version", request.ExpectedVersion);
            if (await update.ExecuteNonQueryAsync(token) != 1) throw new PriceOverrideStateException("TableVersionConflict");
        }
        using (var write = CreateCommand("INSERT INTO price_override_commands VALUES($branch,$id,$session,$device,$requester,$approver,$request,$receipt,$evidence,$hash,$at);"))
        {
            foreach (var (key, value) in new (string, object)[] { ("$branch", branch), ("$id", request.CommandRequestId), ("$session", request.TableSessionId), ("$device", device), ("$requester", requester), ("$approver", approver),
                ("$request", JsonSerializer.Serialize(request)), ("$receipt", JsonSerializer.Serialize(receipt)), ("$evidence", evidence), ("$hash", Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(evidence)))), ("$at", FormatTimestamp(now)) }) write.Parameters.AddWithValue(key, value);
            await write.ExecuteNonQueryAsync(token);
        }
        var transition = new TableSessionTransitioned(TableSessionId.From(request.TableSessionId), TableSessionAction.OverrideItemPrice, TableSessionStatus.Ordering, TableSessionStatus.Ordering,
            TableId.From(table), TableId.From(table), receipt.TableVersion, requester, device, now, string.IsNullOrEmpty(request.Reason) ? null : request.Reason);
        await AddAuditAsync(new($"{branch}:{request.CommandRequestId}:price-audit", branch, request.CommandRequestId, transition), token);
        await AddCloudOutboxAsync(new($"{branch}:{request.CommandRequestId}:price-cloud", branch, request.CommandRequestId, TableSessionId.From(request.TableSessionId), TableSessionAction.OverrideItemPrice, receipt.TableVersion, now), token);
        await AddReceiptAsync(new(request.CommandRequestId, branch, device, requester, now, BranchCommandOutcome.BranchAccepted, TableSessionId.From(request.TableSessionId), TableSessionStatus.Ordering, receipt.TableVersion, null, now), token);
        if (!authorized()) throw new UnauthorizedAccessException();
        return receipt;
    }
    private async Task<decimal> ReadCapturedMasterPriceAsync(string branch, string line, CancellationToken token)
    {
        using var origin = CreateCommand("SELECT master_unit_price FROM order_lines WHERE branch_id=$branch AND order_line_id=$line;");
        origin.Parameters.AddWithValue("$branch", branch); origin.Parameters.AddWithValue("$line", line);
        var raw = await origin.ExecuteScalarAsync(token);
        if (raw is not string text || !decimal.TryParse(text, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var master) || master < 0) throw new InvalidDataException("Missing captured master price.");
        return master;
    }
}
