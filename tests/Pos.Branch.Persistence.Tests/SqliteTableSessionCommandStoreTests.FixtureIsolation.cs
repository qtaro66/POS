namespace Pos.Branch.Infrastructure.Sqlite.Tests;

public sealed partial class SqliteTableSessionCommandStoreTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Fixture_backup_matches_real_cold_schema_seed_and_durability_pragmas(bool seeded)
    {
        await using var cold = new TemporaryDatabase(); await using var clone = new TemporaryDatabase();
        await cold.CreateStoreAsync(seedActiveMasterData: seeded, initializeFromScratch: true);
        await clone.CreateStoreAsync(seedActiveMasterData: seeded);
        const string schema = "SELECT group_concat(type||':'||name||':'||coalesce(sql,''),char(10)) FROM (SELECT type,name,sql FROM sqlite_schema ORDER BY type,name);";
        Assert.Equal(await cold.ScalarAsync<string>(schema), await clone.ScalarAsync<string>(schema));
        foreach (var pragma in new[] { "user_version", "journal_mode", "synchronous", "wal_autocheckpoint" })
            Assert.Equal(await cold.ScalarAsync<string>("PRAGMA " + pragma), await clone.ScalarAsync<string>("PRAGMA " + pragma));
        Assert.Equal(await cold.CountAsync("master_data_packages"), await clone.CountAsync("master_data_packages"));
        Assert.Equal(await cold.CountAsync("master_data_billing_policy"), await clone.CountAsync("master_data_billing_policy"));
        const string packages = "SELECT json_group_array(json_array(branch_id,master_data_version,package_schema_version,checksum_sha256,published_at,activated_at,lifecycle_status)) FROM (SELECT * FROM master_data_packages ORDER BY branch_id,master_data_version);";
        const string policies = "SELECT json_group_array(json_array(branch_id,master_data_version,calculation_policy_version,vat_rate,service_charge_rate,currency_scale,midpoint_rounding)) FROM (SELECT * FROM master_data_billing_policy ORDER BY branch_id,master_data_version);";
        Assert.Equal(await cold.ScalarAsync<string>(packages), await clone.ScalarAsync<string>(packages));
        Assert.Equal(await cold.ScalarAsync<string>(policies), await clone.ScalarAsync<string>(policies));
        Assert.Equal(0L, await clone.CountAsync("table_sessions"));
    }

    [Fact]
    public async Task Fixture_backups_never_share_mutable_schema_data_or_disposed_connections()
    {
        await using var second = new TemporaryDatabase(); await second.CreateStoreAsync();
        await using (var first = new TemporaryDatabase())
        {
            await first.CreateStoreAsync(); Assert.NotEqual(first.Path, second.Path);
            await first.ExecuteAsync("CREATE TABLE fixture_private_probe(value TEXT); INSERT INTO fixture_private_probe VALUES('private');");
            Assert.Equal(0L, await second.ScalarAsync<long>("SELECT COUNT(*) FROM sqlite_schema WHERE name='fixture_private_probe';"));
        }
        await using var later = new TemporaryDatabase(); await later.CreateStoreAsync();
        Assert.Equal(0L, await later.ScalarAsync<long>("SELECT COUNT(*) FROM sqlite_schema WHERE name='fixture_private_probe';"));
        Assert.Equal(0L, await second.CountAsync("table_sessions"));
    }
}
