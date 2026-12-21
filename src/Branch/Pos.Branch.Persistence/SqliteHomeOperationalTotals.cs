using System.Globalization;
using System.Numerics;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Application.Printing;
using Pos.Domain.TableSessions;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record HomeOutstandingBucket(long TableCount, string Amount);
public sealed record HomeOperationalTotals(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string BusinessDate,
    HomeOutstandingBucket OpenedToday, HomeOutstandingBucket OpenedBeforeToday, string OutstandingAmount, long ConfirmedCancelledQuantity);

public sealed partial class SqliteTableSessionCommandStore
{
    public async Task<HomeOperationalTotals> ReadHomeOperationalTotalsAsync(string branch, DateTimeOffset now, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        return await new SqliteTableSessionCommandTransaction(connection, transaction, _billPreviewContentSource, _catalogSnapshotResolver).ReadHomeOperationalTotalsAsync(branch, now, token);
    }
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<HomeOperationalTotals> ReadHomeOperationalTotalsAsync(string branch, DateTimeOffset now, CancellationToken token)
    {
        ValidateReportId(branch); RequireClosingReportUtc(now);
        static string Day(DateTimeOffset value) => TimeZoneInfo.ConvertTimeBySystemTimeZoneId(value, "Asia/Bangkok").ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var day = Day(now); var sessions = new List<(string Id, string Table, string Opened)>();
        using (var read = CreateCommand("""
            SELECT s.table_session_id,s.table_id,s.status,
              (SELECT COUNT(*) FROM table_session_audit a WHERE a.branch_id=s.branch_id AND a.table_session_id=s.table_session_id AND a.action='OpenTable'),
              (SELECT a.occurred_at FROM table_session_audit a WHERE a.branch_id=s.branch_id AND a.table_session_id=s.table_session_id AND a.action='OpenTable' AND a.table_version=1 AND a.previous_status IS NULL AND a.current_status='Ordering'),
              (SELECT COUNT(*) FROM cash_sales c WHERE c.branch_id=s.branch_id AND c.table_session_id=s.table_session_id)
            FROM table_sessions s WHERE s.branch_id=$branch AND s.status IN ('Ordering','PaymentPending','PaymentInProgress','PartiallyPaid')
            ORDER BY s.table_session_id;
            """))
        {
            read.Parameters.AddWithValue("$branch", branch);
            await using var reader = await read.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token))
            {
                // Partial tender balances have no authoritative persisted breakdown in the current cash-only implementation.
                if (reader.GetString(2) == "PartiallyPaid" || reader.GetInt64(3) != 1 || reader.IsDBNull(4) || reader.GetInt64(5) != 0)
                    throw new InvalidDataException("Outstanding evidence is unavailable.");
                var opened = ReadReportTimestamp(reader.GetString(4));
                if (opened > now) throw new InvalidDataException("Future session opening.");
                sessions.Add((reader.GetString(0), reader.GetString(1), Day(opened)));
            }
        }
        BigInteger today = 0, earlier = 0; long todayCount = 0, earlierCount = 0;
        foreach (var session in sessions)
        {
            BigInteger amount = 0;
            IReadOnlyDictionary<string, JsonElement> calculated = new Dictionary<string, JsonElement>();
            if (await _billPreviewContentSource.HasActiveOrderLinesAsync(_connection, _transaction, branch, session.Id, token))
            {
                var bill = await _billPreviewContentSource.CaptureAsync(_connection, _transaction,
                    new BillPreviewCaptureRequest(branch, "READ-ONLY", TableSessionId.From(session.Id), TableId.From(session.Table), now), token);
                if (bill.SchemaVersion != 1) throw new InvalidDataException("Unsupported bill evidence.");
                using var json = JsonDocument.Parse(bill.Json);
                if (!json.RootElement.TryGetProperty("netTotal", out var total) || !total.TryGetDecimal(out var net)) throw new InvalidDataException("Invalid bill total.");
                if (net < 0) throw new InvalidDataException("Negative outstanding amount.");
                amount = HomeCashUnits(net);
                calculated = json.RootElement.GetProperty("items").EnumerateArray().ToDictionary(line => line.GetProperty("orderLineId").GetString()!, line => line.Clone(), StringComparer.Ordinal);
            }
            // Share the accepted-receipt and active-line reconciliation used by the authoritative detail read.
            await SqliteBranchOrderingQuery.ReadBatchesAsync(_connection, _transaction, branch, session.Id, calculated, token);
            if (session.Opened == day) { today += amount; todayCount = checked(todayCount + 1); }
            else { earlier += amount; earlierCount = checked(earlierCount + 1); }
        }
        long cancelled = 0;
        using (var read = CreateCommand("SELECT branch_id,cancellation_request_id,occurred_at,employee_id,details_json FROM cancellation_confirmations WHERE branch_id=$branch ORDER BY cancellation_request_id;"))
        {
            read.Parameters.AddWithValue("$branch", branch);
            await using var reader = await read.ExecuteReaderAsync(token);
            while (await reader.ReadAsync(token))
            {
                var occurred = ReadReportTimestamp(reader.GetString(2));
                if (occurred > now) throw new InvalidDataException("Future cancellation evidence.");
                if (Day(occurred) != day) continue;
                var evidence = ReadCashCancellationEvent(reader);
                foreach (var line in evidence.Cancellation!.Lines)
                    cancelled = checked(cancelled + CashEvidenceQuantity(line.Cancelled));
            }
        }
        return new(1, branch, now, day, new(todayCount, HomeCashText(today)), new(earlierCount, HomeCashText(earlier)), HomeCashText(today + earlier), cancelled);
    }
}
