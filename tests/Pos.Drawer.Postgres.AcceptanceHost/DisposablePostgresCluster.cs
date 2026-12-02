using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text;
using Microsoft.Win32.SafeHandles;
using Npgsql;
using Pos.Central.Persistence;

namespace Pos.Drawer.Postgres.AcceptanceHost;

// An explicitly executed acceptance process owns this entire temporary cluster.
// It cannot accept a connection string or target an existing database/service.
internal sealed class DisposablePostgresCluster : IAsyncDisposable
{
    private const string Prefix = "pos-drawer-postgres-";
    private readonly string _root;
    private readonly string _bin;
    private readonly string _nonce;
    private readonly int _hostProcessId = Environment.ProcessId;
    private readonly int _port;
    private string _adminConnectionString = "";
    private Process? _foreground;
    private Task? _outputDrain;
    private Task? _errorDrain;
    private WindowsOwnedJob? _windowsJob;
    private int _pid;
    private bool _disposed;
    internal string ConnectionString { get; private set; } = "";
    internal string? ServerVersion { get; private set; }
    internal string Phase { get; private set; } = "PostgresStartup";
    private string DataDirectory => Path.Combine(_root, "data");
    private string OwnerFile => Path.Combine(_root, "owner.txt");
    private string Binary(string name) => Path.Combine(_bin, name + (OperatingSystem.IsWindows() ? ".exe" : ""));

    private DisposablePostgresCluster(string bin)
    {
        if (!Path.IsPathFullyQualified(bin)) { throw new ArgumentException("An absolute acceptance PostgreSQL binary directory is required."); }
        _bin = Path.GetFullPath(bin);
        foreach (var name in new[] { "postgres", "initdb", "pg_ctl" })
        {
            var executable = Binary(name);
            if (!File.Exists(executable) || (File.GetAttributes(executable) & FileAttributes.ReparsePoint) != 0)
            { throw new ArgumentException("Acceptance PostgreSQL binaries are unavailable."); }
        }
        _nonce = Guid.NewGuid().ToString("N"); _root = Path.Combine(Path.GetTempPath(), Prefix + _nonce);
        if (Directory.Exists(_root) || File.Exists(_root)) { throw new InvalidOperationException("Acceptance cluster directory already exists."); }
        Directory.CreateDirectory(_root); File.WriteAllText(OwnerFile, _nonce + "\n" + _hostProcessId.ToString(CultureInfo.InvariantCulture), new UTF8Encoding(false));
        using var reservation = new TcpListener(IPAddress.Loopback, 0); reservation.Start();
        _port = ((IPEndPoint)reservation.LocalEndpoint).Port;
    }

    internal static async Task<DisposablePostgresCluster> CreateAsync(string bin)
    {
        var cluster = new DisposablePostgresCluster(bin);
        try { await cluster.InitializeAsync(); return cluster; }
        catch { await cluster.DisposeAsync(); throw; }
    }

