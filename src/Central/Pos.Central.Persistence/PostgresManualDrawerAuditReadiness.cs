using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;
using Pos.Application.Synchronization;

namespace Pos.Central.Persistence;

public interface IPostgresManualDrawerAuditReadinessProbe
{
    Task<bool> IsReadyAsync(CancellationToken token = default);
}
public sealed class NpgsqlPostgresManualDrawerAuditReadinessProbe(PostgresCentralConnectionFactory connections)
    : IPostgresManualDrawerAuditReadinessProbe
{
    public const string InspectSql = """
        SELECT (SELECT COALESCE(MAX(version),0) FROM public.central_schema_migrations)=@version
            AND EXISTS (SELECT 1 FROM public.central_schema_migrations WHERE version=4 AND name='0004_manual_drawer_audits')
            AND NOT EXISTS (
                SELECT 1 FROM (VALUES ('branch_id','text'),('audit_id','text'),('content_json','text'),
                    ('content_sha256','text'),('received_at','timestamptz')) AS required(column_name,udt_name)
                WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns actual
                    WHERE actual.table_schema='public' AND actual.table_name='manual_drawer_audits'
                        AND actual.column_name=required.column_name AND actual.udt_name=required.udt_name AND actual.is_nullable='NO'))
            AND EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=to_regclass('public.manual_drawer_audits')
                AND c.contype='p' AND c.convalidated AND NOT c.condeferrable
                AND ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum,position)
                    JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum ORDER BY k.position)=ARRAY['branch_id','audit_id'])
            AND EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace
                WHERE t.tgrelid=to_regclass('public.manual_drawer_audits') AND t.tgname='manual_drawer_audits_immutable'
                    AND NOT t.tgisinternal AND t.tgenabled='O' AND t.tgtype=27
                    AND n.nspname='public' AND p.proname='reject_manual_drawer_audit_mutation'
                    AND p.prosrc LIKE '%RAISE EXCEPTION%');
        """;
    public async Task<bool> IsReadyAsync(CancellationToken token = default)
    {
        token.ThrowIfCancellationRequested();
        try
        {
            await using var connection = await connections.OpenConnectionAsync(token);
            await using var command = connection.CreateCommand(); command.CommandText = InspectSql;
            command.Parameters.AddWithValue("version", PostgresCentralMigrationCatalog.CurrentVersion);
            return await command.ExecuteScalarAsync(token) is true;
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { throw; }
        catch (Exception error) when (error is NpgsqlException or TimeoutException or InvalidOperationException) { return false; }
    }
}
public static class PostgresManualDrawerAuditServiceCollectionExtensions
{
    public static IServiceCollection AddPostgresManualDrawerAudits(this IServiceCollection services, string connectionString)
    {
        ArgumentNullException.ThrowIfNull(services);
        if (string.IsNullOrWhiteSpace(connectionString)) { throw new ArgumentException("Central audit database configuration is required.", nameof(connectionString)); }
        services.TryAddSingleton(_ => new PostgresCentralConnectionFactory(connectionString));
        services.TryAddSingleton<IPostgresManualDrawerAuditSessionFactory, NpgsqlPostgresManualDrawerAuditSessionFactory>();
        services.TryAddSingleton<IManualDrawerAuditIngestionStore, PostgresManualDrawerAuditIngestionStore>();
        services.TryAddSingleton<IPostgresManualDrawerAuditReadinessProbe, NpgsqlPostgresManualDrawerAuditReadinessProbe>();
        return services;
    }
}
