using System.Text.Json.Serialization;
using Pos.Domain.TableSessions;

namespace Pos.Application.TableSessions;

public sealed record TransferNotificationSelection(string OrderLineId, int Quantity);
public sealed record ChangeTableCommand(BranchCommandMetadata Metadata, long ExpectedVersion, TableId DestinationTableId, string Reason,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<TransferNotificationSelection>? NotificationSelections = null);

public interface IChangeTableCommandTransaction
{
    Task<bool> MatchesChangeTableRequestAsync(ChangeTableCommand command, CancellationToken token);
    Task AddChangeTableRequestAsync(ChangeTableCommand command, CancellationToken token);
    Task<bool> IsChangeTableDestinationRegisteredAsync(string branchId, string masterVersion, TableId tableId, CancellationToken token);
    Task<bool> CaptureChangeTableNoticesAsync(ChangeTableCommand command, TableId sourceTableId, DateTimeOffset now, CancellationToken token);
}

public sealed partial class TableSessionCommandService
{
    public Task<BranchCommandReceipt> ChangeTableAsync(ChangeTableCommand command, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(command.Metadata);
        ArgumentNullException.ThrowIfNull(command.DestinationTableId);
        ArgumentOutOfRangeException.ThrowIfLessThan(command.ExpectedVersion, 1);
        if (string.IsNullOrWhiteSpace(command.Reason) || command.Reason != command.Reason.Trim() || command.Reason.Length > 500 || command.Reason.Any(char.IsControl))
        {
            throw new ArgumentException("A normalized move reason is required.", nameof(command));
        }
        if (command.NotificationSelections is { } selections && (selections.Count > 1000 ||
            selections.Any(selection => selection is null || string.IsNullOrWhiteSpace(selection.OrderLineId) || selection.OrderLineId.Length > 1024 || selection.OrderLineId != selection.OrderLineId.Trim() || selection.OrderLineId.Any(char.IsControl) || selection.Quantity < 0) ||
            selections.Select(selection => selection.OrderLineId).Distinct(StringComparer.Ordinal).Count() != selections.Count))
            throw new ArgumentException("Invalid transfer notification selections.", nameof(command));
        if (command.NotificationSelections is { } capturedSelections)
            command = command with { NotificationSelections = Array.AsReadOnly(capturedSelections.Select(selection => selection with { }).ToArray()) };
        return _store.ExecuteAtomicallyAsync(async (transaction, token) =>
        {
            var move = (IChangeTableCommandTransaction)transaction;
            var metadata = command.Metadata;
            var previous = await transaction.FindReceiptAsync(metadata.BranchId, metadata.RequestId, token);
            if (previous is not null)
            {
                if (await move.MatchesChangeTableRequestAsync(command, token)) { return previous; }
                throw new BranchCommandRequestIdConflictException();
            }
            await move.AddChangeTableRequestAsync(command, token);
            var now = _clock.UtcNow;
            var session = await transaction.FindSessionAsync(metadata.BranchId, metadata.TableSessionId, token);
            if (session is null) { return await PersistRejectionAsync(transaction, metadata, now, "TableSessionNotFound", token); }
            if (session.Version != command.ExpectedVersion) { return await PersistRejectionAsync(transaction, metadata, now, "TableVersionConflict", token, session); }
            if (session.Status != TableSessionStatus.Ordering) { return await PersistRejectionAsync(transaction, metadata, now, "InvalidTableSessionState", token, session); }
            if (session.CurrentTableId == command.DestinationTableId) { return await PersistRejectionAsync(transaction, metadata, now, "DestinationTableMustDiffer", token, session); }
            // Destination availability uses the current registry; session billing/catalog remain frozen.
            var master = await transaction.FindActiveMasterDataSnapshotAsync(metadata.BranchId, token);
            if (master is null) { return await PersistRejectionAsync(transaction, metadata, now, "ActiveMasterDataUnavailable", token, session); }
            if (!await move.IsChangeTableDestinationRegisteredAsync(metadata.BranchId, master.MasterDataVersion, command.DestinationTableId, token))
            {
                return await PersistRejectionAsync(transaction, metadata, now, "TableNotRegistered", token, session);
            }
            if (await transaction.FindActiveSessionByTableAsync(metadata.BranchId, command.DestinationTableId, token) is not null)
            {
                return await PersistRejectionAsync(transaction, metadata, now, "DestinationTableMustBeAvailable", token, session);
            }
            if (!await move.CaptureChangeTableNoticesAsync(command, session.CurrentTableId, now, token))
                return await PersistRejectionAsync(transaction, metadata, now, "InvalidTransferNotificationSelection", token, session);
            session.ChangeTable(command.DestinationTableId, true, new(metadata.EmployeeId, metadata.DeviceId, now, command.Reason));
            await transaction.UpdateSessionAsync(metadata.BranchId, session, command.ExpectedVersion, token);
            var receipt = Accepted(metadata, session, now);
            await PersistAcceptedTransitionAsync(transaction, metadata, session, receipt, token);
            return receipt;
        }, cancellationToken);
    }
}
