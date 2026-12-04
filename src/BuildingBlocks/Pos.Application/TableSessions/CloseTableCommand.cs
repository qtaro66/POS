using Pos.Domain.TableSessions;

namespace Pos.Application.TableSessions;

public sealed record CloseTableCommand(BranchCommandMetadata Metadata, long ExpectedVersion, string Reason);

public interface ICloseTableCommandTransaction
{
    Task<bool> MatchesCloseTableRequestAsync(CloseTableCommand command, CancellationToken token);
    Task AddCloseTableRequestAsync(CloseTableCommand command, CancellationToken token);
    Task<bool> HasCloseTableItemsAsync(string branchId, TableSessionId sessionId, CancellationToken token);
    Task<bool> HasCloseTableBalanceAsync(string branchId, TableSessionId sessionId, CancellationToken token);
}

public sealed partial class TableSessionCommandService
{
    public Task<BranchCommandReceipt> CloseTableAsync(CloseTableCommand command, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(command.Metadata);
        ArgumentOutOfRangeException.ThrowIfLessThan(command.ExpectedVersion, 1);
        if (string.IsNullOrWhiteSpace(command.Reason) || command.Reason != command.Reason.Trim() || command.Reason.Length > 500 || command.Reason.Any(char.IsControl))
        {
            throw new ArgumentException("A normalized close reason is required.", nameof(command));
        }
        return _store.ExecuteAtomicallyAsync(async (transaction, token) =>
        {
            var close = (ICloseTableCommandTransaction)transaction;
            var metadata = command.Metadata;
            var previous = await transaction.FindReceiptAsync(metadata.BranchId, metadata.RequestId, token);
            if (previous is not null)
            {
                if (await close.MatchesCloseTableRequestAsync(command, token)) { return previous; }
                throw new BranchCommandRequestIdConflictException();
            }
            await close.AddCloseTableRequestAsync(command, token);
            var now = _clock.UtcNow;
            var session = await transaction.FindSessionAsync(metadata.BranchId, metadata.TableSessionId, token);
            if (session is null) { return await PersistRejectionAsync(transaction, metadata, now, "TableSessionNotFound", token); }
            if (session.Version != command.ExpectedVersion) { return await PersistRejectionAsync(transaction, metadata, now, "TableVersionConflict", token, session); }
            if (session.Status != TableSessionStatus.Ordering) { return await PersistRejectionAsync(transaction, metadata, now, "InvalidTableSessionState", token, session); }
            if (await close.HasCloseTableItemsAsync(metadata.BranchId, session.Id, token))
            {
                return await PersistRejectionAsync(transaction, metadata, now, "TableHasRemainingItems", token, session);
            }
            if (await transaction.HasOpenCancellationRequestAsync(metadata.BranchId, session.Id, token))
            {
                return await PersistRejectionAsync(transaction, metadata, now, "OpenCancellationRequest", token, session);
            }
            if (await close.HasCloseTableBalanceAsync(metadata.BranchId, session.Id, token))
            {
                return await PersistRejectionAsync(transaction, metadata, now, "TableHasOutstandingBalance", token, session);
            }
            session.CloseTable(false, false, new(metadata.EmployeeId, metadata.DeviceId, now, command.Reason));
            await transaction.UpdateSessionAsync(metadata.BranchId, session, command.ExpectedVersion, token);
            var receipt = Accepted(metadata, session, now);
            await PersistAcceptedTransitionAsync(transaction, metadata, session, receipt, token);
            return receipt;
        }, cancellationToken);
    }
}
