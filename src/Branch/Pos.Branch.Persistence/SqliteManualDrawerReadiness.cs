using System.Text;
using System.Text.Json;
using Pos.Domain.StoreSessions;
using Pos.Printing.Abstractions;

namespace Pos.Branch.Infrastructure.Sqlite;

public sealed partial class SqliteTableSessionCommandStore
{
    public Task<ManualDrawerReadiness> ReadManualDrawerReadinessAsync(string branchId, DateTimeOffset asOf,
        CancellationToken token = default) => ExecuteAtomicallyAsync((transaction, cancellation) =>
            ((SqliteTableSessionCommandTransaction)transaction).ReadManualDrawerReadinessAsync(branchId, asOf, cancellation), token);
}

internal sealed partial class SqliteTableSessionCommandTransaction
{
    private static readonly JsonSerializerOptions DrawerReadinessJson = new() { RespectRequiredConstructorParameters = true };

    internal async Task<ManualDrawerReadiness> ReadManualDrawerReadinessAsync(string branchId, DateTimeOffset asOf,
        CancellationToken token)
        => (await ReadDrawerConfigurationAsync(branchId, asOf, token)).Readiness;

    private async Task<(ManualDrawerReadiness Readiness, PrinterProfile? Printer)> ReadDrawerConfigurationAsync(
        string branchId, DateTimeOffset asOf, CancellationToken token)
    {
        ValidateReportId(branchId); RequireClosingReportUtc(asOf);
        var current = await ReadDrawerStoreStateAsync(branchId, token);
        var storeOpen = current is { IsClosed: false };
        var shiftOpen = storeOpen && current!.ActiveShiftId is not null;
        var blockers = new List<string>();
        if (!storeOpen) { blockers.Add("StoreNotOpen"); }
        if (!shiftOpen) { blockers.Add("ShiftNotOpen"); }

        string? printerId = null;
        var supported = false; var pulseConfigured = false; var printerSupported = false;
        PrinterProfile? cashierProfile = null;
        using var read = CreateCommand("""
            SELECT printer_id,is_active,protocol,supports_cash_drawer,drawer_pulse_command_hex,
                display_name,branch_id,production_station_id,host,port,compatibility_profile_id,manufacturer,model,
                product_code,firmware_version,paper_width_millimeters,dpi,printable_width_dots,render_mode,
                thai_encoding_mode,status_mode,cutter_command_hex,status_command_profile,connect_timeout_ms,
                send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms
            FROM printer_profiles WHERE branch_id=$branch AND production_station_id='Cashier';
            """);
        read.Parameters.AddWithValue("$branch", branchId);
        await using (var reader = await read.ExecuteReaderAsync(token))
        {
            while (await reader.ReadAsync(token))
            {
                if (reader.GetValue(1) is not long active || active is not (0 or 1)) { throw InvalidDrawerReadiness(); }
                if (active == 0) { continue; }
                if (printerId is not null || reader.GetValue(0) is not string identity || reader.GetValue(2) is not string protocol ||
                    reader.GetValue(3) is not long drawer || drawer is not (0 or 1) ||
                    !Enum.TryParse<PrinterProtocol>(protocol, false, out var parsed) || !Enum.IsDefined(parsed) || parsed.ToString() != protocol)
                { throw InvalidDrawerReadiness(); }
                ValidateReportId(identity); printerId = identity; supported = drawer == 1;
                printerSupported = parsed == PrinterProtocol.RawTcpEscPos;
                string? pulse = null;
                if (!reader.IsDBNull(4))
                {
                    if (reader.GetValue(4) is not string value || value.Length == 0 || value.Length % 2 != 0 || value.Any(c => !Uri.IsHexDigit(c)))
                    { throw InvalidDrawerReadiness(); }
                    pulse = value;
                }
                if (supported != (pulse is not null)) { throw InvalidDrawerReadiness(); }
                if (new[] { 5, 6, 7, 8, 10, 11, 12, 18, 19, 20 }.Any(i => reader.GetValue(i) is not string) ||
                    new[] { 9, 15, 16, 17, 23, 24, 25, 26 }.Any(i => reader.GetValue(i) is not long) ||
                    new[] { 13, 14, 21, 22 }.Any(i => !reader.IsDBNull(i) && reader.GetValue(i) is not string))
                { throw InvalidDrawerReadiness(); }
                T EnumValue<T>(int index) where T : struct, Enum =>
                    Enum.TryParse<T>(reader.GetString(index), false, out var value) && Enum.IsDefined(value) && value.ToString() == reader.GetString(index)
                        ? value : throw InvalidDrawerReadiness();
                string? Optional(int index) => reader.IsDBNull(index) ? null : reader.GetString(index);
                PrinterProfile profile;
                try
                {
                    profile = new(identity, reader.GetString(5), reader.GetString(6), reader.GetString(7),
                        reader.GetString(8), reader.GetInt32(9), parsed, reader.GetString(10), reader.GetString(11), reader.GetString(12),
                        Optional(13), Optional(14), reader.GetInt32(15), reader.GetInt32(16), reader.GetInt32(17),
                        EnumValue<PrinterRenderMode>(18), EnumValue<PrinterThaiEncodingMode>(19), EnumValue<PrinterStatusMode>(20),
                        supported, Optional(21), pulse, Optional(22), TimeSpan.FromMilliseconds(reader.GetInt32(23)),
                        TimeSpan.FromMilliseconds(reader.GetInt32(24)), reader.GetInt32(25), TimeSpan.FromMilliseconds(reader.GetInt32(26)));
                }
                catch (Exception error) when (error is ArgumentException or OverflowException)
                { throw new InvalidDataException("Manual drawer configuration is unavailable.", error); }
                // Interpret configured bytes only. No transport, status probe or pulse occurs here.
                pulse = profile.DrawerPulseCommandHex;
                cashierProfile = profile;
                pulseConfigured = supported && pulse is { Length: 10 } &&
                    pulse.StartsWith("1B70", StringComparison.OrdinalIgnoreCase) &&
                    (pulse.Substring(4, 2).Equals("00", StringComparison.OrdinalIgnoreCase) || pulse.Substring(4, 2).Equals("01", StringComparison.OrdinalIgnoreCase));
            }
        }
        if (printerId is null) { blockers.Add("CashierPrinterMissing"); }
        else
        {
            if (!printerSupported) { blockers.Add("PrinterUnsupported"); }
            if (!supported) { blockers.Add("DrawerUnsupported"); }
            else if (!pulseConfigured) { blockers.Add("PulseInvalid"); }
        }
        return (new(1, branchId, asOf, current?.StoreSessionId, shiftOpen ? current!.ActiveShiftId : null,
            storeOpen, shiftOpen, printerId, supported, pulseConfigured, blockers.Count == 0, blockers), cashierProfile);
    }

