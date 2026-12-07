# Branch bill cancellation v1

POST `/api/v1/ordering/tables/cancel-bill` accepts exactly `{command,pin}`. Command
has exactly schemaVersion1, commandRequestId (canonical lowercase UUID-D),
tableSessionId (trimmed identifier, at most128 characters), expectedVersion (positive
integer below Int64.MaxValue), and reason (null or trimmed optional text, at most500
characters without controls). Duplicate/unknown fields and query parameters fail400.
Existing authenticated HTTPS/no-store/bounded-body middleware applies. PcPos role,
fresh Active PIN and latest CancelBill permission are mandatory; Mobile is denied.

Receipt fields are schemaVersion1, branchId, deviceId, requesterEmployeeId,
initiatorEmployeeId, approverEmployeeId, command, tableId, previousStatus (Ordering),
status (Cancelled), historicalLineCount, previousAmountDue (0), tableVersion
(expectedVersion+1), and committedAt (UTC). No PIN is stored in evidence or returned.
Cancellation releases the table while retaining the historical session and lines.

GET `/api/v1/ordering/tables/cancel-bill/{commandRequestId}` returns the exact immutable
receipt to the original authenticated PC owner/device. It needs no approval PIN and
performs no writes. Missing/foreign IDs return404 CancelBillNotFound before parsing
private evidence. Invalid identity401, non-PC403, malformed request400
InvalidCancelBillRequest, corrupt/unavailable storage503 CancelBillUnavailable.

POST errors:401 invalid PIN/identity,403 missing/latest-revoked permission or role,
409 TableSessionNotFound, TableVersionConflict, InvalidTableSessionState,
BillRequiresItemCancellation, OpenCancellationRequest, BillHasEffectivePayment, or
RequestIdConflict;503 CancelBillUnavailable. Error bodies use existing schema1
BranchOrderingError. Eligibility rejection commits no cancellation facts. Same exact
command may be retried only with fresh authorization; success replay preserves its
original receipt and never affects a replacement session.

Ordering, no remaining effective items, closed D06 requests and no effective payment
are required atomically. PaymentPending first uses CancelPaymentRequest; partial
payments require their reversal workflow. There is no automatic D06 or payment action.
Client explicit recovery, schema50 and D21.3 merge approval are documented in0278.
