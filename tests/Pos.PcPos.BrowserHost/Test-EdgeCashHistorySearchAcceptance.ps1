[CmdletBinding()]
param(
    [ValidateNotNullOrEmpty()][string[]]$Suites,
    [switch]$ListCases,
    [ValidateNotNullOrEmpty()][string]$ReportPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$arguments = [Collections.Generic.List[string]]::new()
if ($PSBoundParameters.ContainsKey('Suites')) {
    if (-not $Suites.Count) { throw 'Select at least one canonical suite.' }
    foreach ($suite in $Suites) { $arguments.Add('--suite'); $arguments.Add($suite) }
}
if ($ListCases) { $arguments.Add('--list') }
if ($PSBoundParameters.ContainsKey('ReportPath')) {
    $arguments.Add('--report')
    $arguments.Add($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ReportPath))
}
& node (Join-Path $PSScriptRoot 'cash-history-search-acceptance.cjs') @arguments
exit $LASTEXITCODE
