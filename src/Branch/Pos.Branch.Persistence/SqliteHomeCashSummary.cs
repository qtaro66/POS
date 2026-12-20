using System.Globalization;
using System.Numerics;
using Microsoft.Data.Sqlite;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed record HomeCashSummary(int SchemaVersion, string BranchId, DateTimeOffset AsOf, string BusinessDate,
    string PaymentMethod, long ReceiptCount, string AppliedAmount, string TenderedAmount, string ChangeAmount);

public sealed partial class SqliteTableSessionCommandStore
{
    public async Task<HomeCashSummary> ReadHomeCashSummaryAsync(string branch, DateTimeOffset now, CancellationToken token = default)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = _connections.DatabasePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false, DefaultTimeout = 5 }.ToString());
        await connection.OpenAsync(token); await using var transaction = connection.BeginTransaction(deferred: true);
        return await new SqliteTableSessionCommandTransaction(connection, transaction, _billPreviewContentSource, _catalogSnapshotResolver).ReadHomeCashSummaryAsync(branch, now, token);
    }
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<HomeCashSummary> ReadHomeCashSummaryAsync(string branch, DateTimeOffset now, CancellationToken token)
    {
        ValidateReportId(branch); RequireClosingReportUtc(now);
        var day = TimeZoneInfo.ConvertTimeBySystemTimeZoneId(now, "Asia/Bangkok").ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        using var read = CreateCommand($"SELECT {CashHistoryColumns} FROM {CashHistoryJoin} WHERE sale.branch_id=$branch AND json_extract(sale.result_json,'$.BusinessDate')=$day ORDER BY sale.rowid;");
        read.Parameters.AddWithValue("$branch", branch); read.Parameters.AddWithValue("$day", day);
        BigInteger applied = 0, tendered = 0, change = 0; long count = 0;
        var receipts = new HashSet<string>(StringComparer.Ordinal);
        await using var reader = await read.ExecuteReaderAsync(token);
        while (await reader.ReadAsync(token))
        {
            var item = ReadCashHistorySnapshot(reader.GetString(6), branch, ReadCashHistoryItem(reader)).Item;
            if (item.BusinessDate != day || !receipts.Add(item.ReceiptNumber)) throw new InvalidDataException("Contradictory daily cash evidence.");
            var a = HomeCashUnits(item.AppliedAmount); var t = HomeCashUnits(item.TenderedAmount); var c = HomeCashUnits(item.ChangeAmount);
            if (t - a != c) throw new InvalidDataException("Unreconciled captured cash amounts.");
            applied += a; tendered += t; change += c; count = checked(count + 1);
        }
        return new(1, branch, now, day, "Cash", count, HomeCashText(applied), HomeCashText(tendered), HomeCashText(change));
    }
    // Add captured decimal coefficients at their exact common scale, without decimal or floating point sum rounding.
    private static BigInteger HomeCashUnits(decimal value)
    {
        var bits = decimal.GetBits(value); var scale = (bits[3] >> 16) & 255;
        return (((BigInteger)(uint)bits[2] << 64) + ((BigInteger)(uint)bits[1] << 32) + (uint)bits[0]) * BigInteger.Pow(10, 28 - scale);
    }
    private static string HomeCashText(BigInteger units)
    {
        var text = units.ToString(CultureInfo.InvariantCulture).PadLeft(29, '0');
        var fraction = text[^28..].TrimEnd('0'); var whole = text[..^28];
        return fraction.Length == 0 ? whole : whole + "." + fraction;
    }
}
