using System.Globalization;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;

namespace Pos.Branch.Api.Tests;

public sealed partial class BranchOrderingHttpApiTests
{
    private static async Task<string[]> CancelledAuditSetup(Fixture f, int count = 4)
    {
        var first = await CancelBillSetup(f); var ids = new List<string>(); var store = new SqliteTableSessionCommandStore(f.Path);
        for (var i = 0; i < count; i++)
        {
            var session = i == 0 ? "SESSION-1" : "AUDIT-SEARCH-" + i;
            if (i > 0) Assert.Equal(200, (await f.Call("OpenBranchTable", Open("AUDIT-OPEN-" + i, session, "A01"))).Status);
            var requester = i % 3 == 2 ? "AUTHOR-B" : "AUTHOR-A"; var approver = i % 3 == 1 ? "APPROVER-Y" : "APPROVER-X";
            var reason = i == 3 ? null : i % 3 == 0 ? "ลูกค้าขอ %_ ยกเลิก" : i % 3 == 1 ? "Case Reason" : "ลูกค้าขอทั่วไป";
            var command = first with { CommandRequestId = Guid.NewGuid().ToString("D"), TableSessionId = session, Reason = reason };
            await store.CancelBillAsync("BRANCH-01", "AUDIT-DEVICE", requester, approver, command, DateTimeOffset.UtcNow, () => true); ids.Add(command.CommandRequestId);
        }
        return ids.ToArray();
    }

