using Pos.Domain.TableSessions;

namespace Pos.Application.TableSessions;

public sealed record CancelPaymentRequestCommand(BranchCommandMetadata Metadata, long ExpectedVersion);

public sealed class CancelPaymentRequestIdConflictException() : InvalidOperationException("Request identifier is already bound to another command.");

public interface ICancelPaymentRequestTransaction
{
    Task<bool> MatchesCancelPaymentRequestAsync(CancelPaymentRequestCommand command, CancellationToken token);
    Task AddCancelPaymentRequestAsync(CancelPaymentRequestCommand command, CancellationToken token);
    Task<bool> HasReceivedPaymentAsync(string branchId, TableSessionId sessionId, CancellationToken token);
    Task<bool> HasCashSaleRequestAsync(string branchId, string requestId, CancellationToken token);
}

public sealed partial class TableSessionCommandService
{
    public Task<BranchCommandReceipt> CancelPaymentRequestAsync(CancelPaymentRequestCommand command,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(command.Metadata);
        ArgumentOutOfRangeException.ThrowIfLessThan(command.ExpectedVersion, 1);
        return _store.ExecuteAtomicallyAsync(async (transaction, token) =>
        {
            var payment = (ICancelPaymentRequestTransaction)transaction;
            var metadata = command.Metadata;
            var now = _clock.UtcNow;
            var previous = await transaction.FindReceiptAsync(metadata.BranchId, metadata.RequestId, token);
            if (previous is not null)
            {
                if (await payment.MatchesCancelPaymentRequestAsync(command, token)) { return previous; }
                // A conflicting identifier never overwrites or reveals the original receipt.
                throw new CancelPaymentRequestIdConflictException();
            }

            if (await payment.HasCashSaleRequestAsync(metadata.BranchId, metadata.RequestId, token))
            {
                throw new CancelPaymentRequestIdConflictException();
            }
            await payment.AddCancelPaymentRequestAsync(command, token);
            var session = await transaction.FindSessionAsync(metadata.BranchId, metadata.TableSessionId, token);
            if (session is null)
            {
                return await PersistRejectionAsync(transaction, metadata, now, "TableSessionNotFound", token);
            }
            if (session.Version != command.ExpectedVersion)
            {
                return await PersistRejectionAsync(transaction, metadata, now, "TableVersionConflict", token, session);
            }
            if (session.Status != TableSessionStatus.PaymentPending)
            {
                return await PersistRejectionAsync(transaction, metadata, now, "InvalidTableSessionState", token, session);
            }
            if (await payment.HasReceivedPaymentAsync(metadata.BranchId, session.Id, token))
            {
                return await PersistRejectionAsync(transaction, metadata, now, "PaymentAlreadyReceived", token, session);
            }

            session.CancelPaymentRequest(TransitionContext(metadata, now));
            await transaction.UpdateSessionAsync(metadata.BranchId, session, command.ExpectedVersion, token);
            var receipt = Accepted(metadata, session, now);
            await PersistAcceptedTransitionAsync(transaction, metadata, session, receipt, token);
            return receipt;
        }, cancellationToken);
    }
}
