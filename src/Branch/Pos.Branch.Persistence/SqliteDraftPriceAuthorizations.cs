using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Application.MasterData;
using Pos.Application.Orders;
using Pos.Application.TableSessions;
using Pos.Contracts.Ordering;
using Pos.Domain.TableSessions;

namespace Pos.Branch.Infrastructure.Sqlite;

public static class DraftPriceRules
{
    public static bool CommandId(string? value) => Guid.TryParseExact(value, "D", out var id) && id.ToString("D") == value;
    public static void Validate(BranchDraftPriceCommand value)
    {
        ArgumentNullException.ThrowIfNull(value);
        static bool Id(string? text) => !string.IsNullOrWhiteSpace(text) && text.Length <= 128 && text == text.Trim() && !text.Any(char.IsControl);
        if (value.SchemaVersion != 1 || !CommandId(value.CommandRequestId) || !CommandId(value.DraftLineId) ||
            !Id(value.TableSessionId) || !Id(value.SellableItemId) || value.ExpectedVersion < 1 || value.ExpectedVersion == long.MaxValue ||
            value.NewUnitPrice < 0 || value.PreviousAuthorizationId is not null && !CommandId(value.PreviousAuthorizationId) ||
            value.Reason is not null && (value.Reason.Length > 500 || value.Reason != value.Reason.Trim() || value.Reason.Any(char.IsControl)))
            throw new ArgumentException("Invalid draft price request.");
    }
    internal static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
}

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<BranchDraftPriceReceipt> AuthorizeDraftPriceAsync(string branch, string device, string requester, string approver,
        BranchDraftPriceCommand command, DateTimeOffset now, Func<bool> authorized, CancellationToken token = default) =>
        ExecuteAtomicallyAsync((transaction, cancellation) => ((SqliteTableSessionCommandTransaction)transaction).AuthorizeDraftPriceAsync(branch, device, requester, approver, command, now, authorized, cancellation), token);

    public async Task<BranchDraftPriceReceipt?> ReadDraftPriceAsync(string branch, string device, string requester, string id, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        return await ReadDraftPriceRecordAsync(connection, transaction, branch, device, requester, id, token);
    }

    internal static async Task<BranchDraftPriceReceipt?> ReadDraftPriceRecordAsync(SqliteConnection connection, SqliteTransaction transaction,
        string branch, string device, string requester, string id, CancellationToken token)
    {
        using var command = connection.CreateCommand(); command.Transaction = transaction;
        command.CommandText = "SELECT receipt_json,receipt_sha256,table_session_id,draft_line_id,previous_authorization_id FROM draft_price_authorizations WHERE branch_id=$branch AND request_id=$id AND device_id=$device AND requester_employee_id=$requester;";
        foreach (var (key, value) in new[] { ("$branch", branch), ("$id", id), ("$device", device), ("$requester", requester) }) command.Parameters.AddWithValue(key, value);
        string json, hash, session, line; string? previous;
        await using (var reader = await command.ExecuteReaderAsync(token))
        {
            if (!await reader.ReadAsync(token)) return null;
            json = reader.GetString(0); hash = reader.GetString(1); session = reader.GetString(2); line = reader.GetString(3); previous = reader.IsDBNull(4) ? null : reader.GetString(4);
        }
        if (DraftPriceRules.Hash(json) != hash) throw new InvalidDataException("Invalid draft price evidence.");
        var receipt = JsonSerializer.Deserialize<BranchDraftPriceReceipt>(json) ?? throw new InvalidDataException("Missing draft price receipt.");
        try { DraftPriceRules.Validate(receipt.Command); }
        catch (ArgumentException error) { throw new InvalidDataException("Invalid stored draft price command.", error); }
        if (receipt.SchemaVersion != 1 || receipt.BranchId != branch || receipt.DeviceId != device || receipt.RequesterEmployeeId != requester || receipt.InitiatorEmployeeId != requester ||
            string.IsNullOrWhiteSpace(receipt.ApproverEmployeeId) || receipt.Command.CommandRequestId != id || receipt.Command.TableSessionId != session || receipt.Command.DraftLineId != line || receipt.Command.PreviousAuthorizationId != previous ||
            receipt.EffectiveUnitPrice != receipt.Command.NewUnitPrice || receipt.MasterUnitPrice < 0 || receipt.PreviousUnitPrice < 0 || receipt.TableVersion != receipt.Command.ExpectedVersion + 1 ||
            receipt.CommittedAt.Offset != TimeSpan.Zero || JsonSerializer.Serialize(receipt) != json) throw new InvalidDataException("Contradictory draft price receipt.");
        using var correlation = connection.CreateCommand(); correlation.Transaction = transaction;
        correlation.CommandText = """
            SELECT (SELECT COUNT(*) FROM command_receipts WHERE branch_id=$branch AND request_id=$id AND device_id=$device AND employee_id=$requester AND outcome='BranchAccepted' AND table_session_id=$session AND table_version=$version AND session_status='Ordering' AND error_code IS NULL AND server_received_at=$at)
                 + (SELECT COUNT(*) FROM table_session_audit WHERE branch_id=$branch AND request_id=$id AND action='OverrideItemPrice' AND employee_id=$requester AND device_id=$device AND table_session_id=$session AND table_version=$version AND previous_status='Ordering' AND current_status='Ordering' AND occurred_at=$at AND reason IS $reason)
                 + (SELECT COUNT(*) FROM cloud_sync_outbox WHERE branch_id=$branch AND request_id=$id AND action='OverrideItemPrice' AND table_session_id=$session AND table_version=$version AND created_at=$at);
            """;
        foreach (var (key, value) in new (string, object)[] { ("$branch", branch), ("$id", id), ("$device", device), ("$requester", requester), ("$session", session), ("$version", receipt.TableVersion), ("$at", receipt.CommittedAt.ToString("O", CultureInfo.InvariantCulture)), ("$reason", string.IsNullOrEmpty(receipt.Command.Reason) ? DBNull.Value : receipt.Command.Reason) }) correlation.Parameters.AddWithValue(key, value);
        if (Convert.ToInt64(await correlation.ExecuteScalarAsync(token), CultureInfo.InvariantCulture) != 3) throw new InvalidDataException("Uncorrelated draft price receipt.");
        return receipt;
    }
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    private async Task<bool> DraftPriceExistsAsync(string branch, string id, CancellationToken token)
    {
        using var command = CreateCommand("SELECT 1 FROM draft_price_authorizations WHERE branch_id=$branch AND request_id=$id;");
        command.Parameters.AddWithValue("$branch", branch); command.Parameters.AddWithValue("$id", id);
        return await command.ExecuteScalarAsync(token) is not null;
    }

    public async Task<BranchDraftPriceReceipt> AuthorizeDraftPriceAsync(string branch, string device, string requester, string approver,
        BranchDraftPriceCommand request, DateTimeOffset now, Func<bool> authorized, CancellationToken token)
    {
        DraftPriceRules.Validate(request);
        if (!authorized()) throw new UnauthorizedAccessException();
        if (await DraftPriceExistsAsync(branch, request.CommandRequestId, token))
        {
            var old = await SqliteTableSessionCommandStore.ReadDraftPriceRecordAsync(_connection, _transaction, branch, device, requester, request.CommandRequestId, token);
            if (old is null || old.Command != request) throw new BranchCommandRequestIdConflictException();
            if (!authorized()) throw new UnauthorizedAccessException();
            return old;
        }
        if (await FindReceiptAsync(branch, request.CommandRequestId, token) is not null) throw new BranchCommandRequestIdConflictException();
        using (var collisions = CreateCommand("SELECT 1 FROM kitchen_reprint_requests WHERE branch_id=$branch AND request_id=$id UNION ALL SELECT 1 FROM store_lifecycle_commands WHERE branch_id=$branch AND request_id=$id UNION ALL SELECT 1 FROM transfer_notice_reprints WHERE branch_id=$branch AND request_id=$id LIMIT 1;"))
        {
            collisions.Parameters.AddWithValue("$branch", branch); collisions.Parameters.AddWithValue("$id", request.CommandRequestId);
            if (await collisions.ExecuteScalarAsync(token) is not null) throw new BranchCommandRequestIdConflictException();
        }
        var session = await FindSessionAsync(branch, TableSessionId.From(request.TableSessionId), token) ?? throw new PriceOverrideStateException("TableSessionNotFound");
        if (session.Status != TableSessionStatus.Ordering) throw new PriceOverrideStateException("InvalidTableSessionState");
        if (session.Version != request.ExpectedVersion) throw new PriceOverrideStateException("TableVersionConflict");
        using var policy = CreateCommand("SELECT master_data_version FROM table_session_billing_policy WHERE branch_id=$branch AND table_session_id=$session;");
        policy.Parameters.AddWithValue("$branch", branch); policy.Parameters.AddWithValue("$session", request.TableSessionId);
        if (await policy.ExecuteScalarAsync(token) is not string version) throw new InvalidDataException("Missing draft catalog.");
        var item = await SqliteCatalogSnapshotResolver.ReadItemAsync(_connection, _transaction, branch, version, request.SellableItemId, token);
        if (item?.ResolvedPrice is not { } master || master < 0 || item.Kind == CatalogItemKind.Topping) throw new PriceOverrideStateException("InvalidDraftPriceTarget");
        var availability = await SqliteCatalogSnapshotResolver.ReadCurrentAvailabilityAsync(_connection, _transaction, branch, [request.SellableItemId], token);
        if (!availability.TryGetValue(request.SellableItemId, out var available) || !available.ExistsInActivePackage || !available.CentralActive || !available.BranchCatalogEnabled || !available.HasResolvedPrice || available.SoldOut)
            throw new PriceOverrideStateException("InvalidDraftPriceTarget");
        var previousPrice = master;
        using (var slot = CreateCommand("""
            SELECT request_id FROM draft_price_authorizations a WHERE branch_id=$branch AND device_id=$device AND requester_employee_id=$requester AND table_session_id=$session AND draft_line_id=$line
            AND NOT EXISTS(SELECT 1 FROM draft_price_authorizations newer WHERE newer.branch_id=a.branch_id AND newer.previous_authorization_id=a.request_id);
            """))
        {
            foreach (var (key, value) in new[] { ("$branch", branch), ("$device", device), ("$requester", requester), ("$session", request.TableSessionId), ("$line", request.DraftLineId) }) slot.Parameters.AddWithValue(key, value);
            var head = await slot.ExecuteScalarAsync(token) as string;
            if (head != request.PreviousAuthorizationId) throw new PriceOverrideStateException("DraftPriceAuthorizationChanged");
            if (head is not null)
            {
                var previous = await SqliteTableSessionCommandStore.ReadDraftPriceRecordAsync(_connection, _transaction, branch, device, requester, head, token) ?? throw new InvalidDataException();
                if (previous.Command.SellableItemId != request.SellableItemId || previous.MasterUnitPrice != master) throw new PriceOverrideStateException("InvalidDraftPriceTarget");
                previousPrice = previous.EffectiveUnitPrice;
            }
        }
        if (await DraftLineConsumedAsync(branch, device, requester, request.TableSessionId, request.DraftLineId, token)) throw new PriceOverrideStateException("DraftPriceAlreadyConsumed");
        var receipt = new BranchDraftPriceReceipt(1, branch, device, requester, requester, approver, request, master, previousPrice, request.NewUnitPrice, request.ExpectedVersion + 1, now);
        var json = JsonSerializer.Serialize(receipt);
        using (var write = CreateCommand("INSERT INTO draft_price_authorizations VALUES($branch,$id,$device,$requester,$session,$line,$previous,$json,$hash);"))
        {
            foreach (var (key, value) in new (string, object)[] { ("$branch", branch), ("$id", request.CommandRequestId), ("$device", device), ("$requester", requester), ("$session", request.TableSessionId), ("$line", request.DraftLineId), ("$previous", (object?)request.PreviousAuthorizationId ?? DBNull.Value), ("$json", json), ("$hash", DraftPriceRules.Hash(json)) }) write.Parameters.AddWithValue(key, value);
            await write.ExecuteNonQueryAsync(token);
        }
        var transition = new TableSessionTransitioned(session.Id, TableSessionAction.OverrideItemPrice, session.Status, session.Status, session.CurrentTableId, session.CurrentTableId,
            receipt.TableVersion, requester, device, now, string.IsNullOrEmpty(request.Reason) ? null : request.Reason);
        using (var update = CreateCommand("UPDATE table_sessions SET version=version+1 WHERE branch_id=$branch AND table_session_id=$session AND version=$version AND status='Ordering';"))
        {
            update.Parameters.AddWithValue("$branch", branch); update.Parameters.AddWithValue("$session", request.TableSessionId); update.Parameters.AddWithValue("$version", request.ExpectedVersion);
            if (await update.ExecuteNonQueryAsync(token) != 1) throw new PriceOverrideStateException("TableVersionConflict");
        }
        await AddAuditAsync(new($"{branch}:{request.CommandRequestId}:draft-price-audit", branch, request.CommandRequestId, transition), token);
        await AddCloudOutboxAsync(new($"{branch}:{request.CommandRequestId}:draft-price-cloud", branch, request.CommandRequestId, session.Id, TableSessionAction.OverrideItemPrice, receipt.TableVersion, now), token);
        await AddReceiptAsync(new(request.CommandRequestId, branch, device, requester, now, BranchCommandOutcome.BranchAccepted, session.Id, session.Status, receipt.TableVersion, null, now), token);
        if (!authorized()) throw new UnauthorizedAccessException();
        return receipt;
    }

    private async Task<bool> DraftLineConsumedAsync(string branch, string device, string requester, string session, string line, CancellationToken token)
    {
        using var query = CreateCommand("SELECT 1 FROM draft_price_consumptions WHERE branch_id=$branch AND device_id=$device AND requester_employee_id=$requester AND table_session_id=$session AND draft_line_id=$line;");
        foreach (var (key, value) in new[] { ("$branch", branch), ("$device", device), ("$requester", requester), ("$session", session), ("$line", line) }) query.Parameters.AddWithValue(key, value);
        return await query.ExecuteScalarAsync(token) is not null;
    }

    public async Task<AuthorizedDraftPrice> ResolveDraftPriceAsync(BranchCommandMetadata metadata, string authorizationId, string sellableItemId, decimal catalogPrice, CancellationToken token)
    {
        var receipt = await SqliteTableSessionCommandStore.ReadDraftPriceRecordAsync(_connection, _transaction, metadata.BranchId, metadata.DeviceId, metadata.EmployeeId, authorizationId, token);
        if (receipt is null || receipt.Command.TableSessionId != metadata.TableSessionId.Value || receipt.Command.SellableItemId != sellableItemId || receipt.MasterUnitPrice != catalogPrice ||
            await DraftLineConsumedAsync(metadata.BranchId, metadata.DeviceId, metadata.EmployeeId, metadata.TableSessionId.Value, receipt.Command.DraftLineId, token)) throw new DraftPriceAuthorizationException();
        using var newer = CreateCommand("SELECT 1 FROM draft_price_authorizations WHERE branch_id=$branch AND previous_authorization_id=$id;");
        newer.Parameters.AddWithValue("$branch", metadata.BranchId); newer.Parameters.AddWithValue("$id", authorizationId);
        if (await newer.ExecuteScalarAsync(token) is not null) throw new DraftPriceAuthorizationException();
        return new(receipt.MasterUnitPrice, receipt.EffectiveUnitPrice);
    }

    private async Task ConsumeDraftPriceAsync(OrderBatchSnapshot batch, OrderLineSnapshot line, CancellationToken token)
    {
        if (line.PriceAuthorizationId is not { } id) return;
        var receipt = await SqliteTableSessionCommandStore.ReadDraftPriceRecordAsync(_connection, _transaction, batch.BranchId, batch.DeviceId, batch.EmployeeId, id, token) ?? throw new DraftPriceAuthorizationException();
        if (receipt.Command.TableSessionId != batch.TableSessionId.Value || receipt.Command.SellableItemId != line.SellableItemId || receipt.EffectiveUnitPrice != line.UnitPrice || receipt.MasterUnitPrice != line.MasterUnitPrice) throw new DraftPriceAuthorizationException();
        using var write = CreateCommand("INSERT INTO draft_price_consumptions VALUES($branch,$id,$draft,$device,$requester,$session,$line,$request);");
        foreach (var (key, value) in new[] { ("$branch", batch.BranchId), ("$id", id), ("$draft", receipt.Command.DraftLineId), ("$device", batch.DeviceId), ("$requester", batch.EmployeeId), ("$session", batch.TableSessionId.Value), ("$line", line.OrderLineId), ("$request", batch.RequestId) }) write.Parameters.AddWithValue(key, value);
        await write.ExecuteNonQueryAsync(token);
    }
}
