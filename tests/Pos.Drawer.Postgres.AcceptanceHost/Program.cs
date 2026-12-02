using System.Text.Json;
using Pos.Drawer.Postgres.AcceptanceHost;

var storageCases = new[] { "MigrationReadiness", "ImmutableEvidence", "ConcurrentIdempotency", "PostgresRestart" };
var secureCases = new[] { "LostAcknowledgementRestart", "ReadinessRecovery", "ConflictRetention", "PhysicalUnknownDelivered" };
var securityCases = new[] { "MissingCertificate", "UnregisteredCertificate", "DisabledCertificate", "DuplicateCertificate", "BranchMismatch", "HttpRejected", "RedirectRejected", "WrongAcknowledgementBranch", "WrongAcknowledgementHash" };
var leaseCases = new[] { "ExpiredLeaseRecovery", "CancelledPublicationRecovery" };
var isolationCases = new[] { "TransactionRollbackRecovery", "ConcurrentConflictRetention", "ConcurrentBranches", "CrossBranchConflictIsolation" };
var resilienceCases = new[] { "DatabaseOutageRecovery", "DatabaseRestartAfterLostAcknowledgement", "CrossBranchReplayRejected" };
var roleCases = new[] { "RuntimeRoleReadiness", "RuntimeRoleDuplicateConflict", "RuntimeRoleMutationDenied", "RuntimeRoleSchemaDenied" };
var secureRoleCases = new[] { "RuntimeRoleDelivery", "RuntimeRoleRestartReplay", "RuntimeRoleInsertPermissionRecovery", "RuntimeRoleReadPermissionRecovery" };
var scenario = "Invalid"; var phase = "Arguments"; var success = false; var tls = false;
DisposablePostgresCluster? cluster = null; string? version = null;
try
{
    if (args.Length != 4 || args[0] != "--case" || args[2] != "--postgres-bin" ||
        !storageCases.Contains(args[1], StringComparer.Ordinal) && !secureCases.Contains(args[1], StringComparer.Ordinal) &&
        !securityCases.Contains(args[1], StringComparer.Ordinal) && !leaseCases.Contains(args[1], StringComparer.Ordinal) &&
        !isolationCases.Contains(args[1], StringComparer.Ordinal) && !resilienceCases.Contains(args[1], StringComparer.Ordinal) &&
        !roleCases.Contains(args[1], StringComparer.Ordinal) && !secureRoleCases.Contains(args[1], StringComparer.Ordinal))
    { throw new ArgumentException("Select one canonical explicit PostgreSQL acceptance case."); }
    scenario = args[1]; phase = "PostgresStartup";
    cluster = await DisposablePostgresCluster.CreateAsync(args[3]); version = cluster.ServerVersion;
    phase = "Execution";
    if (storageCases.Contains(scenario, StringComparer.Ordinal)) { await PostgresStorageCases.RunAsync(scenario, cluster); }
    else if (secureCases.Contains(scenario, StringComparer.Ordinal)) { await SecurePostgresDeliveryCases.RunAsync(scenario, cluster); tls = true; }
    else if (securityCases.Contains(scenario, StringComparer.Ordinal)) { await SecurePostgresSecurityCases.RunAsync(scenario, cluster); tls = scenario != "HttpRejected"; }
    else if (leaseCases.Contains(scenario, StringComparer.Ordinal)) { await SecurePostgresLeaseCases.RunAsync(scenario, cluster); tls = true; }
    else if (isolationCases.Contains(scenario, StringComparer.Ordinal)) { await PostgresIsolationCases.RunAsync(scenario, cluster); }
    else if (resilienceCases.Contains(scenario, StringComparer.Ordinal)) { await SecurePostgresResilienceCases.RunAsync(scenario, cluster); tls = true; }
    else if (roleCases.Contains(scenario, StringComparer.Ordinal)) { await PostgresRuntimeRoleCases.RunAsync(scenario, cluster); }
    else { await SecurePostgresRuntimeRoleCases.RunAsync(scenario, cluster); tls = true; }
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
