using Pos.Application.TableSessions;
using Pos.Application.Time;
using Pos.Branch.Infrastructure.Sqlite;
using Pos.Contracts.Ordering;
using Pos.Domain.TableSessions;

// Isolated Branch-owned real synthetic cancellation receipts; no device dispatch.
internal static class CancelledHistoryDateFixture
{
    public static async Task SeedAsync(string database, string branch, string employee, string approver, string mode)
    {
        var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, "Asia/Bangkok").DateTime);
        var noon = new DateTimeOffset(day.ToDateTime(new TimeOnly(12, 0)), TimeSpan.FromHours(7)).ToUniversalTime(); var clock = new Clock();
        var store = new SqliteTableSessionCommandStore(database); var commands = new TableSessionCommandService(store, clock);
        var count = mode switch
        {
            "Paging" => 31,
            "Midnight" or "LatePage" => 21,
            _ => 1
        };
        for (var i = -1; i <= count; i++)
        {
            var session = "DATE-HISTORY-" + (i + 1); var at = noon.AddDays(i < 0 ? -1 : i == count ? 1 : 0).AddSeconds(i + 1); clock.Set(at.AddSeconds(-1));
            var opened = await commands.OpenTableAsync(new(new("DATE-OPEN-" + (i + 1), branch, "DATE-HISTORY-DEVICE", employee, TableSessionId.From(session), clock.UtcNow), TableId.From("A01")));
            if (opened.Outcome != BranchCommandOutcome.BranchAccepted) throw new InvalidOperationException("Date fixture open rejected.");
            await store.CancelBillAsync(branch, "DATE-HISTORY-DEVICE", employee, approver, new BranchCancelBillCommand(1, Guid.NewGuid().ToString("D"), session, 1, "Recorded date history"), at, () => true);
        }
    }
    private sealed class Clock : IBranchClock { public DateTimeOffset UtcNow { get; private set; } public void Set(DateTimeOffset value) => UtcNow = value; }
}
