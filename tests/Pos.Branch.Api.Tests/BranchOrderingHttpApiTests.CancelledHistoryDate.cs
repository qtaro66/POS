using System.Globalization;
using System.Text.Json;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<string[]> CancelledDateSetup(Fixture f, string[] times)
    {
        var first = await CancelBillSetup(f); var ids = new List<string>(); var store = new SqliteTableSessionCommandStore(f.Path);
        for (var i = 0; i < times.Length; i++)
        {
            var session = i == 0 ? "SESSION-1" : "DATE-SESSION-" + i;
            if (i > 0) Assert.Equal(200, (await f.Call("OpenBranchTable", Open("DATE-OPEN-" + i, session, "A01"))).Status);
            var command = first with { CommandRequestId = Guid.NewGuid().ToString("D"), TableSessionId = session };
            await store.CancelBillAsync("BRANCH-01", "DATE-DEVICE", "DATE-AUTHOR", "DATE-APPROVER", command, DateTimeOffset.Parse(times[i], CultureInfo.InvariantCulture), () => true); ids.Add(command.CommandRequestId);
        }
        return ids.ToArray();
    }
    private static readonly string[] DateBoundaryTimes = ["2026-11-12T16:59:59.9999999Z", "2026-11-12T17:00:00Z", "2026-11-13T16:59:59.9999999Z", "2026-11-13T17:00:00Z"];


    public sealed partial class CancelledReadCases
    {
        [Fact]
        public async Task Cancelled_history_date_uses_exact_Bangkok_day_boundaries_and_preserves_legacy_shape_without_writes()
        {
            await using var f = await Fixture.CreateAsync(); var ids = await CancelledDateSetup(f, DateBoundaryTimes); var before = await PrintHistoryFingerprint(f);
            var result = await f.Call("GetCancelledBillHistory", query: "?businessDate=2026-11-13", principal: HistoryViewer("device")); Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl);
            Assert.Equal("2026-11-13", result.Body.GetProperty("criteria").GetProperty("businessDate").GetString()); var values = result.Body.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("command").GetProperty("commandRequestId").GetString()).ToArray(); Assert.Equal(new[] { ids[2], ids[1] }, values);
            var legacy = await f.Call("GetCancelledBillHistory", principal: HistoryViewer()); Assert.Equal(200, legacy.Status); Assert.Equal(4, legacy.Body.GetProperty("items").GetArrayLength()); Assert.False(legacy.Body.GetProperty("criteria").TryGetProperty("businessDate", out _));
            Assert.Equal(before, await PrintHistoryFingerprint(f));
            await f.Execute("UPDATE table_sessions SET table_id='CURRENT';"); var again = await f.Call("GetCancelledBillHistory", query: "?businessDate=2026-11-13&tableId=A01", principal: HistoryViewer()); Assert.Equal(200, again.Status); Assert.Equal(result.Body.GetProperty("items").GetRawText(), again.Body.GetProperty("items").GetRawText());
            var stable = await PrintHistoryFingerprint(f); await f.Call("GetCancelledBillHistory", query: "?businessDate=2026-11-13", principal: HistoryViewer()); Assert.Equal(stable, await PrintHistoryFingerprint(f));
        }
        [Fact]
        public async Task Cancelled_history_date_pins_resolved_today_across_midnight_and_high_water_appends()
        {
            await using var f = await Fixture.CreateAsync(); var ids = await CancelledDateSetup(f, DateBoundaryTimes); var store = new SqliteTableSessionCommandStore(f.Path); var firstClock = DateTimeOffset.Parse("2026-11-12T18:00:00Z", CultureInfo.InvariantCulture);
            var first = await store.ReadCancelledBillsAsync("BRANCH-01", new(Limit: 1, BusinessDate: "Today"), null, firstClock); Assert.Equal("2026-11-13", first.Criteria.BusinessDate); Assert.Equal(ids[2], Assert.Single(first.Items).Command.CommandRequestId); Assert.NotNull(first.NextCursor);
            Assert.Equal(200, (await f.Call("OpenBranchTable", Open("DATE-LATER", "DATE-LATER-SESSION", "A01"))).Status); var later = new BranchCancelBillCommand(1, Guid.NewGuid().ToString("D"), "DATE-LATER-SESSION", 1, null); await store.CancelBillAsync("BRANCH-01", "DATE-DEVICE", "DATE-AUTHOR", "DATE-APPROVER", later, firstClock.AddHours(1), () => true);
            var next = await store.ReadCancelledBillsAsync("BRANCH-01", first.Criteria, first.NextCursor, firstClock.AddDays(1)); Assert.Equal(ids[1], Assert.Single(next.Items).Command.CommandRequestId); Assert.Null(next.NextCursor);
            await Assert.ThrowsAsync<ArgumentException>(() => store.ReadCancelledBillsAsync("BRANCH-01", new(Limit: 1, BusinessDate: "Today"), first.NextCursor, firstClock.AddDays(1)));
            await Assert.ThrowsAsync<ArgumentException>(() => store.ReadCancelledBillsAsync("BRANCH-01", first.Criteria with { BusinessDate = "2026-11-14" }, first.NextCursor, firstClock));
            var refresh = await store.ReadCancelledBillsAsync("BRANCH-01", new(BusinessDate: "2026-11-13"), null, firstClock); Assert.Equal(3, refresh.Items.Count); Assert.Contains(refresh.Items, r => r.Command.CommandRequestId == later.CommandRequestId);
        }
        [Theory]
        [InlineData("businessDate=")]
        [InlineData("businessDate=today")]
        [InlineData("businessDate=2026-02-30")]
        [InlineData("businessDate=2026-1-01")]
        [InlineData("businessDate=2026-11-13&businessDate=2026-11-14")]
        [InlineData("businessDate=Today&cursor=bad")]
        [InlineData("businessDate=2026-11-13&pin=PRIVATE")]
        public async Task Cancelled_history_date_rejects_invalid_or_private_query_without_writes(string query)
        {
            await using var f = await Fixture.CreateAsync(); await CancelledDateSetup(f, [DateBoundaryTimes[1]]); var before = await PrintHistoryFingerprint(f);
            var result = await f.Call("GetCancelledBillHistory", query: "?" + query, principal: HistoryViewer()); Assert.Equal(400, result.Status); Assert.Equal("no-store", result.CacheControl); Assert.Equal(before, await PrintHistoryFingerprint(f));
        }
        [Fact]
        public async Task Cancelled_history_date_scope_combines_all_filters_and_preserves_legacy_continuations()
        {
            await using var f = await Fixture.CreateAsync(); var ids = await CancelledDateSetup(f, DateBoundaryTimes);
            var exact = await f.Call("GetCancelledBillHistory", query: "?businessDate=2026-11-13&tableId=A01&tableSessionId=DATE-SESSION-1&commandRequestId=" + ids[1], principal: HistoryViewer()); Assert.Equal(200, exact.Status); Assert.Single(exact.Body.GetProperty("items").EnumerateArray());
            var empty = await f.Call("GetCancelledBillHistory", query: "?businessDate=2026-11-14&commandRequestId=" + ids[1], principal: HistoryViewer()); Assert.Equal(200, empty.Status); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
            var old = await f.Call("GetCancelledBillHistory", query: "?limit=1", principal: HistoryViewer()); var cursor = old.Body.GetProperty("nextCursor").GetString()!;
            using var legacyCursor = JsonDocument.Parse(Convert.FromBase64String(cursor.Replace('-', '+').Replace('_', '/') + new string('=', (4 - cursor.Length % 4) % 4)));
            var oldCriteria = JsonSerializer.Serialize(new { TableId = (string?)null, TableSessionId = (string?)null, CommandRequestId = (string?)null, Limit = 1 });
            Assert.Equal(Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(oldCriteria))), legacyCursor.RootElement.GetProperty("Key").GetString());
            var incompatible = await f.Call("GetCancelledBillHistory", query: "?limit=1&businessDate=2026-11-13&cursor=" + cursor, principal: HistoryViewer()); Assert.Equal(400, incompatible.Status);
            Assert.Equal(200, (await f.Call("GetCancelledBillHistory", query: "?limit=1&cursor=" + cursor, principal: HistoryViewer())).Status);
            Assert.Equal(404, (await f.Call("GetCancelledBillHistoryDetail", routeValue: ids[1], principal: HistoryViewer("branch"))).Status);
            var foreign = await f.Call("GetCancelledBillHistory", query: "?businessDate=2026-11-13", principal: HistoryViewer("branch")); Assert.Equal(200, foreign.Status); Assert.Empty(foreign.Body.GetProperty("items").EnumerateArray());
        }
        [Theory]
        [InlineData("0001-01-01")]
        [InlineData("9999-12-31")]
        [InlineData("2024-02-29")]
        public async Task Cancelled_history_date_accepts_representable_calendar_extremes_and_leap_days(string day)
        {
            await using var f = await Fixture.CreateAsync(); var result = await f.Call("GetCancelledBillHistory", query: "?businessDate=" + day, principal: HistoryViewer()); Assert.Equal(200, result.Status); Assert.Empty(result.Body.GetProperty("items").EnumerateArray());
        }
        [Fact]
        public async Task Cancelled_history_date_today_resolves_from_Branch_observation_and_rejects_corrupt_selected_proof()
        {
            var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Bangkok").DateTime); var local = new DateTimeOffset(day.ToDateTime(new TimeOnly(12, 0)), TimeSpan.FromHours(7)).ToUniversalTime();
            await using var f = await Fixture.CreateAsync(); var ids = await CancelledDateSetup(f, [local.AddDays(-1).ToString("O"), local.ToString("O")]);
            var page = await f.Call("GetCancelledBillHistory", query: "?businessDate=Today", principal: HistoryViewer()); Assert.Equal(200, page.Status); Assert.Equal(day.ToString("yyyy-MM-dd"), page.Body.GetProperty("criteria").GetProperty("businessDate").GetString()); Assert.Equal(ids[1], Assert.Single(page.Body.GetProperty("items").EnumerateArray()).GetProperty("command").GetProperty("commandRequestId").GetString());
            await f.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='PRIVATE' WHERE rowid=(SELECT MAX(rowid) FROM cancel_bill_commands);");
            var before = await PrintHistoryFingerprint(f); var broken = await f.Call("GetCancelledBillHistory", query: "?businessDate=Today", principal: HistoryViewer()); Assert.Equal(503, broken.Status); Assert.DoesNotContain("PRIVATE", broken.Body.GetRawText()); Assert.Equal(before, await PrintHistoryFingerprint(f));
        }

    }
}
