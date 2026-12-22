using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed class ReadModelDatabaseFixtureTests : IDisposable
{
    private readonly string _directory = Path.Combine(Path.GetTempPath(), "pos-read-schema-test-" + Guid.NewGuid().ToString("N"));
    private string Database(string name) => Path.Combine(_directory, name + ".db");
    private static async Task<string> Sql(string path, string sql)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Pooling = false }.ToString());
        await connection.OpenAsync(); await using var command = connection.CreateCommand(); command.CommandText = sql;
        return Convert.ToString(await command.ExecuteScalarAsync())!;
    }

    [Fact]
    public async Task Cloned_read_schema_matches_real_cold_schema_empty_rows_and_durability_pragmas()
    {
        var cold = new SqliteTableSessionCommandStore(Database("cold"));
        var clone = new SqliteTableSessionCommandStore(Database("clone"));
        await cold.InitializeAsync(); await ReadModelDatabaseFixture.InitializeAsync(clone);
        const string schema = "SELECT group_concat(type||':'||name||':'||coalesce(sql,''),char(10)) FROM (SELECT type,name,sql FROM sqlite_schema ORDER BY type,name);";
        Assert.Equal(await Sql(cold.DatabasePath, schema), await Sql(clone.DatabasePath, schema));
        foreach (var pragma in new[] { "user_version", "journal_mode", "synchronous", "wal_autocheckpoint" })
            Assert.Equal(await Sql(cold.DatabasePath, "PRAGMA " + pragma), await Sql(clone.DatabasePath, "PRAGMA " + pragma));
        Assert.Equal("wal", await Sql(clone.DatabasePath, "PRAGMA journal_mode;")); Assert.Equal("2", await Sql(clone.DatabasePath, "PRAGMA synchronous;"));
        foreach (var table in new[] { "table_sessions", "cash_sales", "command_receipts", "cloud_sync_outbox", "master_data_packages" })
            Assert.Equal("0", await Sql(clone.DatabasePath, "SELECT COUNT(*) FROM " + table));
    }

    [Fact]
    public async Task Parallel_read_fixtures_keep_schema_data_and_disposal_private()
    {
        await Task.WhenAll(Enumerable.Range(0, 4).Select(async index =>
        {
            var path = Database("parallel-" + index); await ReadModelDatabaseFixture.InitializeAsync(new(path));
            await Sql(path, $"CREATE TABLE fixture_probe(value INTEGER); INSERT INTO fixture_probe VALUES({index});");
            Assert.Equal(index.ToString(System.Globalization.CultureInfo.InvariantCulture), await Sql(path, "SELECT value FROM fixture_probe"));
        }));
        File.Delete(Database("parallel-0"));
        for (var index = 1; index < 4; index++) Assert.Equal(index.ToString(System.Globalization.CultureInfo.InvariantCulture), await Sql(Database("parallel-" + index), "SELECT value FROM fixture_probe"));
        var later = Database("later"); await ReadModelDatabaseFixture.InitializeAsync(new(later));
        Assert.Equal("0", await Sql(later, "SELECT COUNT(*) FROM sqlite_schema WHERE name='fixture_probe'"));
    }

    [Fact]
    public async Task Existing_read_database_runs_real_reinitialization_and_never_replaces_future_schema()
    {
        var path = Database("existing"); var store = new SqliteTableSessionCommandStore(path); await ReadModelDatabaseFixture.InitializeAsync(store);
        await Sql(path, "CREATE TABLE fixture_probe(value INTEGER); INSERT INTO fixture_probe VALUES(123); PRAGMA user_version=999;");
        await Assert.ThrowsAsync<InvalidOperationException>(() => ReadModelDatabaseFixture.InitializeAsync(store));
        Assert.Equal("999", await Sql(path, "PRAGMA user_version")); Assert.Equal("123", await Sql(path, "SELECT value FROM fixture_probe"));
    }

    public void Dispose()
    {
        if (Directory.Exists(_directory)) Directory.Delete(_directory, recursive: true);
    }
}
