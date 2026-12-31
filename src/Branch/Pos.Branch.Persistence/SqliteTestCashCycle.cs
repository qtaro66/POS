using System.Globalization;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<TestCashShiftStatus> ReadTestCashShiftStatusAsync(string branchId, string? requestedShiftId, CancellationToken token) =>
        ExecuteAtomicallyAsync((transaction, cancellation) =>
            ((SqliteTableSessionCommandTransaction)transaction).ReadTestCashShiftStatusAsync(branchId, requestedShiftId, cancellation), token);

    public Task<TestReceiptSimulation?> SimulateReceiptAsync(string branchId, string receiptNumber, bool fail, CancellationToken token) =>
        ExecuteAtomicallyAsync((transaction, cancellation) =>
            ((SqliteTableSessionCommandTransaction)transaction).SimulateReceiptAsync(branchId, receiptNumber, fail, cancellation), token);

    public Task<string?> RenderTestReceiptAsync(string branchId, string receiptNumber, CancellationToken token) =>
        ExecuteAtomicallyAsync((transaction, cancellation) =>
            ((SqliteTableSessionCommandTransaction)transaction).RenderTestReceiptAsync(branchId, receiptNumber, cancellation), token);

    public Task<bool> OpenTestCashCycleAsync(string branchId, string shiftId, string storeId, DateOnly businessDate, decimal openingCash, CancellationToken token) =>
        ExecuteAtomicallyAsync((transaction, cancellation) =>
            ((SqliteTableSessionCommandTransaction)transaction).OpenTestCashCycleAsync(branchId, shiftId, storeId, businessDate, openingCash, cancellation),
            token);

    public Task<TestCashClose?> CloseTestCashCycleAsync(string branchId, string shiftId,
        decimal countedCash, CancellationToken token, string? employeeId = null, DateTimeOffset? closedAt = null) =>
        ExecuteAtomicallyAsync(async (transaction, cancellation) =>
        {
            var cash = (SqliteTableSessionCommandTransaction)transaction;
            return await cash.CloseTestCashCycleAsync(branchId, shiftId, countedCash, cancellation, employeeId, closedAt);
        }, token);
}

public sealed record TestCashShiftStatus(string? ActiveShiftId, decimal? OpeningCash, TestCashClose? Close);
public sealed record TestReceiptSimulation(string Status, string? Text);

public sealed record TestCashClose(decimal ExpectedCash, decimal CountedCash, decimal Difference, string? EmployeeId = null, DateTimeOffset? ClosedAt = null);

internal sealed partial class SqliteTableSessionCommandTransaction
{
    internal async Task<TestCashShiftStatus> ReadTestCashShiftStatusAsync(string branchId, string? requestedShiftId, CancellationToken token)
    {
        using var active = CreateCommand("SELECT shift_id FROM cash_sale_open_shifts WHERE branch_id = $branch;");
        active.Parameters.AddWithValue("$branch", branchId);
        var activeShiftId = await active.ExecuteScalarAsync(token) as string;
        decimal? openingCash = null;
        if (activeShiftId is not null)
        {
            using var opening = CreateCommand("SELECT opening_cash FROM test_cash_open_history WHERE branch_id = $branch AND shift_id = $shift;");
            opening.Parameters.AddWithValue("$branch", branchId);
            opening.Parameters.AddWithValue("$shift", activeShiftId);
            if (await opening.ExecuteScalarAsync(token) is string value)
            {
                openingCash = decimal.Parse(value, System.Globalization.CultureInfo.InvariantCulture);
            }
        }

        TestCashClose? close = null;
        if (requestedShiftId is not null)
        {
            using var exists = CreateCommand("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'test_cash_close_history';");
            if (await exists.ExecuteScalarAsync(token) is not null)
            {
                using var history = CreateCommand("SELECT result_json FROM test_cash_close_history WHERE branch_id = $branch AND shift_id = $shift;");
                history.Parameters.AddWithValue("$branch", branchId);
                history.Parameters.AddWithValue("$shift", requestedShiftId);
                if (await history.ExecuteScalarAsync(token) is string json)
                {
                    close = System.Text.Json.JsonSerializer.Deserialize<TestCashClose>(json);
                }
            }
        }

        return new(activeShiftId, openingCash, close);
    }