    private async Task<StoreLifecycleResult?> ReadDrawerStoreStateAsync(string branchId, CancellationToken token)
    {
        using var latest = CreateCommand("SELECT store_session_id FROM store_lifecycle_commands WHERE branch_id=$branch ORDER BY sequence DESC LIMIT 1;");
        latest.Parameters.AddWithValue("$branch", branchId);
        var identity = await latest.ExecuteScalarAsync(token);
        using var markers = CreateCommand("SELECT store_session_id,is_closed FROM store_lifecycle_sessions WHERE branch_id=$branch;");
        markers.Parameters.AddWithValue("$branch", branchId);
        var states = new Dictionary<string, bool>(StringComparer.Ordinal);
        await using (var reader = await markers.ExecuteReaderAsync(token))
        {
            while (await reader.ReadAsync(token))
            {
                if (reader.GetValue(0) is not string store || reader.GetValue(1) is not long closed || closed is not (0 or 1))
                { throw InvalidDrawerReadiness(); }
                ValidateReportId(store); states.Add(store, closed == 1);
            }
        }
        if (identity is null)
        {
            if (states.Count != 0) { throw InvalidDrawerReadiness(); }
            return null;
        }
        if (identity is not string storeId || !states.TryGetValue(storeId, out var isClosed)) { throw InvalidDrawerReadiness(); }
        ValidateReportId(storeId);
        using var history = CreateCommand("""
            SELECT request_id,command_json,result_json FROM store_lifecycle_commands
            WHERE branch_id=$branch AND store_session_id=$store ORDER BY sequence;
            """);
        history.Parameters.AddWithValue("$branch", branchId); history.Parameters.AddWithValue("$store", storeId);
        StoreSession? state = null; StoreLifecycleResult? result = null;
        await using var rows = await history.ExecuteReaderAsync(token);
        while (await rows.ReadAsync(token))
        {
            if (Enumerable.Range(0, 3).Any(i => rows.GetValue(i) is not string)) { throw InvalidDrawerReadiness(); }
            try
            {
                var commandJson = rows.GetString(1); var resultJson = rows.GetString(2);
                if (Encoding.UTF8.GetByteCount(commandJson) > 65536 || Encoding.UTF8.GetByteCount(resultJson) > 65536) { throw InvalidDrawerReadiness(); }
                using var commandDocument = JsonDocument.Parse(commandJson); ValidateDrawerEvidence(commandDocument.RootElement);
                using var resultDocument = JsonDocument.Parse(resultJson); ValidateDrawerEvidence(resultDocument.RootElement);
                var command = JsonSerializer.Deserialize<StoreLifecycleCommand>(commandJson, DrawerReadinessJson) ?? throw InvalidDrawerReadiness();
                result = JsonSerializer.Deserialize<StoreLifecycleResult>(resultJson, DrawerReadinessJson) ?? throw InvalidDrawerReadiness();
                if (command.RequestId != rows.GetString(0) || command.StoreSessionId != storeId || result.StoreSessionId != storeId ||
                    command.Context is null || !Enum.IsDefined(command.Action)) { throw InvalidDrawerReadiness(); }
                foreach (var id in new[] { command.RequestId, command.ShiftId, command.Context.EmployeeId, command.Context.DeviceId }) { ValidateReportId(id); }
                if (result.ActiveShiftId is not null) { ValidateReportId(result.ActiveShiftId); }
                if (command.Action == StoreLifecycleAction.OpenStore)
                {
                    if (state is not null || command.CashAmount is null) { throw InvalidDrawerReadiness(); }
                    state = StoreSession.OpenStore(storeId, command.ShiftId, command.CashAmount.Value, command.Context);
                }
                else
                {
                    if (state is null) { throw InvalidDrawerReadiness(); }
                    if (command.Action == StoreLifecycleAction.OpenShift) { state.OpenShift(command.ShiftId, command.CashAmount, command.Context); }
                    else
                    {
                        if (result.Closing is null) { throw InvalidDrawerReadiness(); }
                        var applied = result.Closing.ExpectedCashAmount - state.OpeningCashAmount;
                        if (command.Action == StoreLifecycleAction.CloseShift) { state.CloseShift(applied, command.CashAmount, false, command.Context); }
                        else { state.CloseStore(applied, command.CashAmount ?? throw InvalidDrawerReadiness(), false, command.Context); }
                    }
                }
                if (Result(state) != result) { throw InvalidDrawerReadiness(); }
            }
            catch (Exception error) when (error is ArgumentException or JsonException or InvalidOperationException or FormatException or OverflowException)
            { throw new InvalidDataException("Manual drawer configuration is unavailable.", error); }
        }
        if (state is null || result is null || state.IsClosed != isClosed || states.Any(item => item.Key != storeId && !item.Value))
        { throw InvalidDrawerReadiness(); }
        return result;
    }

    private static InvalidDataException InvalidDrawerReadiness() => new("Manual drawer configuration is unavailable.");

    private static void ValidateDrawerEvidence(JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            CashEvidenceObject(value);
            foreach (var property in value.EnumerateObject()) { ValidateDrawerEvidence(property.Value); }
        }
        else if (value.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in value.EnumerateArray()) { ValidateDrawerEvidence(item); }
        }
    }
}
