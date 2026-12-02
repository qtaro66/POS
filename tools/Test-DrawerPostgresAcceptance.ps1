#!/usr/bin/env pwsh
# SPDX-License-Identifier: MPL-2.0
[CmdletBinding()]
param([AllowEmptyCollection()][string[]]$Cases,[string]$PostgresBin,[switch]$ListCases,[string]$ReportPath,[switch]$SelfTest)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSScriptRoot 'DrawerPostgresAcceptance.psm1') -Force
if ($SelfTest) { & (Join-Path $PSScriptRoot 'Test-DrawerPostgresAcceptanceProtocol.ps1'); exit 0 }
$stage='Arguments'
try {
    $plan=@(if ($PSBoundParameters.ContainsKey('Cases')) { Get-DrawerPostgresCasePlan $Cases } else { Get-DrawerPostgresCasePlan })
    if ($ListCases) { $plan; return }
    $stage='PostgresBin'; $binaries=Get-DrawerPostgresBin $PostgresBin
    $repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
    $stage='Provenance'
    function Read-Git([string[]]$Arguments) {
        $run=Invoke-DrawerPostgresProcess 'git' $Arguments $repo -TimeoutSeconds 30 -CaptureOutput
        if ($run.ExitCode -ne 0 -or $run.TimedOut) { throw 'Cannot establish acceptance provenance.' }; $run.Output.Trim()
    }
    $head=Read-Git @('rev-parse','HEAD'); if ($head -cnotmatch '^[0-9a-f]{40}$') { throw 'Invalid acceptance commit.' }
    $clean=[string]::IsNullOrEmpty((Read-Git @('status','--porcelain','--untracked-files=all')))
    $ignored=Invoke-DrawerPostgresProcess 'git' @('check-ignore','.handoff/probe') $repo -TimeoutSeconds 30
    if ($ignored.ExitCode -ne 0) { throw 'Acceptance reports require ignored handoff storage.' }
    $reportRoot=Join-Path $repo '.handoff'
    $destination=if ($ReportPath) { Get-DrawerPostgresReportPath $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ReportPath) $reportRoot }
    $started=[DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'",[Globalization.CultureInfo]::InvariantCulture)
    $results=[Collections.Generic.List[object]]::new(); $state='BuildFailed'
    $stage='Build'
    $built=Invoke-DrawerPostgresProcess 'dotnet' @('build','tests/Pos.Drawer.Postgres.AcceptanceHost','--configuration','Release','--verbosity','quiet') $repo -TimeoutSeconds 180
    $hostDll=Join-Path $repo 'tests/Pos.Drawer.Postgres.AcceptanceHost/bin/Release/net10.0/Pos.Drawer.Postgres.AcceptanceHost.dll'
    if ($built.ExitCode -eq 0 -and -not $built.TimedOut -and [IO.File]::Exists($hostDll)) {
        $state='Running'
        foreach ($case in $plan) {
            $stage='CaseExecution'; $watch=[Diagnostics.Stopwatch]::StartNew()
            $run=Invoke-DrawerPostgresProcess 'dotnet' @($hostDll,'--case',$case,'--postgres-bin',$binaries) $repo -TimeoutSeconds 180 -CaptureOutput
            $watch.Stop()
            $result=ConvertTo-DrawerPostgresCaseResult $case $run.ExitCode $run.Output $watch.Elapsed.TotalSeconds $run.TimedOut
            $results.Add($result); Write-Host "PostgreSQL drawer ${case}: $($result.State) ($($result.Phase))"
            if ($result.State -cne 'Passed') { $state='StoppedOnFailure'; break }
        }
        if ($results.Count -eq $plan.Count -and -not @($results | Where-Object State -cne 'Passed').Count) { $state='Completed' }
    }
    $stage='Provenance'
    if ((Read-Git @('rev-parse','HEAD')) -cne $head -or ($clean -and -not [string]::IsNullOrEmpty((Read-Git @('status','--porcelain','--untracked-files=all'))))) { throw 'Acceptance provenance changed during execution.' }
    $passed=@($results | Where-Object State -ceq 'Passed').Count
    $report=[pscustomobject]@{ SchemaVersion=1; Suite='DrawerPostgres'; State=$state; Commit=$head; WorkingTreeClean=$clean;
        StartedUtc=$started; UpdatedUtc=[DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'",[Globalization.CultureInfo]::InvariantCulture);
        PlannedCases=@($plan); Selected=$plan.Count; Attempted=$results.Count; Passed=$passed; Failed=$results.Count-$passed; Cases=@($results.ToArray()) }
    $stage='ReportProtocol'; Assert-DrawerPostgresReport $report
    $stage='ReportWrite'; if ($destination) { Write-DrawerPostgresReport $destination $report $reportRoot }
    Write-Host "PostgreSQL drawer acceptance: $passed/$($plan.Count) passed (real PostgreSQL required; hardware excluded)."
    if ($state -cne 'Completed') { exit 1 }
} catch {
    Write-Host "PostgreSQL drawer acceptance failed ($stage); raw native diagnostics were not published."
    exit 1
}