    internal async Task<TestReceiptSimulation?> SimulateReceiptAsync(string branchId, string receiptNumber, bool fail, CancellationToken token)
    {
        var source = await ReadReceiptSourceAsync(branchId, receiptNumber, token);
        if (source is null) { return null; }
        var recorded = await ReadRecordedSimulationAsync(branchId, receiptNumber, token);
        if (recorded is not null) { return new(recorded.Status, recorded.Text); }

        var text = RenderCapturedReceipt(branchId, source.Value.Sale, source.Value.BillJson);
        using var command = CreateCommand("""
            CREATE TABLE IF NOT EXISTS test_receipt_simulation_results (
                branch_id TEXT NOT NULL, receipt_number TEXT NOT NULL,
                status TEXT NOT NULL CHECK (status IN ('Simulated', 'Failed')), content TEXT NULL,
                PRIMARY KEY (branch_id, receipt_number),
                FOREIGN KEY (branch_id, receipt_number) REFERENCES simulated_cash_receipt_jobs (branch_id, receipt_number)
            );
            """);
        await command.ExecuteNonQueryAsync(token);
        var outcome = fail ? new TestReceiptSimulation("Failed", null) : new TestReceiptSimulation("Simulated", text);
        command.CommandText = """
            INSERT INTO test_receipt_simulation_results (branch_id, receipt_number, status, content)
            VALUES ($branch, $receipt, $status, $content);
            """;
        command.Parameters.AddWithValue("$branch", branchId);
        command.Parameters.AddWithValue("$receipt", receiptNumber);
        command.Parameters.AddWithValue("$status", outcome.Status);
        command.Parameters.AddWithValue("$content", (object?)outcome.Text ?? DBNull.Value);
        await command.ExecuteNonQueryAsync(token);
        return outcome;
    }

    internal async Task<string?> RenderTestReceiptAsync(string branchId, string receiptNumber, CancellationToken token)
    {
        var source = await ReadReceiptSourceAsync(branchId, receiptNumber, token);
        if (source is null) { return null; }
        // Preserve the exact successful simulation, including older receipt layouts.
        var recorded = await ReadRecordedSimulationAsync(branchId, receiptNumber, token);
        return recorded?.Text ?? RenderCapturedReceipt(branchId, source.Value.Sale, source.Value.BillJson);
    }

    private async Task<(CashHistoryItem Sale, string BillJson)?> ReadReceiptSourceAsync(
        string branchId, string receiptNumber, CancellationToken token)
    {
        using var read = CreateCommand($"SELECT {CashHistoryColumns} FROM {CashHistoryJoin} WHERE sale.branch_id=$branch AND job.receipt_number=$receipt;");
        read.Parameters.AddWithValue("$branch", branchId);
        read.Parameters.AddWithValue("$receipt", receiptNumber);
        await using var reader = await read.ExecuteReaderAsync(token);
        if (!await reader.ReadAsync(token)) { return null; }

        return (ReadCashHistoryItem(reader), reader.GetString(6));
    }

    private static string RenderCapturedReceipt(string branchId, CashHistoryItem sale, string billJson)
    {
        var (_, totals, bill) = ReadCashHistorySnapshot(billJson, branchId, sale);
        if (bill is null || totals is null) { throw InvalidReceiptEvidence(); }

        // Retain captured precision. Historical rounding policy cannot be inferred from the display.
        static string Amount(decimal value) => value.ToString("0.00##########################", CultureInfo.InvariantCulture);
        static string Label(string value) => string.Join(' ', value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));

