using System.Text.Json;
using Microsoft.Data.Sqlite;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Persistence.Tests;

public sealed class SqliteManualDrawerReadinessTests : IDisposable
{
    private readonly string _path = Path.Combine(Path.GetTempPath(), "drawer-readiness-" + Guid.NewGuid().ToString("N") + ".db");
    private static readonly DateTimeOffset Now = new(2026, 11, 30, 3, 0, 0, TimeSpan.Zero);
    private async Task<SqliteTableSessionCommandStore> Store()
    { var store = new SqliteTableSessionCommandStore(_path); await store.InitializeAsync(); return store; }
    private Task<StoreLifecycleResult> Lifecycle(SqliteTableSessionCommandStore store, string request, StoreLifecycleAction action,
        decimal? cash = null, string shift = "shift") => store.ExecuteStoreLifecycleAsync("branch", new(request, "store", shift, action,
            cash, new("employee", "device", Now, new(2026, 11, 30))));
    private async Task Sql(string sql, params (string Name, object Value)[] values)
    {
        await using var connection = new SqliteConnection($"Data Source={_path};Pooling=False"); await connection.OpenAsync();
        using var command = connection.CreateCommand(); command.CommandText = sql;
        foreach (var (name, value) in values) { command.Parameters.AddWithValue(name, value); }
        await command.ExecuteNonQueryAsync();
    }
    private Task Printer(string? pulse = "1B700019FA", bool supports = true, string protocol = "RawTcpEscPos",
        string branch = "branch", string station = "Cashier", bool active = true) => Sql("""
        INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
            compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
            render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,drawer_pulse_command_hex,
            connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
        VALUES('printer',$branch,'Cashier',$station,'PRIVATE-PRINTER.invalid',9100,$protocol,'configured-profile','Test','Fixture',
            80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',$supports,'1D5601',$pulse,2000,10000,3,1000,$active,$time);
        """, ("$branch", branch), ("$station", station), ("$protocol", protocol), ("$supports", supports ? 1 : 0),
        ("$pulse", (object?)pulse ?? DBNull.Value), ("$active", active ? 1 : 0), ("$time", Now.ToString("O")));

