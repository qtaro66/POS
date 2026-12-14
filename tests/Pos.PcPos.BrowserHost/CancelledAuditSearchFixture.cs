using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Domain.TableSessions;

// Only the isolated Branch host writes these synthetic original receipts; no device dispatch.
internal static class CancelledAuditSearchFixture
{
    public static async Task SeedAsync(string database, string branch, string mode)
    {
        var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Bangkok").DateTime);
        var noon = new DateTimeOffset(day.ToDateTime(new TimeOnly(12, 0)), TimeSpan.FromHours(7)).ToUniversalTime();
        var clock = new Clock(); var store = new SqliteTableSessionCommandStore(database); var commands = new TableSessionCommandService(store, clock);
        var count = mode is "Paging" or "LatePage" ? 21 : 2;
        for (var i = 0; i < count + 2; i++)
        {
            var session = "AUDIT-HISTORY-" + i; var at = noon.AddDays(i == count + 1 ? -1 : 0).AddSeconds(i);
            var employee = i == count ? "AUTHOR-B" : "AUTHOR-A"; var approver = i == 1 ? "APPROVER-Y" : "APPROVER-X";
            var reason = i == 1 ? "Case Reason" : i == count ? "เก่า ทั่วไป" : "เก่า %_ ยกเลิก";
            clock.Set(at.AddSeconds(-1));
            var opened = await commands.OpenTableAsync(new(new("AUDIT-OPEN-" + i, branch, "AUDIT-HISTORY-DEVICE", employee, TableSessionId.From(session), clock.UtcNow), TableId.From("A01")));
            if (opened.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Audit fixture open rejected.");
            await store.CancelBillAsync(branch, "AUDIT-HISTORY-DEVICE", employee, approver, new BranchCancelBillCommand(1, Guid.NewGuid().ToString("D"), session, 1, reason), at, () => true);
        }
    }
    private sealed class Clock : IBranchClock { public DateTimeOffset UtcNow { get; private set; } public void Set(DateTimeOffset value) => UtcNow = value; }
}