        var lines = new List<string>
        {
            "ใบเสร็จทดสอบ " + sale.ReceiptNumber,
            "วันธุรกิจ " + sale.BusinessDate,
            sale.CapturedAt.UtcDateTime.ToString("yyyy-MM-dd HH:mm:ss 'UTC'", CultureInfo.InvariantCulture)
        };
        if (!Guid.TryParse(bill.TableId, out _)) { lines.Add("โต๊ะ " + Label(bill.TableId)); }
        foreach (var item in bill.Items)
        {
            var fulfillment = item.FulfillmentType == "DineIn" ? "ทานที่ร้าน" : "กลับบ้าน";
            lines.Add($"{Label(item.DisplayName)} · {fulfillment}");
            lines.Add(FormattableString.Invariant($"  {item.Quantity} × {Amount(item.UnitPrice)} · รวม {Amount(item.GrossAmount)}"));
            foreach (var option in item.Options)
            {
                lines.Add(FormattableString.Invariant($"  + {Label(option.DisplayName)} · {option.QuantityPerItem} × {Amount(option.UnitPrice)} ต่อชิ้น"));
            }
            if (!string.IsNullOrWhiteSpace(item.Comment)) { lines.Add("  หมายเหตุ " + Label(item.Comment)); }
            if (item.Discount is not null) { lines.Add("  ส่วนลดรายการ " + Amount(item.Discount.AppliedAmount)); }
            lines.Add("  สุทธิรายการ " + Amount(item.NetAmount));
        }
        lines.Add($"รวมสินค้า {Amount(totals.ItemGrossAmount)} · ส่วนลดรายการรวม {Amount(totals.LineDiscountAmount)}");
        lines.Add("ส่วนลดท้ายบิล " + Amount(totals.BillDiscountAmount));
        lines.Add("ค่าบริการ " + Amount(totals.ServiceChargeAmount));
        lines.Add($"ฐานภาษี {Amount(totals.AmountBeforeVat)} · VAT {Amount(totals.VatInclusiveAmount)}");
        lines.Add($"ก่อนปัด {Amount(totals.TotalBeforeRounding)} · ปรับเศษ {Amount(totals.RoundingAdjustment)}");
        lines.Add("ยอดสุทธิ " + Amount(totals.AmountDue));
        lines.Add($"เงินสด · ยอดชำระ {Amount(sale.AppliedAmount)} · รับ {Amount(sale.TenderedAmount)} · ทอน {Amount(sale.ChangeAmount)}");
        var text = string.Join(Environment.NewLine, lines);
        ValidateSimulationText(text);
        return text;
    }

    internal async Task<bool> OpenTestCashCycleAsync(string branchId, string shiftId, string storeId, DateOnly businessDate, decimal openingCash, CancellationToken token)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(openingCash);
        using var ensureHistory = CreateCommand("""
            CREATE TABLE IF NOT EXISTS test_cash_open_history (
                branch_id TEXT NOT NULL, shift_id TEXT NOT NULL, opening_cash TEXT NOT NULL,
                PRIMARY KEY (branch_id, shift_id)
            );
            """);
        await ensureHistory.ExecuteNonQueryAsync(token);
        using var command = CreateCommand("""
            INSERT INTO cash_sale_open_shifts (branch_id, shift_id, store_session_id, business_date)
            SELECT $branch, $shift, $store, $date
            WHERE NOT EXISTS (
                SELECT 1 FROM test_cash_open_history WHERE branch_id = $branch AND shift_id = $shift
            )
            ON CONFLICT (branch_id) DO NOTHING;
            """);
        command.Parameters.AddWithValue("$branch", branchId);
        command.Parameters.AddWithValue("$shift", shiftId);
        command.Parameters.AddWithValue("$store", storeId);
        command.Parameters.AddWithValue("$date", businessDate.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture));
        if (await command.ExecuteNonQueryAsync(token) != 1) { return false; }
        command.CommandText = "INSERT INTO test_cash_open_history VALUES ($branch, $shift, $cash);";
        command.Parameters.AddWithValue("$cash", openingCash.ToString(System.Globalization.CultureInfo.InvariantCulture));
        await command.ExecuteNonQueryAsync(token);
        return true;
    }

    internal async Task<TestCashClose?> CloseTestCashCycleAsync(string branchId, string shiftId,
        decimal countedCash, CancellationToken token, string? employeeId = null, DateTimeOffset? closedAt = null)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(countedCash);
        using var close = CreateCommand("""
            DELETE FROM cash_sale_open_shifts WHERE branch_id = $branch AND shift_id = $shift;
            """);
        close.Parameters.AddWithValue("$branch", branchId);
        close.Parameters.AddWithValue("$shift", shiftId);
        using var opening = CreateCommand("""
            SELECT opening_cash FROM test_cash_open_history WHERE branch_id = $branch AND shift_id = $shift;
            """);
        opening.Parameters.AddWithValue("$branch", branchId);
        opening.Parameters.AddWithValue("$shift", shiftId);
        if (await opening.ExecuteScalarAsync(token) is not string value) { return null; }
        var expected = await ReadExpectedTestCashAsync(branchId,
            decimal.Parse(value, System.Globalization.CultureInfo.InvariantCulture), token);
        if (expected is null || await close.ExecuteNonQueryAsync(token) != 1) { return null; }
        var result = new TestCashClose(expected.Value, countedCash, countedCash - expected.Value, employeeId, closedAt);
        using var history = CreateCommand("""
            CREATE TABLE IF NOT EXISTS test_cash_close_history (
                branch_id TEXT NOT NULL,
                shift_id TEXT NOT NULL,
                result_json TEXT NOT NULL CHECK (json_valid(result_json)),
                PRIMARY KEY (branch_id, shift_id)
            );
            INSERT INTO test_cash_close_history VALUES ($branch, $shift, $result);
            """);
        history.Parameters.AddWithValue("$branch", branchId);
        history.Parameters.AddWithValue("$shift", shiftId);
        history.Parameters.AddWithValue("$result", System.Text.Json.JsonSerializer.Serialize(result));
        await history.ExecuteNonQueryAsync(token);
        return result;
    }
}
