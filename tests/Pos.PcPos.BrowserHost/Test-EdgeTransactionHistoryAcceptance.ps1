[CmdletBinding()]
param(
    [ValidateNotNullOrEmpty()][string[]]$Suites,
    [switch]$ListCases,
    [ValidateNotNullOrEmpty()][string]$ReportPath,
    [ValidateNotNullOrEmpty()][string]$CheckReport
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$arguments = [Collections.Generic.List[string]]::new()
if ($PSBoundParameters.ContainsKey('CheckReport')) {
    if ($PSBoundParameters.ContainsKey('Suites') -or $PSBoundParameters.ContainsKey('ListCases') -or $PSBoundParameters.ContainsKey('ReportPath')) {
        throw 'Do not combine -CheckReport with execution or list options.'
    }
    $arguments.Add('--check-report')
    $arguments.Add($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($CheckReport))
} else {
    if ($PSBoundParameters.ContainsKey('Suites')) {
        if (-not $Suites.Count) { throw 'Select at least one canonical suite.' }
        foreach ($suite in $Suites) { $arguments.Add('--suite'); $arguments.Add($suite) }
    }
    if ($ListCases) { $arguments.Add('--list') }
    if ($PSBoundParameters.ContainsKey('ReportPath')) {
        $arguments.Add('--report')
        $arguments.Add($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ReportPath))
    }
}
& node (Join-Path $PSScriptRoot 'transaction-history-acceptance.cjs') @arguments
exit $LASTEXITCODE
