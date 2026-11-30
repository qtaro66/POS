using Microsoft.Data.Sqlite;

// Isolated configuration only: no transport, drawer event or worker is created.
internal static class DrawerReadinessFixture
{
    internal static async Task SeedAsync(string database, string branch)
    {
        await using var connection = new SqliteConnection(new SqliteConnectionStringBuilder
        { DataSource = database, Pooling = false, ForeignKeys = true }.ToString());
        await connection.OpenAsync();
        using var command = connection.CreateCommand();
        command.CommandText = """
            INSERT INTO printer_profiles(printer_id,branch_id,display_name,production_station_id,host,port,protocol,
                compatibility_profile_id,manufacturer,model,paper_width_millimeters,dpi,printable_width_dots,
                render_mode,thai_encoding_mode,status_mode,supports_cash_drawer,cutter_command_hex,drawer_pulse_command_hex,
                connect_timeout_ms,send_timeout_ms,maximum_automatic_retries_before_send,automatic_retry_backoff_ms,is_active,updated_at)
            VALUES('DRAWER-FIXTURE-PRINTER',$branch,'Fixture cashier','Cashier','drawer.invalid',9100,'RawTcpEscPos',
                'epson-tm-t82x-m352a-v1','Epson','TM-T82X',80,203,576,'BitmapRaster','UnicodeRaster','Unsupported',1,
                '1D5601','1B700019FA',2000,10000,0,1000,1,$time);
            """;
        command.Parameters.AddWithValue("$branch", branch);
        command.Parameters.AddWithValue("$time", DateTimeOffset.UtcNow.ToString("O", System.Globalization.CultureInfo.InvariantCulture));
        await command.ExecuteNonQueryAsync();
    }
}
