using System.Globalization;
using Microsoft.Extensions.Options;
using Pos.Branch.Infrastructure.Sqlite;

namespace Pos.Branch.Api.Printing;

public sealed class PrintRuntimeOptions
{
    public const string SectionName = "PrintRuntime";

    public string DatabasePath { get; init; } = string.Empty;
}

public sealed class PrintRuntimeOptionsValidator : IValidateOptions<PrintRuntimeOptions>
{
    private readonly IOptions<PrintSpoolPollingOptions> _pollingOptions;
    private readonly IOptions<PrintSpoolRetentionOptions> _retentionOptions;
    private readonly IOptions<PrintStatusQueryOptions> _statusQueryOptions;
    private readonly IBranchDatabaseReadinessProbe _databaseReadiness;
    private readonly IConfiguration? _configuration;

    public PrintRuntimeOptionsValidator(
        IOptions<PrintSpoolPollingOptions> pollingOptions,
        IOptions<PrintSpoolRetentionOptions> retentionOptions,
        IOptions<PrintStatusQueryOptions> statusQueryOptions,
        IBranchDatabaseReadinessProbe databaseReadiness, IConfiguration? configuration = null)
    {
        _pollingOptions = pollingOptions ?? throw new ArgumentNullException(nameof(pollingOptions));
        _retentionOptions = retentionOptions
            ?? throw new ArgumentNullException(nameof(retentionOptions));
        _statusQueryOptions = statusQueryOptions
            ?? throw new ArgumentNullException(nameof(statusQueryOptions));
        _databaseReadiness = databaseReadiness ??
            throw new ArgumentNullException(nameof(databaseReadiness));
        _configuration = configuration;
    }

    public ValidateOptionsResult Validate(string? name, PrintRuntimeOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);
        if (!_pollingOptions.Value.Enabled &&
            !_retentionOptions.Value.Enabled &&
            !_statusQueryOptions.Value.Enabled)
        {
            return ValidateOptionsResult.Success;
        }

        var errors = new List<string>();
        ValidateDatabase(options.DatabasePath, errors);
        if (_pollingOptions.Value.TransferNoticesEnabled && errors.Count == 0)
        {
            if (!SqliteBranchOrderingReadinessProbe.IsReady(options.DatabasePath))
                errors.Add("Transfer notice polling requires complete current Branch ordering/spool structures.");
            if (_configuration?.GetValue<bool>("BranchOrdering:Enabled") == true)
            {
                var orderingPath = _configuration["BranchOrdering:DatabasePath"];
                if (string.IsNullOrWhiteSpace(orderingPath) || !Path.IsPathFullyQualified(orderingPath) ||
                    !string.Equals(Path.GetFullPath(orderingPath), Path.GetFullPath(options.DatabasePath),
                        OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal))
                    errors.Add("Transfer notice polling and BranchOrdering must use the same absolute database path.");
            }
        }

        return errors.Count == 0
            ? ValidateOptionsResult.Success
            : ValidateOptionsResult.Fail(errors);
    }

    private void ValidateDatabase(string? configuredPath, ICollection<string> errors)
    {
        if (string.IsNullOrWhiteSpace(configuredPath))
        {
            errors.Add("DatabasePath is required when a print runtime feature is enabled.");
            return;
        }

        var path = configuredPath.Trim();
        if (!Path.IsPathFullyQualified(path))
        {
            errors.Add("DatabasePath must be an absolute path.");
            return;
        }

        if (!File.Exists(path))
        {
            errors.Add("DatabasePath must reference an existing Branch database file.");
            return;
        }

        var readiness = _databaseReadiness.Check(path);
        if (readiness.IsReady)
        {
            return;
        }

        if (string.Equals(readiness.ErrorCode, "SchemaVersionMismatch", StringComparison.Ordinal))
        {
            errors.Add(
                $"Branch database schema version must be {_databaseReadiness.ExpectedSchemaVersion}; " +
                $"actual version is " +
                $"{readiness.ActualSchemaVersion?.ToString(CultureInfo.InvariantCulture) ?? "unknown"}.");
            return;
        }

        if (string.Equals(readiness.ErrorCode, "RequiredPrintTablesMissing", StringComparison.Ordinal))
        {
            errors.Add(
                $"Branch database is missing required print tables: " +
                $"{string.Join(", ", readiness.MissingTables)}.");
            return;
        }

        if (string.Equals(readiness.ErrorCode, "UncheckpointedWalPresent", StringComparison.Ordinal))
        {
            errors.Add(
                "Branch database has an uncheckpointed WAL file and is not ready for immutable validation.");
            return;
        }

        errors.Add("Branch database could not be opened read-only for readiness validation.");
    }
}