    private async Task InitializeAsync()
    {
        await RunAsync("initdb", ["-D", DataDirectory, "-U", "pos_acceptance", "-A", "trust", "--no-locale", "-E", "UTF8"]);
        var configuration = $"\nlisten_addresses='127.0.0.1'\nport={_port.ToString(CultureInfo.InvariantCulture)}\nunix_socket_directories=''\nfsync=on\nsynchronous_commit=on\nfull_page_writes=on\nssl=off\nlogging_collector=off\n";
        await File.AppendAllTextAsync(Path.Combine(DataDirectory, "postgresql.conf"), configuration, new UTF8Encoding(false));
        // Force an owned empty passfile instead of inheriting a user's libpq file.
        var passfile = Path.Combine(_root, "empty.pgpass"); await File.WriteAllTextAsync(passfile, "");
        var builder = new NpgsqlConnectionStringBuilder
        {
            Host = "127.0.0.1",
            Port = _port,
            Username = "pos_acceptance",
            Database = "postgres",
            Pooling = false,
            SslMode = SslMode.Disable,
            Timeout = 5,
            CommandTimeout = 15,
            ApplicationName = "Niceloop.Drawer.DisposableAcceptance",
            Timezone = "UTC"
        };
        builder["Passfile"] = passfile;
        _adminConnectionString = builder.ConnectionString;
        await StartAsync();
        await using (var connection = new NpgsqlConnection(builder.ConnectionString))
        {
            await connection.OpenAsync();
            await using var command = connection.CreateCommand(); command.CommandText = "CREATE DATABASE drawer_acceptance;";
            await command.ExecuteNonQueryAsync();
        }
        builder.Database = "drawer_acceptance"; ConnectionString = builder.ConnectionString;
        await using (var connection = new NpgsqlConnection(ConnectionString))
        {
            await connection.OpenAsync();
            await using var command = connection.CreateCommand(); command.CommandText = "SHOW server_version_num;";
            var rawVersion = await command.ExecuteScalarAsync() as string;
            if (!int.TryParse(rawVersion, NumberStyles.None, CultureInfo.InvariantCulture, out var version) ||
                version / 10000 != 17 || version % 10000 > 999)
            { throw new InvalidOperationException("Unexpected acceptance PostgreSQL version."); }
            var expectedVersion = "17." + (version % 10000).ToString(CultureInfo.InvariantCulture);
            command.CommandText = "SHOW server_version;";
            var observedVersion = await command.ExecuteScalarAsync() as string;
            ServerVersion = observedVersion?.Split(' ', 2)[0];
            if (ServerVersion != expectedVersion) { throw new InvalidOperationException("Acceptance PostgreSQL version evidence disagrees."); }
            command.CommandText = "SELECT current_setting('fsync')='on' AND current_setting('synchronous_commit')='on' AND current_setting('full_page_writes')='on' AND inet_server_addr()='127.0.0.1'::inet;";
            if (await command.ExecuteScalarAsync() is not true) { throw new InvalidOperationException("Durable loopback cluster settings are required."); }
        }
        Phase = "Execution";
    }

