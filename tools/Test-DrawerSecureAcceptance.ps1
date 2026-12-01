#!/usr/bin/env pwsh
# SPDX-License-Identifier: MPL-2.0
[CmdletBinding()]
param([AllowEmptyCollection()][string[]]$Cases, [switch]$ListCases, [string]$ReportPath, [switch]$SelfTest)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSScriptRoot 'DrawerSecureAcceptance.psm1') -Force
if ($SelfTest) { & (Join-Path $PSScriptRoot 'Test-DrawerSecureAcceptanceProtocol.ps1'); exit 0 }
$stage='Arguments'
try {
    $plan=@(if ($PSBoundParameters.ContainsKey('Cases')) { Get-DrawerSecureCasePlan $Cases } else { Get-DrawerSecureCasePlan })
    if ($ListCases) { $plan; return }
    $repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
    $stage='Provenance'
    function Read-Git([string[]]$Arguments) {
        $result=Invoke-DrawerSecureProcess 'git' $Arguments $repo -TimeoutSeconds 30 -CaptureOutput
        if ($result.ExitCode -ne 0 -or $result.TimedOut) { throw 'Cannot establish acceptance provenance.' }
        return $result.Output.Trim()
    }
    $head=Read-Git @('rev-parse','HEAD')
    if ($head -cnotmatch '^[0-9a-f]{40}$') { throw 'Invalid acceptance commit.' }
    $clean=[string]::IsNullOrEmpty((Read-Git @('status','--porcelain','--untracked-files=all')))
    $ignored=Invoke-DrawerSecureProcess 'git' @('check-ignore','.handoff/probe') $repo -TimeoutSeconds 30
    if ($ignored.ExitCode -ne 0) { throw 'Handoff report root must be ignored.' }
    $destination=if ($ReportPath) { Get-DrawerSecureReportPath $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ReportPath) (Join-Path $repo '.handoff') }
    $started=[DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'",[Globalization.CultureInfo]::InvariantCulture)
    $results=[Collections.Generic.List[object]]::new(); $state='BuildFailed'
    $tempRoot=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
    $tempName='drawer-secure-acceptance-'+[Guid]::NewGuid().ToString('N')
    $temporary=Join-Path $tempRoot $tempName
    [void][IO.Directory]::CreateDirectory($temporary)
    try {
        $stage='Build'
        $built=Invoke-DrawerSecureProcess 'dotnet' @('build','tests/Pos.Central.Api.Tests','--configuration','Release','--verbosity','quiet') $repo
        if ($built.ExitCode -eq 0 -and -not $built.TimedOut) {
            $state='Running'
            foreach ($case in $plan) {
                $stage='CaseExecution'
                $spec=Get-DrawerSecureCaseSpec $case
                $trxName=[Guid]::NewGuid().ToString('N')+'.trx'; $trxPath=Join-Path $temporary $trxName
                $watch=[Diagnostics.Stopwatch]::StartNew()
                $run=Invoke-DrawerSecureProcess 'dotnet' @('test','tests/Pos.Central.Api.Tests','--configuration','Release','--no-build',
                    '--filter',$spec.Filter,'--logger',('trx;LogFileName='+$trxName),'--results-directory',$temporary,'--verbosity','quiet') $repo
                $watch.Stop()
                $trx=if ([IO.File]::Exists($trxPath)) { [IO.File]::ReadAllText($trxPath) } else { $null }
                $result=ConvertTo-DrawerSecureCaseResult $case $run.ExitCode $trx $watch.Elapsed.TotalSeconds $run.TimedOut
                $results.Add($result)
                Write-Host "Secure drawer ${case}: $($result.State) ($($result.Phase))"
                if ($result.State -cne 'Passed') { $state='StoppedOnFailure'; break }
            }
            if ($results.Count -eq $plan.Count -and -not @($results | Where-Object State -cne 'Passed').Count) { $state='Completed' }
        }
    } finally {
        $previousStage=$stage
        $stage='CleanupPath'
        # Only the freshly generated immediate child of the OS temp root can be removed.
        $resolved=[IO.Path]::GetFullPath($temporary)
        $comparison=if ($IsWindows) { [StringComparison]::OrdinalIgnoreCase } else { [StringComparison]::Ordinal }
        if (-not [IO.Path]::GetDirectoryName($resolved).Equals($tempRoot,$comparison) -or
            [IO.Path]::GetFileName($resolved) -cnotmatch '^drawer-secure-acceptance-[0-9a-f]{32}$') { throw 'Unsafe temporary evidence target.' }
        $stage='CleanupShape'; $item=Get-Item -LiteralPath $resolved -Force
        if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Temporary evidence target is not a regular directory.' }
        $stage='CleanupDelete'; Remove-Item -LiteralPath $resolved -Recurse -Force
        $stage=$previousStage
    }
    $stage='Provenance'
    if ((Read-Git @('rev-parse','HEAD')) -cne $head -or ($clean -and -not [string]::IsNullOrEmpty((Read-Git @('status','--porcelain','--untracked-files=all'))))) {
        throw 'Acceptance source provenance changed during execution.'
    }
    $passed=@($results | Where-Object State -ceq 'Passed').Count
    $report=[pscustomobject]@{ SchemaVersion=1; Suite='DrawerSecure'; State=$state; Commit=$head; WorkingTreeClean=$clean;
        StartedUtc=$started; UpdatedUtc=[DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'",[Globalization.CultureInfo]::InvariantCulture);
        PlannedCases=@($plan); Selected=$plan.Count; Attempted=$results.Count; Passed=$passed; Failed=$results.Count-$passed; Cases=@($results.ToArray()) }
    $stage='ReportProtocol'; Assert-DrawerSecureReport $report
    $stage='ReportWrite'; if ($destination) { Write-DrawerSecureReport $destination $report }
    Write-Host "Secure drawer acceptance: $passed/$($plan.Count) passed (controlled PostgreSQL session; no hardware)."
    if ($state -cne 'Completed') { exit 1 }
} catch {
    Write-Host "Secure drawer acceptance failed ($stage); raw process and temporary test diagnostics were not published."
    exit 1
}