    public sealed partial class CancelledReadCases
    {
        [Theory]
        [InlineData("requesterEmployeeId=AUTHOR-A", 3)]
        [InlineData("requesterEmployeeId=AUTHOR-B", 1)]
        [InlineData("requesterEmployeeId=author-a", 0)]
        [InlineData("approverEmployeeId=APPROVER-X", 3)]
        [InlineData("approverEmployeeId=APPROVER-Y", 1)]
        [InlineData("reasonContains=%25_", 1)]
        [InlineData("reasonContains=Case", 1)]
        [InlineData("reasonContains=case", 0)]
        [InlineData("reasonContains=ลูกค้า", 2)]
        public async Task Cancelled_audit_search_matches_original_actor_and_literal_reason_without_directory_or_writes(string query, int count)
        {
            await using var f = await Fixture.CreateAsync(); await CancelledAuditSetup(f); await CancelBillPermission(f, 4, false); var before = await PrintHistoryFingerprint(f);
            var result = await f.Call("GetCancelledBillHistory", query: "?" + query, principal: HistoryViewer("device")); Assert.Equal(200, result.Status); Assert.Equal("no-store", result.CacheControl); Assert.Equal(count, result.Body.GetProperty("items").GetArrayLength()); Assert.Equal(before, await PrintHistoryFingerprint(f));
            Assert.DoesNotContain("pin", result.Body.GetRawText(), StringComparison.OrdinalIgnoreCase);
        }
        [Fact]
        public async Task Cancelled_audit_search_combines_date_table_session_command_creator_and_approver()
        {
            await using var f = await Fixture.CreateAsync(); var ids = await CancelledAuditSetup(f); var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Bangkok").DateTime).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var query = "?businessDate=" + day + "&tableId=A01&tableSessionId=SESSION-1&commandRequestId=" + ids[0] + "&requesterEmployeeId=AUTHOR-A&approverEmployeeId=APPROVER-X&reasonContains=%25_";
            var page = await f.Call("GetCancelledBillHistory", query: query, principal: HistoryViewer()); Assert.Equal(200, page.Status); Assert.Equal(ids[0], Assert.Single(page.Body.GetProperty("items").EnumerateArray()).GetProperty("command").GetProperty("commandRequestId").GetString());
            var empty = await f.Call("GetCancelledBillHistory", query: query.Replace("APPROVER-X", "APPROVER-Y", StringComparison.Ordinal), principal: HistoryViewer()); Assert.Equal(200, empty.Status); Assert.Empty(empty.Body.GetProperty("items").EnumerateArray());
        }
        [Fact]
        public async Task Cancelled_audit_search_scopes_high_water_and_all_new_cursor_filters()
        {
            await using var f = await Fixture.CreateAsync(); var ids = await CancelledAuditSetup(f, 6); const string query = "?requesterEmployeeId=AUTHOR-A&approverEmployeeId=APPROVER-X&limit=1";
            var first = await f.Call("GetCancelledBillHistory", query: query, principal: HistoryViewer()); Assert.Equal(200, first.Status); var cursor = first.Body.GetProperty("nextCursor").GetString()!; Assert.NotNull(cursor);
            foreach (var changed in new[] { query.Replace("AUTHOR-A", "AUTHOR-B", StringComparison.Ordinal), query.Replace("APPROVER-X", "APPROVER-Y", StringComparison.Ordinal), query + "&reasonContains=Case", "?limit=1" })
                Assert.Equal(400, (await f.Call("GetCancelledBillHistory", query: changed + "&cursor=" + cursor, principal: HistoryViewer())).Status);
            Assert.Equal(200, (await f.Call("OpenBranchTable", Open("AUDIT-APPEND-OPEN", "AUDIT-APPEND", "A01"))).Status);
            var appended = Guid.NewGuid().ToString("D");
            await new SqliteTableSessionCommandStore(f.Path).CancelBillAsync("BRANCH-01", "AUDIT-DEVICE", "AUTHOR-A", "APPROVER-X", new BranchCancelBillCommand(1, appended, "AUDIT-APPEND", 1, "Recorded append"), DateTimeOffset.UtcNow, () => true);
            var next = await f.Call("GetCancelledBillHistory", query: query + "&cursor=" + cursor, principal: HistoryViewer("device")); Assert.Equal(200, next.Status); Assert.Single(next.Body.GetProperty("items").EnumerateArray()); Assert.NotEqual(first.Body.GetProperty("items")[0].GetProperty("command").GetProperty("commandRequestId").GetString(), next.Body.GetProperty("items")[0].GetProperty("command").GetProperty("commandRequestId").GetString());
            Assert.DoesNotContain(next.Body.GetProperty("items").EnumerateArray(), item => item.GetProperty("command").GetProperty("commandRequestId").GetString() == appended);
            var refreshed = await f.Call("GetCancelledBillHistory", query: query.Replace("limit=1", "limit=50", StringComparison.Ordinal), principal: HistoryViewer());
            Assert.Equal(3, refreshed.Body.GetProperty("items").GetArrayLength());
        }
        [Theory]
        [InlineData("requesterEmployeeId=")]
        [InlineData("requesterEmployeeId=%20padded%20")]
        [InlineData("requesterEmployeeId=A&requesterEmployeeId=B")]
        [InlineData("approverEmployeeId=%0A")]
        [InlineData("reasonContains=")]
        [InlineData("reasonContains=%20padded%20")]
        [InlineData("reasonContains=a&reasonContains=b")]
        [InlineData("reasonContains=%0A")]
        [InlineData("reasonContains=%25&pin=PRIVATE")]
        public async Task Cancelled_audit_search_rejects_invalid_noncanonical_or_private_parameters(string query)
        {
            await using var f = await Fixture.CreateAsync(); var before = await PrintHistoryFingerprint(f); Assert.Equal(400, (await f.Call("GetCancelledBillHistory", query: "?" + query, principal: HistoryViewer())).Status); Assert.Equal(before, await PrintHistoryFingerprint(f));
            foreach (var tooLong in new[] { "requesterEmployeeId=" + new string('A', 129), "approverEmployeeId=" + new string('A', 129), "reasonContains=" + new string('A', 501) }) Assert.Equal(400, (await f.Call("GetCancelledBillHistory", query: "?" + tooLong, principal: HistoryViewer())).Status);
        }
        [Theory]
        [InlineData("actor")]
        [InlineData("reason")]
        [InlineData("lookahead")]
        public async Task Cancelled_audit_search_proves_selected_and_lookahead_original_facts_before_returning_matches(string fault)
        {
            await using var f = await Fixture.CreateAsync(); await CancelledAuditSetup(f); string query;
            if (fault == "actor") { await f.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET requester_employee_id='PRIVATE' WHERE rowid=(SELECT MAX(rowid) FROM cancel_bill_commands);"); query = "?requesterEmployeeId=PRIVATE"; }
            else if (fault == "reason") { await f.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET receipt_json=json_set(receipt_json,'$.Command.Reason','PRIVATE') WHERE rowid=(SELECT MAX(rowid) FROM cancel_bill_commands);"); query = "?reasonContains=PRIVATE"; }
            else { await f.Execute("DROP TRIGGER cancel_bill_no_update; UPDATE cancel_bill_commands SET evidence_sha256='PRIVATE' WHERE rowid=(SELECT MIN(rowid) FROM cancel_bill_commands);"); query = "?requesterEmployeeId=AUTHOR-A&limit=2"; }
            var before = await PrintHistoryFingerprint(f); var broken = await f.Call("GetCancelledBillHistory", query: query, principal: HistoryViewer()); Assert.Equal(503, broken.Status); Assert.DoesNotContain("PRIVATE", broken.Body.GetRawText()); Assert.Equal(before, await PrintHistoryFingerprint(f));
        }
        [Fact]
        public async Task Cancelled_audit_search_preserves_omitted_shape_legacy_date_hash_and_existing_authorization()
        {
            await using var f = await Fixture.CreateAsync(); await CancelledAuditSetup(f); var old = await f.Call("GetCancelledBillHistory", query: "?limit=1", principal: HistoryViewer()); Assert.Equal(200, old.Status);
            var criteria = old.Body.GetProperty("criteria"); Assert.Equal(4, criteria.EnumerateObject().Count());
            var cursor = old.Body.GetProperty("nextCursor").GetString()!; using var parsed = JsonDocument.Parse(Convert.FromBase64String(cursor.Replace('-', '+').Replace('_', '/') + new string('=', (4 - cursor.Length % 4) % 4)));
            Assert.Equal(Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { TableId = (string?)null, TableSessionId = (string?)null, CommandRequestId = (string?)null, Limit = 1 })))), parsed.RootElement.GetProperty("Key").GetString());
            Assert.Equal(200, (await f.Call("GetCancelledBillHistory", query: "?limit=1&cursor=" + cursor, principal: HistoryViewer())).Status);
            const string day = "2026-12-15";
            Assert.Equal(JsonSerializer.Serialize(new { TableId = (string?)null, TableSessionId = (string?)null, CommandRequestId = (string?)null, Limit = 1, BusinessDate = day }), JsonSerializer.Serialize(new BranchCancelledBillCriteria(Limit: 1, BusinessDate: day)));
            Assert.Equal(401, (await f.Call("GetCancelledBillHistory", query: "?requesterEmployeeId=AUTHOR-A", principal: new ClaimsPrincipal())).Status); Assert.Equal(403, (await f.Call("GetCancelledBillHistory", query: "?requesterEmployeeId=AUTHOR-A", principal: LifecyclePrincipal("Mobile"))).Status);
            var other = await f.Call("GetCancelledBillHistory", query: "?requesterEmployeeId=AUTHOR-A", principal: HistoryViewer("branch")); Assert.Equal(200, other.Status); Assert.Empty(other.Body.GetProperty("items").EnumerateArray());
        }

    }
}
