#!/usr/bin/env pwsh
# SPDX-License-Identifier: MPL-2.0
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSScriptRoot 'DrawerSecureAcceptance.psm1') -Force
$count=0
function Check([scriptblock]$Action) { try { & $Action } catch { throw "Secure protocol self-test $($script:count+1) failed." }; $script:count++ }
function Equal($Expected,$Actual) { if (($Expected | ConvertTo-Json -Depth 10 -Compress) -cne ($Actual | ConvertTo-Json -Depth 10 -Compress)) { throw 'Secure protocol self-test equality failed.' } }
function Reject([scriptblock]$Action) { $rejected=$false; try { & $Action | Out-Null } catch { $rejected=$true }; if (-not $rejected) { throw 'Expected secure protocol rejection.' } }
function Fixture([string]$Case='LostAcknowledgementRestart',[string]$Outcome='Passed') {
    $spec=Get-DrawerSecureCaseSpec $Case
    $name=[Security.SecurityElement]::Escape($spec.FullyQualifiedMethod+'(scenario: "'+$Case+'")')
    $passed=if ($Outcome -ceq 'Passed') { 1 } else { 0 }; $failed=if ($Outcome -ceq 'Failed') { 1 } else { 0 }
    $skipped=if ($Outcome -ceq 'NotExecuted') { 1 } else { 0 }; $executed=$passed+$failed
    $summary=if ($Outcome -ceq 'Passed') { 'Completed' } else { 'Failed' }
    return "<TestRun xmlns='http://microsoft.com/schemas/VisualStudio/TeamTest/2010'><Results><UnitTestResult testId='11111111-1111-4111-8111-111111111111' testName='$name' outcome='$Outcome'><Output><StdOut>fixture-pin=111111 private-certificate-path</StdOut></Output></UnitTestResult></Results><TestDefinitions><UnitTest id='11111111-1111-4111-8111-111111111111' name='$name'><TestMethod className='$($spec.Class)' name='$($spec.Method)' /></UnitTest></TestDefinitions><ResultSummary outcome='$summary'><Counters total='1' executed='$executed' passed='$passed' failed='$failed' notExecuted='$skipped' error='0' /></ResultSummary></TestRun>"
}
function PassingReport {
    [pscustomobject]@{ SchemaVersion=1; Suite='DrawerSecure'; State='Completed'; Commit=('a'*40); WorkingTreeClean=$true;
        StartedUtc='2026-12-01T01:00:00Z'; UpdatedUtc='2026-12-01T01:00:01Z'; PlannedCases=@('LostAcknowledgementRestart');
        Selected=1; Attempted=1; Passed=1; Failed=0; Cases=@((ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 (Fixture) 1)) }
}
$root=Join-Path ([IO.Path]::GetTempPath()) ('drawer-secure-protocol-'+[Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
try {
    Check { Equal 13 @(Get-DrawerSecureCasePlan).Count }
    Check { Equal @('HttpRejected','LostAcknowledgementRestart') @(Get-DrawerSecureCasePlan @('HttpRejected','LostAcknowledgementRestart')) }
    Check { Reject { Get-DrawerSecureCasePlan @() } }
    Check { Reject { Get-DrawerSecureCasePlan @('LostAcknowledgementRestart','LostAcknowledgementRestart') } }
    Check { Reject { Get-DrawerSecureCasePlan @('lostAcknowledgementRestart') } }
    Check { Reject { Get-DrawerSecureCasePlan @('HttpRejected','Unknown') } }
    Check { Reject { Get-DrawerSecureCasePlan @('HttpRejected|Name~Other') } }
    Check { $spec=Get-DrawerSecureCaseSpec HttpRejected; if (-not $spec.Filter.Contains('Category!=Hardware') -or -not $spec.Filter.Contains('AcceptanceSuite=DrawerSecure')) { throw 'Unbounded test filter.' } }
    Check { Equal 'Passed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 (Fixture) 1).State }
    Check { $value=ConvertTo-DrawerSecureCaseResult HttpRejected 0 (Fixture HttpRejected) 1; Equal 'Passed' $value.State; Equal $false $value.RealLoopbackTls; Equal $true $value.LoopbackOnly }
    Check { Equal 'Failed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 17 (Fixture) 1).State }
    Check { Equal 'Timeout' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 (Fixture) 1 $true).Phase }
    Check { Equal 'Failed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 '' 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 '<invalid' 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 ((Fixture).Replace("total='1'","total='0'")) 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 (Fixture LostAcknowledgementRestart NotExecuted) 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 (Fixture LostAcknowledgementRestart Failed) 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 (Fixture ReadinessRecovery) 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 ((Fixture).Replace('ManualDrawerSecureDeliveryTests','ForeignTests')) 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 ((Fixture).Replace("error='0'","error='1'")) 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 ((Fixture).Replace("outcome='Completed'","outcome='Failed'")) 1).State }
    Check { $value=ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 (Fixture) 1; if (($value | ConvertTo-Json -Compress).Contains('fixture-pin') -or ($value | ConvertTo-Json -Compress).Contains('certificate-path')) { throw 'Private output was projected.' } }
    Check { Equal 'Failed' (ConvertTo-DrawerSecureCaseResult LostAcknowledgementRestart 0 ('<!DOCTYPE TestRun [<!ENTITY x SYSTEM "file:///private">]>'+(Fixture)) 1).State }
    Check { Assert-DrawerSecureReport (PassingReport) }
    Check { $r=PassingReport; $r.Passed=0; Reject { Assert-DrawerSecureReport $r } }
    Check { $r=PassingReport; $r.Commit='invalid'; Reject { Assert-DrawerSecureReport $r } }
    Check { $r=PassingReport; $r.StartedUtc='2026-12-01T01:00:00+00:00'; Reject { Assert-DrawerSecureReport $r } }
    Check { $r=PassingReport; $r.UpdatedUtc='2026-12-01T00:00:00Z'; Reject { Assert-DrawerSecureReport $r } }
    Check { $r=PassingReport; $r | Add-Member -NotePropertyName RawOutput -NotePropertyValue 'private'; Reject { Assert-DrawerSecureReport $r } }
    Check { $r=PassingReport; $r.Cases[0].Tests=0; Reject { Assert-DrawerSecureReport $r } }
    Check { $r=PassingReport; $r.Cases[0].Seconds=[double]::NaN; Reject { Assert-DrawerSecureReport $r } }
    Check { $r=PassingReport; $r.Cases[0].RealLoopbackTls=$false; Reject { Assert-DrawerSecureReport $r } }
    Check { $r=PassingReport; $r.State='BuildFailed'; $r.Attempted=0; $r.Passed=0; $r.Cases=@(); Assert-DrawerSecureReport $r }
    Check { Reject { Get-DrawerSecureReportPath (Join-Path $root '../outside.json') $root } }
    Check { Reject { Get-DrawerSecureReportPath (Join-Path $root 'raw.trx') $root } }
    Check { Reject { Get-DrawerSecureReportPath (Join-Path $root 'CON.json') $root } }
    Check { Reject { Get-DrawerSecureReportPath $root $root } }
    Check { $path=Get-DrawerSecureReportPath (Join-Path $root 'nested/result.json') $root; Write-DrawerSecureReport $path (PassingReport); Assert-DrawerSecureReport (Get-Content -LiteralPath $path -Raw | ConvertFrom-Json -DateKind String); $bytes=[IO.File]::ReadAllBytes($path); if ($bytes[0] -eq 239 -or $bytes -contains 13) { throw 'Invalid report encoding.' }; Reject { Write-DrawerSecureReport $path (PassingReport) }; Reject { Get-DrawerSecureReportPath $path $root } }
    Check { [IO.File]::WriteAllText((Join-Path $root 'file-parent'),'x'); Reject { Get-DrawerSecureReportPath (Join-Path $root 'file-parent/result.json') $root } }
    Check { $run=Invoke-DrawerSecureProcess ([Environment]::ProcessPath) @('-NoProfile','-NonInteractive','-Command',"Write-Output 'private-fixture-output'; exit 17") $root; Equal 17 $run.ExitCode; Equal $null $run.Output }
    Check { $run=Invoke-DrawerSecureProcess ([Environment]::ProcessPath) @('-NoProfile','-NonInteractive','-Command',"Write-Output 'argument with spaces'; exit 0") $root -CaptureOutput; Equal 0 $run.ExitCode; Equal 'argument with spaces' $run.Output.Trim() }
    Check { $run=Invoke-DrawerSecureProcess ([Environment]::ProcessPath) @('-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 10') $root -TimeoutSeconds 1; Equal $true $run.TimedOut }
    Write-Host "Secure drawer acceptance protocol: $count/$count passed"
} finally {
    $full=[IO.Path]::GetFullPath($root); $temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
    if ([IO.Path]::GetDirectoryName($full) -ne $temp -or [IO.Path]::GetFileName($full) -cnotmatch '^drawer-secure-protocol-[0-9a-f]{32}$' -or
        ((Get-Item -LiteralPath $full -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe self-test cleanup target.' }
    Remove-Item -LiteralPath $full -Recurse -Force
}
