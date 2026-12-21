using System.Text;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    [Fact]
    public async Task Parallel_fixture_bootstraps_keep_same_ids_prices_permissions_and_disposal_private()
    {
        await Task.WhenAll(Enumerable.Range(0, 4).Select(async index =>
        {
            await using var fixture = await Fixture.CreateAsync();
            await fixture.Execute($"UPDATE master_data_sellable_items SET resolved_price='{200 + index}' WHERE sellable_item_id='ITEM-1';");
            using var snapshot = new MemoryStream(Encoding.UTF8.GetBytes($$"""{"schemaVersion":1,"branchId":"BRANCH-01","revision":2,"employees":[{"employeeId":"EMP-2","active":true,"setSoldOut":false,"openStore":{{(index % 2 == 0 ? "true" : "false")}}}]}"""));
            Assert.True(await fixture.Permissions.ApplyAsync(snapshot, default));
            Assert.Equal(200, (await fixture.Call("OpenBranchTable", Open("PARALLEL-OPEN", "SESSION-1", "A01"))).Status);
            var menu = await fixture.Call("GetBranchSessionMenu", routeValue: "SESSION-1");
            Assert.Equal(200 + index, menu.Body.GetProperty("items")[0].GetProperty("unitPrice").GetDecimal());
            Assert.Equal(index % 2 == 0, fixture.Permissions.CanOpenStore("BRANCH-01", "EMP-2"));
            Assert.Equal("1", await fixture.Scalar("SELECT COUNT(*) FROM table_sessions;"));
        }));
    }
    [Fact]
    public async Task Synthetic_seed_transaction_commits_all_rows_or_rolls_back_without_changing_durability()
    {
        await using var fixture = await Fixture.CreateAsync();
        await fixture.Execute("CREATE TABLE seed_atomic_probe(value INTEGER CHECK(value>=0));");
        await Assert.ThrowsAsync<Microsoft.Data.Sqlite.SqliteException>(() => fixture.ExecuteSeedAsync("INSERT INTO seed_atomic_probe VALUES(1); INSERT INTO seed_atomic_probe VALUES(-1);"));
        Assert.Equal("0", await fixture.Scalar("SELECT COUNT(*) FROM seed_atomic_probe;"));
        await fixture.ExecuteSeedAsync("INSERT INTO seed_atomic_probe VALUES(1); INSERT INTO seed_atomic_probe VALUES(2);");
        Assert.Equal("3", await fixture.Scalar("SELECT SUM(value) FROM seed_atomic_probe;"));
        Assert.Equal("wal", await fixture.Scalar("PRAGMA journal_mode;")); Assert.Equal("2", await fixture.Scalar("PRAGMA synchronous;"));
    }
    [Fact]
    public async Task Restored_fixture_permission_baseline_keeps_revision_checks_and_private_updates()
    {
        await using var first = await Fixture.CreateAsync(); await using var second = await Fixture.CreateAsync();
        Assert.True(first.Permissions.CanOpenStore("BRANCH-01", "EMP-2"));
        Assert.False(first.Permissions.CanOpenStore("OTHER", "EMP-2"));
        using var stale = new MemoryStream(Encoding.UTF8.GetBytes("""{"schemaVersion":1,"branchId":"BRANCH-01","revision":1,"employees":[]}"""));
        Assert.False(await first.Permissions.ApplyAsync(stale, default));
        using var updated = new MemoryStream(Encoding.UTF8.GetBytes("""{"schemaVersion":1,"branchId":"BRANCH-01","revision":2,"employees":[]}"""));
        Assert.True(await first.Permissions.ApplyAsync(updated, default));
        Assert.False(first.Permissions.CanOpenStore("BRANCH-01", "EMP-2"));
        Assert.True(second.Permissions.CanOpenStore("BRANCH-01", "EMP-2"));
    }
}