    internal PostgresCentralConnectionFactory CreateConnections()
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        if (string.IsNullOrEmpty(ConnectionString)) { throw new InvalidOperationException("The isolated acceptance database is not ready."); }
        return new(ConnectionString);
    }

    internal async Task<PostgresCentralMigrationExecutionResult> MigrateAsync(CancellationToken token = default)
    {
        Phase = "Migration";
        await using var connections = CreateConnections();
        var result = await new PostgresCentralMigrationExecutor(new NpgsqlPostgresCentralMigrationSessionFactory(connections)).ExecuteAsync(token);
        Phase = "Execution"; return result;
    }

    internal async Task RestartAsync()
    {
        Phase = "PostgresStartup"; await StopAsync(); await StartAsync(); Phase = "Execution";
    }

    internal async Task RunWhileStoppedAsync(Func<Task> action)
    {
        ArgumentNullException.ThrowIfNull(action);
        Phase = "PostgresStartup";
        await StopAsync();
        try { Phase = "Execution"; await action(); }
        finally
        {
            Phase = "PostgresStartup";
            await StartAsync();
            Phase = "Execution";
        }
    }

    private async Task StartAsync()
    {
        EnsureOwnedDirectory();
        if (OperatingSystem.IsWindows())
        {
            // pg_ctl supplies PostgreSQL's required restricted Windows token.
            // Assign its suspended process to our kill-on-close job before it
            // can create any daemon/worker, then retain the job for host life.
            _windowsJob = new WindowsOwnedJob();
            await _windowsJob.StartAsync(StartInfo("pg_ctl", ["-D", DataDirectory, "-l", Path.Combine(_root, "postgres.log"), "-w", "-t", "30", "start"]),
                Path.Combine(_root, "control.log"));
            _pid = ReadOwnedPid();
            return;
        }
        // Keep PostgreSQL as this host's direct child. A runner terminating this
        // host's process tree also terminates the owned server and its workers.
        // Daemonized pg_ctl start would lose that ownership after pg_ctl exits.
        var start = StartInfo("postgres", ["-D", DataDirectory]);
        _foreground = new Process { StartInfo = start };
        if (!_foreground.Start()) { throw new InvalidOperationException("Cannot start the owned PostgreSQL child."); }
        _outputDrain = _foreground.StandardOutput.BaseStream.CopyToAsync(Stream.Null);
        _errorDrain = _foreground.StandardError.BaseStream.CopyToAsync(Stream.Null);
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        try
        {
            while (!deadline.IsCancellationRequested)
            {
                if (_foreground.HasExited)
                {
                    throw new InvalidOperationException("The owned PostgreSQL child stopped during startup.");
                }
                if (File.Exists(Path.Combine(DataDirectory, "postmaster.pid")))
                {
                    if (File.ReadAllLines(Path.Combine(DataDirectory, "postmaster.pid")).Length < 4) { await Task.Delay(100, deadline.Token); continue; }
                    _pid = ReadOwnedPid();
                    try
                    {
                        await using var connection = new NpgsqlConnection(_adminConnectionString);
                        await connection.OpenAsync(deadline.Token);
                        await using var command = connection.CreateCommand(); command.CommandText = "SELECT 1;";
                        if (await command.ExecuteScalarAsync(deadline.Token) is 1) { return; }
                    }
                    catch (Exception failure) when (failure is NpgsqlException or TimeoutException) { }
                }
                await Task.Delay(100, deadline.Token);
            }
            throw new TimeoutException("The owned PostgreSQL child did not become ready.");
        }
        catch { await TerminateForegroundAsync(); throw; }
    }

    private async Task StopAsync()
    {
        EnsureOwnedDirectory();
        var pidFile = Path.Combine(DataDirectory, "postmaster.pid");
        if (OperatingSystem.IsWindows() && _windowsJob is not null)
        {
            if (File.Exists(pidFile))
            {
                var ownedPid = ReadOwnedPid();
                if (_pid != 0 && ownedPid != _pid) { throw new InvalidOperationException("Acceptance cluster process identity changed."); }
                await RunAsync("pg_ctl", ["-D", DataDirectory, "-m", "fast", "-w", "-t", "30", "stop"]);
            }
            _windowsJob.Dispose(); _windowsJob = null; _pid = 0; return;
        }
        if (_foreground is null) { return; }
        if (_foreground.HasExited) { await ReleaseForegroundAsync(); _pid = 0; return; }
        if (!File.Exists(pidFile)) { await TerminateForegroundAsync(); _pid = 0; return; }
        var pid = ReadOwnedPid();
        if (_pid != 0 && pid != _pid) { throw new InvalidOperationException("Acceptance cluster process identity changed."); }
        await RunAsync("pg_ctl", ["-D", DataDirectory, "-m", "fast", "-w", "-t", "30", "stop"]);
        if (!await Task.Run(() => _foreground.WaitForExit(5000))) { throw new TimeoutException("The owned PostgreSQL child did not stop."); }
        await ReleaseForegroundAsync();
        _pid = 0;
    }

    private int ReadOwnedPid()
    {
        EnsureOwnedDirectory();
        var lines = File.ReadAllLines(Path.Combine(DataDirectory, "postmaster.pid"));
        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        if (lines.Length < 4 || !int.TryParse(lines[0], NumberStyles.None, CultureInfo.InvariantCulture, out var pid) || pid < 1 ||
            !Path.GetFullPath(lines[1]).Equals(Path.GetFullPath(DataDirectory), comparison) ||
            !int.TryParse(lines[3], NumberStyles.None, CultureInfo.InvariantCulture, out var port) || port != _port)
        { throw new InvalidOperationException("Acceptance cluster PID data does not match its owned directory."); }
        using var process = Process.GetProcessById(pid);
        var retained = OperatingSystem.IsWindows() ? _windowsJob is not null && _windowsJob.Contains(process)
            : _foreground is not null && !_foreground.HasExited && _foreground.Id == pid;
        if (!retained) { throw new InvalidOperationException("AcceptanceJobMembershipRejected"); }
        if (!Path.GetFullPath(process.MainModule?.FileName ?? "").Equals(Path.GetFullPath(Binary("postgres")), comparison))
        { throw new InvalidOperationException("Acceptance cluster executable identity changed."); }
        return pid;
    }

    private void EnsureOwnedDirectory()
    {
        var root = Path.GetFullPath(_root); var temp = Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        var comparison = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        if (!Path.GetDirectoryName(root)!.Equals(temp, comparison) || Path.GetFileName(root) != Prefix + _nonce ||
            (File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0 ||
            File.ReadAllText(OwnerFile) != _nonce + "\n" + _hostProcessId.ToString(CultureInfo.InvariantCulture) ||
            Directory.Exists(DataDirectory) && (File.GetAttributes(DataDirectory) & FileAttributes.ReparsePoint) != 0)
        { throw new InvalidOperationException("Acceptance cluster directory ownership cannot be confirmed."); }
    }

    private async Task RunAsync(string binary, IReadOnlyList<string> arguments)
    {
        using var process = new Process { StartInfo = StartInfo(binary, arguments) };
        if (!process.Start()) { throw new InvalidOperationException("Cannot start an isolated PostgreSQL process."); }
        using var capture = new CancellationTokenSource();
        var output = process.StandardOutput.ReadToEndAsync(capture.Token);
        var error = process.StandardError.ReadToEndAsync(capture.Token);
        // WaitForExitAsync also waits for redirected EOF. A detached PostgreSQL
        // descendant can retain a Windows pipe handle after pg_ctl exits, even
        // with -l. Wait for the owned control process itself, then cancel reads.
        if (!await Task.Run(() => process.WaitForExit(90000)))
        {
            process.Kill(entireProcessTree: true); capture.Cancel();
            throw new TimeoutException("Acceptance PostgreSQL process exceeded its deadline.");
        }
        capture.Cancel();
        foreach (var read in new[] { output, error })
        {
            try { _ = await read.WaitAsync(TimeSpan.FromSeconds(2)); }
            catch (Exception failure) when (failure is OperationCanceledException or TimeoutException or IOException) { }
        }
        if (process.ExitCode != 0) { throw new InvalidOperationException("An isolated PostgreSQL command failed."); }
    }

    private ProcessStartInfo StartInfo(string binary, IReadOnlyList<string> arguments)
    {
        var start = new ProcessStartInfo(Binary(binary))
        { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, WorkingDirectory = _root };
        foreach (var key in start.Environment.Keys.Where(key => key.StartsWith("PG", StringComparison.OrdinalIgnoreCase)).ToArray()) { start.Environment.Remove(key); }
        foreach (var argument in arguments) { start.ArgumentList.Add(argument); }
        return start;
    }

    private async Task TerminateForegroundAsync()
    {
        if (_foreground is not null && !_foreground.HasExited)
        {
            _foreground.Kill(entireProcessTree: true);
            if (!await Task.Run(() => _foreground.WaitForExit(5000))) { throw new TimeoutException("The owned PostgreSQL child could not be terminated."); }
        }
        await ReleaseForegroundAsync();
    }

    private async Task ReleaseForegroundAsync()
    {
        if (_foreground is null) { return; }
        var drains = new[] { _outputDrain, _errorDrain }.OfType<Task>().ToArray();
        await Task.WhenAll(drains).WaitAsync(TimeSpan.FromSeconds(5));
        _foreground.Dispose(); _foreground = null; _outputDrain = null; _errorDrain = null;
    }

    public async ValueTask DisposeAsync()
    {
        if (_disposed) { return; }
        try { if (Directory.Exists(_root)) { await StopAsync(); } }
        finally
        {
            if (OperatingSystem.IsWindows()) { _windowsJob?.Dispose(); _windowsJob = null; }
            if (_foreground is not null) { await TerminateForegroundAsync(); }
        }
        if (Directory.Exists(_root))
        {
            await DeleteOwnedDirectoryAsync();
        }
        _disposed = true;
    }

    private async Task DeleteOwnedDirectoryAsync()
    {
        for (var attempt = 0; ; attempt++)
        {
            EnsureOwnedDirectory();
            try
            {
                // Keep ownership evidence until the potentially locked database
                // and diagnostic files have gone. A partial recursive root delete
                // can otherwise remove the marker before Windows releases files.
                if (Directory.Exists(DataDirectory)) { Directory.Delete(DataDirectory, recursive: true); }
                foreach (var file in Directory.EnumerateFiles(_root))
                {
                    if (!file.Equals(OwnerFile, StringComparison.OrdinalIgnoreCase)) { File.Delete(file); }
                }
                File.Delete(OwnerFile);
                Directory.Delete(_root);
                return;
            }
            catch (IOException) when (attempt < 29 && File.Exists(OwnerFile))
            {
                await Task.Delay(200);
            }
        }
    }

    [SupportedOSPlatform("windows")]
    private sealed class WindowsOwnedJob : IDisposable
    {
        private readonly SafeFileHandle _handle;
        internal WindowsOwnedJob()
        {
            _handle = new SafeFileHandle(CreateJobObject(IntPtr.Zero, null), ownsHandle: true);
            if (_handle.IsInvalid) { throw new InvalidOperationException("AcceptanceJobCreate:" + Marshal.GetLastWin32Error()); }
            var limits = new ExtendedLimits { Basic = new BasicLimits { Flags = 0x2000 } }; // KILL_ON_JOB_CLOSE
            if (!SetInformationJobObject(_handle, 9, ref limits, (uint)Marshal.SizeOf<ExtendedLimits>()))
            { var error = Marshal.GetLastWin32Error(); _handle.Dispose(); throw new InvalidOperationException("AcceptanceJobLimits:" + error); }
        }
        internal bool Contains(Process process) => IsProcessInJob(process.Handle, _handle, out var inside) && inside;
        internal async Task StartAsync(ProcessStartInfo start, string logPath)
        {
            using var log = new FileStream(logPath, FileMode.Create, FileAccess.ReadWrite, FileShare.ReadWrite);
            var logHandle = log.SafeFileHandle.DangerousGetHandle();
            if (!SetHandleInformation(logHandle, 1, 1)) { throw new InvalidOperationException("Cannot prepare private acceptance diagnostics."); }
            var info = new StartupInfo { Size = Marshal.SizeOf<StartupInfo>(), Flags = 0x100, Input = logHandle, Output = logHandle, Error = logHandle };
            var command = new StringBuilder(Quote(start.FileName) + " " + string.Join(" ", start.ArgumentList.Select(Quote)));
            var environment = Marshal.StringToHGlobalUni(string.Join('\0', start.Environment.OrderBy(pair => pair.Key, StringComparer.OrdinalIgnoreCase)
                .Select(pair => pair.Key + "=" + pair.Value)) + "\0\0");
            ProcessInfo child = default;
            try
            {
                if (!CreateProcess(start.FileName, command, IntPtr.Zero, IntPtr.Zero, true, 0x08000404, environment,
                    start.WorkingDirectory, ref info, out child)) { throw new InvalidOperationException("AcceptanceJobProcessCreate:" + Marshal.GetLastWin32Error()); }
                if (!AssignProcessToJobObject(_handle, child.Process))
                { var error = Marshal.GetLastWin32Error(); _ = TerminateProcess(child.Process, 1); throw new InvalidOperationException("AcceptanceJobAssign:" + error); }
                if (ResumeThread(child.Thread) == uint.MaxValue)
                { _ = TerminateProcess(child.Process, 1); throw new InvalidOperationException("Cannot resume the contained acceptance controller."); }
                if (await Task.Run(() => WaitForSingleObject(child.Process, 60000)) != 0)
                { Dispose(); throw new TimeoutException("The contained acceptance controller exceeded its deadline."); }
                if (!GetExitCodeProcess(child.Process, out var exitCode) || exitCode != 0) { throw new InvalidOperationException("The contained acceptance controller failed."); }
            }
            finally
            {
                Marshal.FreeHGlobal(environment);
                if (child.Thread != IntPtr.Zero) { _ = CloseHandle(child.Thread); }
                if (child.Process != IntPtr.Zero) { _ = CloseHandle(child.Process); }
            }
        }
        private static string Quote(string value)
        {
            var result = new StringBuilder("\""); var slashes = 0;
            foreach (var character in value)
            {
                if (character == '\\') { slashes++; continue; }
                if (character == '"') { result.Append('\\', slashes * 2 + 1); result.Append('"'); slashes = 0; continue; }
                result.Append('\\', slashes); result.Append(character); slashes = 0;
            }
            return result.Append('\\', slashes * 2).Append('"').ToString();
        }
        public void Dispose() => _handle.Dispose();
        [StructLayout(LayoutKind.Sequential)]
        private struct BasicLimits
        { public long PerProcessTime, PerJobTime; public uint Flags; public nuint MinimumWorkingSet, MaximumWorkingSet; public uint ActiveProcesses; public nuint Affinity; public uint Priority, Scheduling; }
        [StructLayout(LayoutKind.Sequential)]
        private struct IoCounters
        { public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes; }
        [StructLayout(LayoutKind.Sequential)]
        private struct ExtendedLimits
        { public BasicLimits Basic; public IoCounters Io; public nuint ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory; }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct StartupInfo
        { public int Size; public string? Reserved, Desktop, Title; public uint X, Y, Width, Height, BufferWidth, BufferHeight, Fill, Flags; public ushort Show, ReservedSize; public IntPtr ReservedBytes, Input, Output, Error; }
        [StructLayout(LayoutKind.Sequential)]
        private struct ProcessInfo
        { public IntPtr Process, Thread; public uint ProcessId, ThreadId; }
        [DllImport("kernel32.dll", EntryPoint = "CreateJobObjectW", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateJobObject(IntPtr attributes, string? name);
        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool SetInformationJobObject(SafeFileHandle job, int informationClass, ref ExtendedLimits information, uint length);
        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);
        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsProcessInJob(IntPtr process, SafeFileHandle job, [MarshalAs(UnmanagedType.Bool)] out bool inside);
        [DllImport("kernel32.dll", EntryPoint = "CreateProcessW", CharSet = CharSet.Unicode, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool CreateProcess(string application, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes,
            [MarshalAs(UnmanagedType.Bool)] bool inherit, uint flags, IntPtr environment, string directory, ref StartupInfo startup, out ProcessInfo process);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
        [DllImport("kernel32.dll", SetLastError = true)][return: MarshalAs(UnmanagedType.Bool)] private static extern bool GetExitCodeProcess(IntPtr process, out uint code);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern uint ResumeThread(IntPtr thread);
        [DllImport("kernel32.dll", SetLastError = true)][return: MarshalAs(UnmanagedType.Bool)] private static extern bool TerminateProcess(IntPtr process, uint code);
        [DllImport("kernel32.dll", SetLastError = true)][return: MarshalAs(UnmanagedType.Bool)] private static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll", SetLastError = true)][return: MarshalAs(UnmanagedType.Bool)] private static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    }
}
