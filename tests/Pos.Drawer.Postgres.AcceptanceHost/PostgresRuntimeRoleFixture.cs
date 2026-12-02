using Npgsql;
using Pos.Central.Persistence;
using Xunit;

namespace Pos.Drawer.Postgres.AcceptanceHost;

// Creates a synthetic role only in the typed fixture's owned temporary cluster.
// This is not a production provisioning script or a credential configuration.
internal sealed class PostgresRuntimeRoleFixture : IAsyncDisposable
{
    private readonly DisposablePostgresCluster _cluster;
    internal PostgresCentralConnectionFactory Connections { get; }
    internal string ConnectionString { get; }

    private PostgresRuntimeRoleFixture(DisposablePostgresCluster cluster, string connectionString)
    {
        _cluster = cluster;
        ConnectionString = connectionString;
        Connections = new(connectionString);
    }

    internal static async Task<PostgresRuntimeRoleFixture> CreateAsync(DisposablePostgresCluster cluster)
    {
        var migration = await cluster.MigrateAsync();
        Assert.Equal(4, migration.FinalVersion);
        var builder = new NpgsqlConnectionStringBuilder(cluster.ConnectionString);
        Assert.Equal("127.0.0.1", builder.Host);
        Assert.Equal("drawer_acceptance", builder.Database);
        Assert.Equal("pos_acceptance", builder.Username);
        await using (var connection = new NpgsqlConnection(cluster.ConnectionString))
        {
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = """
                CREATE ROLE drawer_audit_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
                REVOKE ALL ON DATABASE drawer_acceptance FROM PUBLIC;
                GRANT CONNECT ON DATABASE drawer_acceptance TO drawer_audit_runtime;
                REVOKE CREATE ON SCHEMA public FROM PUBLIC;
                GRANT USAGE ON SCHEMA public TO drawer_audit_runtime;
                GRANT SELECT ON TABLE public.central_schema_migrations TO drawer_audit_runtime;
                GRANT SELECT,INSERT ON TABLE public.manual_drawer_audits TO drawer_audit_runtime;
                """;
            await command.ExecuteNonQueryAsync();
        }
        builder.Username = "drawer_audit_runtime";
        var fixture = new PostgresRuntimeRoleFixture(cluster, builder.ConnectionString);
        try
        {
            await using var runtime = await fixture.Connections.OpenConnectionAsync();
            await using var command = runtime.CreateCommand();
            command.CommandText = """
                SELECT current_user='drawer_audit_runtime' AND rolcanlogin
                    AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
                    AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit
                    AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid)
                    AND NOT pg_has_role(current_user,'pos_acceptance','MEMBER')
                    AND NOT pg_has_role(current_user,'pg_database_owner','MEMBER')
                FROM pg_roles WHERE rolname=current_user;
                """;
            Assert.True(await command.ExecuteScalarAsync() is true);
            return fixture;
        }
        catch { await fixture.DisposeAsync(); throw; }
    }

    internal Task RevokeInsertAsync() => AdminAsync("REVOKE INSERT ON TABLE public.manual_drawer_audits FROM drawer_audit_runtime;");
    internal Task RestoreInsertAsync() => AdminAsync("GRANT INSERT ON TABLE public.manual_drawer_audits TO drawer_audit_runtime;");
    internal Task RevokeSelectAsync() => AdminAsync("REVOKE SELECT ON TABLE public.manual_drawer_audits FROM drawer_audit_runtime;");
    internal Task RestoreSelectAsync() => AdminAsync("GRANT SELECT ON TABLE public.manual_drawer_audits TO drawer_audit_runtime;");
    internal Task UseColumnPrivilegesAsync() => AdminAsync("""
        REVOKE SELECT,INSERT ON TABLE public.manual_drawer_audits FROM drawer_audit_runtime;
        GRANT SELECT(branch_id,audit_id,content_json,content_sha256),INSERT(branch_id,audit_id,content_json,content_sha256)
            ON TABLE public.manual_drawer_audits TO drawer_audit_runtime;
        """);
    internal Task RevokeHashColumnInsertAsync() => AdminAsync("REVOKE INSERT(content_sha256) ON TABLE public.manual_drawer_audits FROM drawer_audit_runtime;");
    internal Task RestoreHashColumnInsertAsync() => AdminAsync("GRANT INSERT(content_sha256) ON TABLE public.manual_drawer_audits TO drawer_audit_runtime;");

    private async Task AdminAsync(string sql)
    {
        await using var connection = new NpgsqlConnection(_cluster.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand(); command.CommandText = sql;
        await command.ExecuteNonQueryAsync();
    }

    public ValueTask DisposeAsync() => Connections.DisposeAsync();
}
