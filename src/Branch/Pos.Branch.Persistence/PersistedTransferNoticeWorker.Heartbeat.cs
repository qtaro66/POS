namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class PersistedTransferNoticeWorker
{
    private sealed class NoticeHeartbeat : IAsyncDisposable
    {
        private readonly SqliteTransferNoticeLeaseStore _store;
        private readonly TimeSpan _duration;
        private readonly TimeProvider _time;
        private readonly SemaphoreSlim _gate = new(1, 1);
        private readonly CancellationTokenSource _operation, _heartbeat;
        private readonly Task _loop;
        private TransferNoticeLease _lease;
        private Exception? _failure;

        public NoticeHeartbeat(SqliteTransferNoticeLeaseStore store, TransferNoticeLease lease, TimeSpan duration,
            TimeProvider time, Func<TimeSpan, CancellationToken, Task> delay, CancellationToken token)
        {
            _store = store; _lease = lease; _duration = duration; _time = time;
            _operation = CancellationTokenSource.CreateLinkedTokenSource(token);
            _heartbeat = CancellationTokenSource.CreateLinkedTokenSource(_operation.Token);
            _loop = RunAsync(delay);
        }
        public CancellationToken Token => _operation.Token;
        public async Task<T> UseAsync<T>(Func<TransferNoticeLease, Task<T>> action)
        {
            await _gate.WaitAsync(Token);
            try { Token.ThrowIfCancellationRequested(); return await action(_lease); }
            finally { _gate.Release(); }
        }
        public async Task<TransferNoticeLease> StopAsync()
        {
            await _heartbeat.CancelAsync(); await _loop;
            if (_failure is not null) throw new InvalidOperationException("Notice lease heartbeat lost ownership.", _failure);
            return _lease;
        }
        private async Task RunAsync(Func<TimeSpan, CancellationToken, Task> delay)
        {
            try
            {
                while (true)
                {
                    await delay(TimeSpan.FromTicks(Math.Max(1, _duration.Ticks / 3)), _heartbeat.Token);
                    await _gate.WaitAsync(_heartbeat.Token);
                    try
                    {
                        _lease = await _store.RenewAsync(_lease, _time.GetUtcNow(), _duration, _heartbeat.Token)
                            ?? throw new InvalidOperationException("Notice lease renewal was rejected.");
                    }
                    finally { _gate.Release(); }
                }
            }
            catch (OperationCanceledException) when (_heartbeat.IsCancellationRequested) { }
            catch (Exception error) when (error is not OutOfMemoryException)
            { _failure = error; await _operation.CancelAsync(); }
        }
        public async ValueTask DisposeAsync()
        {
            await _heartbeat.CancelAsync(); await _loop;
            _heartbeat.Dispose(); _operation.Dispose(); _gate.Dispose();
        }
    }
}
