using System.Data;
using Npgsql;
using NpgsqlTypes;

namespace Pos.Central.Persistence;

public sealed class NpgsqlPostgresManualDrawerAuditSessionFactory(PostgresCentralConnectionFactory connections)
    : IPostgresManualDrawerAuditSessionFactory
{
    public async ValueTask<IPostgresManualDrawerAuditSession> OpenTransactionAsync(CancellationToken token = default)
    {
        var connection = await connections.OpenConnectionAsync(token);
        try { return new Session(connection, await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, token)); }
        catch { await connection.DisposeAsync(); throw; }
    }
    private sealed class Session(NpgsqlConnection connection, NpgsqlTransaction transaction) : IPostgresManualDrawerAuditSession
    {
        private bool _committed;
        private bool _disposed;
        public async Task<bool> TryInsertAsync(PostgresManualDrawerAuditRecord audit, CancellationToken token = default)
        {
            EnsureActive();
            await using var command = Command(PostgresManualDrawerAuditSessionContract.TryInsertSql, audit);
            command.Parameters.AddWithValue("content_json", NpgsqlDbType.Text, audit.ContentJson);
            command.Parameters.AddWithValue("content_sha256", NpgsqlDbType.Text, audit.ContentSha256);
            return await command.ExecuteNonQueryAsync(token) switch
            { 0 => false, 1 => true, _ => throw new InvalidOperationException("Unexpected audit insert count.") };
        }
        public async Task<IReadOnlyList<PostgresManualDrawerAuditRecord>> ReadIdentityMatchesAsync(PostgresManualDrawerAuditRecord audit, CancellationToken token = default)
        {
            EnsureActive();
            await using var command = Command(PostgresManualDrawerAuditSessionContract.ReadIdentityMatchesSql, audit);
            await using var reader = await command.ExecuteReaderAsync(token);
            var rows = new List<PostgresManualDrawerAuditRecord>();
            while (await reader.ReadAsync(token)) { rows.Add(new(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3))); }
            return rows.AsReadOnly();
        }
        public async Task CommitAsync(CancellationToken token = default)
        { EnsureActive(); await transaction.CommitAsync(token); _committed = true; }
        public async ValueTask DisposeAsync()
        {
            if (_disposed) { return; }
            _disposed = true;
            try { if (!_committed) { await transaction.RollbackAsync(); } }
            finally { try { await transaction.DisposeAsync(); } finally { await connection.DisposeAsync(); } }
        }
        private NpgsqlCommand Command(string sql, PostgresManualDrawerAuditRecord audit)
        {
            var command = connection.CreateCommand(); command.Transaction = transaction; command.CommandText = sql;
            command.Parameters.AddWithValue("branch_id", NpgsqlDbType.Text, audit.BranchId);
            command.Parameters.AddWithValue("audit_id", NpgsqlDbType.Text, audit.AuditId); return command;
        }
        private void EnsureActive()
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            if (_committed) { throw new InvalidOperationException("Audit transaction is already committed."); }
        }
    }
}
