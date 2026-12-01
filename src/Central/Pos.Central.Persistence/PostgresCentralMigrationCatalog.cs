using System.Reflection;

namespace Pos.Central.Persistence;

public sealed record PostgresCentralMigration(
    int Version,
    string Name,
    string Sql);

public static class PostgresCentralMigrationCatalog
{
    public const int CurrentVersion = 4;

    private const string Version1Name = "0001_branch_cloud_events";

    private static readonly Lazy<IReadOnlyList<PostgresCentralMigration>>
        Migrations = new(CreateMigrations);

    public static IReadOnlyList<PostgresCentralMigration> GetMigrations() =>
        Migrations.Value;

    private static IReadOnlyList<PostgresCentralMigration> CreateMigrations() =>
        Array.AsReadOnly(
        [
            new PostgresCentralMigration(
                1,
                Version1Name,
                ReadEmbeddedSql(
                    "Pos.Central.Persistence.Migrations." +
                    $"{Version1Name}.sql")),
            new PostgresCentralMigration(2, "0002_closing_reports",
                ReadEmbeddedSql("Pos.Central.Persistence.Migrations.0002_closing_reports.sql")),
            new PostgresCentralMigration(3, "0003_closing_report_contexts",
                ReadEmbeddedSql("Pos.Central.Persistence.Migrations.0003_closing_report_contexts.sql")),
            new PostgresCentralMigration(4, "0004_manual_drawer_audits",
                ReadEmbeddedSql("Pos.Central.Persistence.Migrations.0004_manual_drawer_audits.sql"))
        ]);

    private static string ReadEmbeddedSql(string resourceName)
    {
        using var stream = typeof(PostgresCentralMigrationCatalog)
            .Assembly
            .GetManifestResourceStream(resourceName)
            ?? throw new InvalidOperationException(
                $"Embedded PostgreSQL migration '{resourceName}' was not found.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
