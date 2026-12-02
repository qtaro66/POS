using System.Text.Json;
using Pos.Drawer.Postgres.AcceptanceHost;

var storageCases = new[] { "MigrationReadiness", "ImmutableEvidence", "ConcurrentIdempotency", "PostgresRestart" };
var secureCases = new[] { "LostAcknowledgementRestart", "ReadinessRecovery", "ConflictRetention", "PhysicalUnknownDelivered" };
var scenario = "Invalid"; var phase = "Arguments"; var success = false; var tls = false;
DisposablePostgresCluster? cluster = null; string? version = null;
try
{
    if (args.Length != 4 || args[0] != "--case" || args[2] != "--postgres-bin" ||
        !storageCases.Contains(args[1], StringComparer.Ordinal) && !secureCases.Contains(args[1], StringComparer.Ordinal))
    { throw new ArgumentException("Select one canonical explicit PostgreSQL acceptance case."); }
    scenario = args[1]; phase = "PostgresStartup";
    cluster = await DisposablePostgresCluster.CreateAsync(args[3]); version = cluster.ServerVersion;
    phase = "Execution";
    if (storageCases.Contains(scenario, StringComparer.Ordinal)) { await PostgresStorageCases.RunAsync(scenario, cluster); }
    else { await SecurePostgresDeliveryCases.RunAsync(scenario, cluster); tls = true; }
    success = true; phase = "Completed";
}
catch { phase = cluster?.Phase ?? phase; }
finally
{
    if (cluster is not null)
    {
        try { await cluster.DisposeAsync(); }
        catch { success = false; phase = "Cleanup"; }
    }
}
Console.WriteLine("DRAWER_POSTGRES_RESULT_JSON: " + JsonSerializer.Serialize(new
{
    Case = scenario,
    State = success ? "Passed" : "Failed",
    Phase = phase,
    ServerVersion = version,
    RealPostgres = success,
    RealLoopbackTls = success && tls,
    HardwareFree = success
}));
return success ? 0 : 1;