    [Fact]
    public async Task Missing_context_reports_configuration_blockers_without_events_or_hardware_claims()
    {
        var store = await Store(); var before = await File.ReadAllBytesAsync(_path);
        var result = await store.ReadManualDrawerReadinessAsync("branch", Now);
        Assert.Equal(new[] { "StoreNotOpen", "ShiftNotOpen", "CashierPrinterMissing" }, result.Blockers);
        Assert.False(result.ConfigurationReady); Assert.False(result.CommandAvailable);
        Assert.Equal("CommandNotImplemented", result.AvailabilityReason); Assert.Equal("Unknown", result.HardwareStatus);
        Assert.Null(result.StoreSessionId); Assert.Null(result.ShiftId); Assert.Null(result.CashierPrinterId);
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    [Theory]
    [InlineData("1B700019FA")]
    [InlineData("1b700119fa")]
    public async Task Configured_open_store_and_shift_are_only_configuration_ready(string pulse)
    {
        var store = await Store(); await Lifecycle(store, "open", StoreLifecycleAction.OpenStore, 500); await Printer(pulse);
        var before = await File.ReadAllBytesAsync(_path);
        var result = await store.ReadManualDrawerReadinessAsync("branch", Now);
        Assert.True(result.StoreOpen); Assert.True(result.ShiftOpen); Assert.Equal("store", result.StoreSessionId); Assert.Equal("shift", result.ShiftId);
        Assert.True(result.DrawerSupported); Assert.True(result.PulseConfigured); Assert.True(result.ConfigurationReady); Assert.Empty(result.Blockers);
        Assert.False(result.CommandAvailable); Assert.Equal("Unknown", result.HardwareStatus);
        Assert.DoesNotContain("PRIVATE", JsonSerializer.Serialize(result)); Assert.DoesNotContain(pulse, JsonSerializer.Serialize(result), StringComparison.OrdinalIgnoreCase);
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    [Fact]
    public async Task Closing_gap_and_closed_store_block_readiness_and_new_shift_restores_configuration_only()
    {
        var store = await Store(); await Lifecycle(store, "open", StoreLifecycleAction.OpenStore, 500); await Printer();
        await Lifecycle(store, "close-shift", StoreLifecycleAction.CloseShift);
        var gap = await store.ReadManualDrawerReadinessAsync("branch", Now);
        Assert.True(gap.StoreOpen); Assert.False(gap.ShiftOpen); Assert.Null(gap.ShiftId); Assert.Equal(new[] { "ShiftNotOpen" }, gap.Blockers);
        await Lifecycle(store, "open-next", StoreLifecycleAction.OpenShift, shift: "next");
        Assert.True((await store.ReadManualDrawerReadinessAsync("branch", Now)).ConfigurationReady);
        await Lifecycle(store, "close-store", StoreLifecycleAction.CloseStore, 500, "next");
        var closed = await store.ReadManualDrawerReadinessAsync("branch", Now);
        Assert.False(closed.StoreOpen); Assert.False(closed.ShiftOpen); Assert.Null(closed.ShiftId);
        Assert.Equal("store", closed.StoreSessionId); Assert.Equal(new[] { "StoreNotOpen", "ShiftNotOpen" }, closed.Blockers);
    }

    [Theory]
    [InlineData("other", "Cashier", true)]
    [InlineData("branch", "Kitchen", true)]
    [InlineData("branch", "Cashier", false)]
    public async Task Foreign_non_cashier_or_inactive_configuration_is_not_selected(string branch, string station, bool active)
    {
        var store = await Store(); await Lifecycle(store, "open", StoreLifecycleAction.OpenStore, 0); await Printer(branch: branch, station: station, active: active);
        var result = await store.ReadManualDrawerReadinessAsync("branch", Now);
        Assert.Null(result.CashierPrinterId); Assert.False(result.DrawerSupported); Assert.False(result.PulseConfigured);
        Assert.Equal(new[] { "CashierPrinterMissing" }, result.Blockers);
        var foreign = await store.ReadManualDrawerReadinessAsync("unconfigured", Now);
        Assert.Null(foreign.StoreSessionId); Assert.Null(foreign.CashierPrinterId); Assert.False(foreign.ConfigurationReady);
    }

    [Theory]
    [InlineData("1B700219FA")]
    [InlineData("1B700019FA1B700019FA")]
    [InlineData("1D56010000")]
    public async Task Valid_hex_that_is_not_one_supported_pulse_is_a_configuration_blocker(string pulse)
    {
        var store = await Store(); await Lifecycle(store, "open", StoreLifecycleAction.OpenStore, 0); await Printer(pulse);
        var result = await store.ReadManualDrawerReadinessAsync("branch", Now);
        Assert.True(result.DrawerSupported); Assert.False(result.PulseConfigured); Assert.False(result.ConfigurationReady);
        Assert.Equal(new[] { "PulseInvalid" }, result.Blockers);
    }

    [Fact]
    public async Task Unsupported_drawer_and_non_raw_protocol_are_distinct_configuration_blockers()
    {
        var store = await Store(); await Lifecycle(store, "open", StoreLifecycleAction.OpenStore, 0); await Printer(null, false, "Ipp");
        var result = await store.ReadManualDrawerReadinessAsync("branch", Now);
        Assert.False(result.DrawerSupported); Assert.False(result.PulseConfigured);
        Assert.Equal(new[] { "PrinterUnsupported", "DrawerUnsupported" }, result.Blockers);
    }

    [Theory]
    [InlineData("marker")]
    [InlineData("action")]
    [InlineData("result")]
    [InlineData("request")]
    [InlineData("missing-journal")]
    [InlineData("json-blob")]
    [InlineData("profile-blob")]
    [InlineData("profile-real-port")]
    [InlineData("profile-protocol")]
    [InlineData("profile-pulse")]
    [InlineData("context-duplicate")]
    public async Task Corrupt_selected_context_or_profile_fails_closed_without_repair(string fault)
    {
        var store = await Store(); await Lifecycle(store, "open", StoreLifecycleAction.OpenStore, 10); await Printer();
        await Sql(fault switch
        {
            "marker" => "UPDATE store_lifecycle_sessions SET is_closed=1;",
            "action" => "UPDATE store_lifecycle_commands SET command_json=json_set(command_json,'$.Action',99);",
            "result" => "UPDATE store_lifecycle_commands SET result_json=json_set(result_json,'$.IsClosed',json('true'));",
            "request" => "UPDATE store_lifecycle_commands SET command_json=json_set(command_json,'$.RequestId','different');",
            "missing-journal" => "DELETE FROM store_lifecycle_commands;",
            "json-blob" => "UPDATE store_lifecycle_commands SET result_json=CAST(result_json AS BLOB);",
            "profile-blob" => "UPDATE printer_profiles SET host=CAST(host AS BLOB);",
            "profile-real-port" => "UPDATE printer_profiles SET port=9100.5;",
            "profile-protocol" => "PRAGMA ignore_check_constraints=ON; UPDATE printer_profiles SET protocol='BROKEN';",
            "context-duplicate" => "UPDATE store_lifecycle_commands SET command_json=replace(command_json,'\"EmployeeId\":\"employee\"','\"EmployeeId\":\"employee\",\"EmployeeId\":\"other\"');",
            _ => "PRAGMA ignore_check_constraints=ON; UPDATE printer_profiles SET drawer_pulse_command_hex='not-hex';"
        });
        var before = await File.ReadAllBytesAsync(_path);
        await Assert.ThrowsAsync<InvalidDataException>(() => store.ReadManualDrawerReadinessAsync("branch", Now));
        Assert.Equal(before, await File.ReadAllBytesAsync(_path));
    }

    public void Dispose() { SqliteConnection.ClearAllPools(); foreach (var suffix in new[] { "", "-wal", "-shm" }) { File.Delete(_path + suffix); } }
}
