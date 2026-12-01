using Npgsql;
using Pos.Application.Synchronization;

namespace Pos.Central.Persistence;

public sealed record PostgresManualDrawerAuditRecord(string BranchId, string AuditId, string ContentJson, string ContentSha256)
{
    public static PostgresManualDrawerAuditRecord FromEnvelope(ManualDrawerAuditEnvelope audit) =>
        new(audit.BranchId, audit.AuditId, audit.ContentJson, audit.ContentSha256);
}
public interface IPostgresManualDrawerAuditSessionFactory
{
    ValueTask<IPostgresManualDrawerAuditSession> OpenTransactionAsync(CancellationToken token = default);
}
public interface IPostgresManualDrawerAuditSession : IAsyncDisposable
{
    Task<bool> TryInsertAsync(PostgresManualDrawerAuditRecord audit, CancellationToken token = default);
    Task<IReadOnlyList<PostgresManualDrawerAuditRecord>> ReadIdentityMatchesAsync(PostgresManualDrawerAuditRecord audit, CancellationToken token = default);
    Task CommitAsync(CancellationToken token = default);
}
public sealed class PostgresManualDrawerAuditIngestionStore(IPostgresManualDrawerAuditSessionFactory sessions) : IManualDrawerAuditIngestionStore
{
    public async Task<ManualDrawerAuditPersistenceResult> PersistAsync(ManualDrawerAuditEnvelope audit, CancellationToken token = default)
    {
        ArgumentNullException.ThrowIfNull(audit); token.ThrowIfCancellationRequested();
        try
        {
            var expected = PostgresManualDrawerAuditRecord.FromEnvelope(audit);
            await using var session = await sessions.OpenTransactionAsync(token)
                ?? throw new InvalidOperationException("Audit session is unavailable.");
            if (await session.TryInsertAsync(expected, token))
            {
                await session.CommitAsync(token); return ManualDrawerAuditPersistenceResult.Accepted;
            }
            var matches = await session.ReadIdentityMatchesAsync(expected, token);
            if (matches.Count == 0) { throw new InvalidOperationException("Audit identity was not found."); }
            if (matches.Count != 1 || matches[0] != expected) { return ManualDrawerAuditPersistenceResult.Conflict; }
            await session.CommitAsync(token); return ManualDrawerAuditPersistenceResult.AlreadyAccepted;
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
        catch (Exception error) when (error is NpgsqlException or TimeoutException or InvalidOperationException)
        { throw new ManualDrawerAuditStoreUnavailableException(error); }
    }
}
public static class PostgresManualDrawerAuditSessionContract
{
    public const string TryInsertSql = """
        INSERT INTO public.manual_drawer_audits (branch_id,audit_id,content_json,content_sha256)
        VALUES (@branch_id,@audit_id,@content_json,@content_sha256) ON CONFLICT DO NOTHING;
        """;
    public const string ReadIdentityMatchesSql = """
        SELECT branch_id,audit_id,content_json,content_sha256 FROM public.manual_drawer_audits
        WHERE branch_id=@branch_id AND audit_id=@audit_id;
        """;
}
