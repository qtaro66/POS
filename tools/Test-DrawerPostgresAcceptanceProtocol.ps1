#!/usr/bin/env pwsh
# SPDX-License-Identifier: MPL-2.0
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSScriptRoot 'DrawerPostgresAcceptance.psm1') -Force
$count=0
function Check([scriptblock]$Action) { try { & $Action } catch { throw "PostgreSQL protocol self-test $($script:count+1) failed." }; $script:count++ }
function Equal($Expected,$Actual) { if (($Expected | ConvertTo-Json -Depth 10 -Compress) -cne ($Actual | ConvertTo-Json -Depth 10 -Compress)) { throw 'PostgreSQL protocol self-test equality failed.' } }
function Reject([scriptblock]$Action) { $rejected=$false; try { & $Action | Out-Null } catch { $rejected=$true }; if (-not $rejected) { throw 'Expected PostgreSQL protocol rejection.' } }
function Fixture([string]$Case='MigrationReadiness',[string]$State='Passed',[string]$Phase='Completed') {
    $tls=(Get-DrawerPostgresCaseSpec $Case).RealLoopbackTls
    'DRAWER_POSTGRES_RESULT_JSON: '+([ordered]@{ Case=$Case; State=$State; Phase=$Phase; ServerVersion=if ($State -ceq 'Passed') { '17.12' } else { $null };
        RealPostgres=($State -ceq 'Passed'); RealLoopbackTls=($State -ceq 'Passed' -and $tls); HardwareFree=($State -ceq 'Passed') } | ConvertTo-Json -Compress)
}
function PassingReport([string[]]$Plan=@('MigrationReadiness')) {
    [pscustomobject]@{ SchemaVersion=1; Suite='DrawerPostgres'; State='Completed'; Commit=('a'*40); WorkingTreeClean=$true;
        StartedUtc='2026-12-01T01:00:00Z'; UpdatedUtc='2026-12-01T01:00:01Z'; PlannedCases=@($Plan); Selected=$Plan.Count; Attempted=$Plan.Count;
        Passed=$Plan.Count; Failed=0; Cases=@($Plan | ForEach-Object { ConvertTo-DrawerPostgresCaseResult $_ 0 (Fixture $_) 1 }) }
}
$root=Join-Path ([IO.Path]::GetTempPath()) ('drawer-postgres-protocol-'+[Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($root)
try {
    $expectedPlan=@('MigrationReadiness','ImmutableEvidence','ConcurrentIdempotency','PostgresRestart',
        'LostAcknowledgementRestart','ReadinessRecovery','ConflictRetention','PhysicalUnknownDelivered',
        'MissingCertificate','UnregisteredCertificate','DisabledCertificate','DuplicateCertificate','BranchMismatch',
        'HttpRejected','RedirectRejected','WrongAcknowledgementBranch','WrongAcknowledgementHash',
        'ExpiredLeaseRecovery','CancelledPublicationRecovery',
        'TransactionRollbackRecovery','ConcurrentConflictRetention','ConcurrentBranches','CrossBranchConflictIsolation',
        'DatabaseOutageRecovery','DatabaseRestartAfterLostAcknowledgement','CrossBranchReplayRejected',
        'RuntimeRoleReadiness','RuntimeRoleDuplicateConflict','RuntimeRoleMutationDenied','RuntimeRoleSchemaDenied',
        'RuntimeRoleDelivery','RuntimeRoleRestartReplay','RuntimeRoleInsertPermissionRecovery','RuntimeRoleReadPermissionRecovery')
    $nonTlsCases=@('MigrationReadiness','ImmutableEvidence','ConcurrentIdempotency','PostgresRestart','HttpRejected',
        'TransactionRollbackRecovery','ConcurrentConflictRetention','ConcurrentBranches','CrossBranchConflictIsolation',
        'RuntimeRoleReadiness','RuntimeRoleDuplicateConflict','RuntimeRoleMutationDenied','RuntimeRoleSchemaDenied')
    Check { Equal 34 @(Get-DrawerPostgresCasePlan).Count }
    Check { Equal $expectedPlan @(Get-DrawerPostgresCasePlan) }
    Check { Equal $nonTlsCases @($expectedPlan | Where-Object { -not (Get-DrawerPostgresCaseSpec $_).RealLoopbackTls }) }
    Check { Equal 21 @($expectedPlan | Where-Object { (Get-DrawerPostgresCaseSpec $_).RealLoopbackTls }).Count }
    Check { Equal $expectedPlan[0..18] @(Get-DrawerPostgresCasePlan $expectedPlan[0..18]) }
    Check { Equal $expectedPlan[0..25] @(Get-DrawerPostgresCasePlan $expectedPlan[0..25]) }
    Check { Equal @('RuntimeRoleReadPermissionRecovery','RuntimeRoleSchemaDenied') @(Get-DrawerPostgresCasePlan @('RuntimeRoleReadPermissionRecovery','RuntimeRoleSchemaDenied')) }
    Check { Reject { Get-DrawerPostgresCasePlan @('RuntimeRoleDelivery','RuntimeRoleDelivery') } }
    Check { Reject { Get-DrawerPostgresCasePlan @('runtimerolereadiness') } }
    Check { Equal @('CrossBranchReplayRejected','ConcurrentBranches','DatabaseOutageRecovery') @(Get-DrawerPostgresCasePlan @('CrossBranchReplayRejected','ConcurrentBranches','DatabaseOutageRecovery')) }
    Check { Reject { Get-DrawerPostgresCasePlan @('DatabaseOutageRecovery','DatabaseOutageRecovery') } }
    Check { Reject { Get-DrawerPostgresCasePlan @('crossbranchreplayrejected') } }
    Check { Reject { Get-DrawerPostgresCasePlan @('CrossBranchReplayRejected|Other') } }
    Check { Equal 1 @(Get-DrawerPostgresCasePlan @('MigrationReadiness')).Count }
    Check { Equal @('PhysicalUnknownDelivered','PostgresRestart') @(Get-DrawerPostgresCasePlan @('PhysicalUnknownDelivered','PostgresRestart')) }
    Check { Equal @('CancelledPublicationRecovery','HttpRejected','MissingCertificate') @(Get-DrawerPostgresCasePlan @('CancelledPublicationRecovery','HttpRejected','MissingCertificate')) }
    Check { Reject { Get-DrawerPostgresCasePlan @('httprejected') } }
    Check { Reject { Get-DrawerPostgresCasePlan @() } }
    Check { Reject { Get-DrawerPostgresCasePlan @('MigrationReadiness','MigrationReadiness') } }
    Check { Reject { Get-DrawerPostgresCasePlan @('migrationReadiness') } }
    Check { Reject { Get-DrawerPostgresCasePlan @('Unknown') } }
    Check { Reject { Get-DrawerPostgresCasePlan @('MigrationReadiness|Anything') } }
    Check { Reject { Get-DrawerPostgresBin '' } }
    Check { Reject { Get-DrawerPostgresBin '.' } }
    Check { Reject { Get-DrawerPostgresBin (Join-Path $root 'missing') } }
    Check { Reject { Get-DrawerPostgresBin $root } }
    Check {
        $bin=Join-Path $root 'dummy binaries'; [void][IO.Directory]::CreateDirectory($bin)
        foreach ($name in @('initdb','postgres','pg_ctl')) { [IO.File]::WriteAllText((Join-Path $bin ($name+$(if ($IsWindows) { '.exe' } else { '' }))),'protocol fixture only') }
        Equal ([IO.Path]::GetFullPath($bin)) (Get-DrawerPostgresBin $bin)
    }
    foreach ($case in @(Get-DrawerPostgresCasePlan)) {
        Check { $r=ConvertTo-DrawerPostgresCaseResult $case 0 (Fixture $case) 1; Equal 'Passed' $r.State; Equal '17.12' $r.ServerVersion; Equal $true $r.RealPostgres; Equal (Get-DrawerPostgresCaseSpec $case).RealLoopbackTls $r.RealLoopbackTls }
    }
    Check { $r=ConvertTo-DrawerPostgresCaseResult MigrationReadiness 17 (Fixture) 1; Equal 'Failed' $r.State; Equal 'NativeFailure' $r.Phase; Equal $false $r.RealPostgres }
    Check { Equal 'Timeout' (ConvertTo-DrawerPostgresCaseResult MigrationReadiness 0 (Fixture) 1 $true).Phase }
    Check { $r=ConvertTo-DrawerPostgresCaseResult MigrationReadiness 1 (Fixture MigrationReadiness Failed Execution) 1; Equal 'Failed' $r.State; Equal 'Execution' $r.Phase; Equal $true $r.EvidenceVerified }
    Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult MigrationReadiness 0 (Fixture MigrationReadiness Failed Execution) 1).State }
    foreach ($raw in @('', ' ', 'raw native private diagnostics', '{bad', 'DRAWER_POSTGRES_RESULT_JSON: null',
        ((Fixture)+"`n"+(Fixture)), ("raw private data`n"+(Fixture)), ((Fixture)+"`nraw private data"),
        ((Fixture)+'{}'), ((Fixture).Replace('"Case":','"Case":"MigrationReadiness","Case":')),
        ((Fixture).Replace('"Case":','"case":')), ((Fixture).Replace('"State":"Passed"','"State":"Skipped"')),
        ((Fixture).Replace('"Phase":"Completed"','"Phase":"private-path"')),
        ((Fixture).Replace('"ServerVersion":"17.12"','"ServerVersion":"18.1"')),
        ((Fixture).Replace('"ServerVersion":"17.12"','"ServerVersion":"17.012"')),
        ((Fixture).Replace('"ServerVersion":"17.12"','"ServerVersion":"17.12\nprivate"')),
        ((Fixture).Replace('"ServerVersion":"17.12"','"ServerVersion":null')),
        ((Fixture).Replace('"RealPostgres":true','"RealPostgres":"true"')),
        ((Fixture).Replace('"RealPostgres":true','"RealPostgres":false')),
        ((Fixture).Replace('"RealLoopbackTls":false','"RealLoopbackTls":true')),
        ((Fixture).Replace('"HardwareFree":true','"HardwareFree":false')),
        ((Fixture).Replace('"HardwareFree":true','"RawOutput":"private","HardwareFree":true')),
        ('x'*16385))) {
        Check { $r=ConvertTo-DrawerPostgresCaseResult MigrationReadiness 0 $raw 1; Equal 'Failed' $r.State; Equal $false $r.RealPostgres; if (($r | ConvertTo-Json -Compress).Contains('private')) { throw 'Raw diagnostics escaped.' } }
    }
    Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult MigrationReadiness 0 (Fixture PostgresRestart) 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult LostAcknowledgementRestart 0 ((Fixture LostAcknowledgementRestart).Replace('"RealLoopbackTls":true','"RealLoopbackTls":false')) 1).State }
    Check { $r=ConvertTo-DrawerPostgresCaseResult HttpRejected 0 (Fixture HttpRejected) 1; Equal 'Passed' $r.State; Equal $false $r.RealLoopbackTls; Equal $true $r.RealPostgres }
    Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult HttpRejected 0 ((Fixture HttpRejected).Replace('"RealLoopbackTls":false','"RealLoopbackTls":true')) 1).State }
    foreach ($case in @('MissingCertificate','UnregisteredCertificate','DisabledCertificate','DuplicateCertificate','BranchMismatch',
        'RedirectRejected','WrongAcknowledgementBranch','WrongAcknowledgementHash','ExpiredLeaseRecovery','CancelledPublicationRecovery')) {
        Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult $case 0 ((Fixture $case).Replace('"RealLoopbackTls":true','"RealLoopbackTls":false')) 1).State }
    }
    Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult MissingCertificate 0 ((Fixture MissingCertificate).Replace('"RealLoopbackTls":true,','')) 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult HttpRejected 0 ((Fixture HttpRejected).Replace('"RealPostgres":true','"RealPostgres":false')) 1).State }
    foreach ($case in @('TransactionRollbackRecovery','ConcurrentConflictRetention','ConcurrentBranches','CrossBranchConflictIsolation')) {
        Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult $case 0 ((Fixture $case).Replace('"RealLoopbackTls":false','"RealLoopbackTls":true')) 1).State }
        Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult $case 0 ((Fixture $case).Replace('"RealPostgres":true','"RealPostgres":false')) 1).State }
    }
    foreach ($case in @('DatabaseOutageRecovery','DatabaseRestartAfterLostAcknowledgement','CrossBranchReplayRejected')) {
        Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult $case 0 ((Fixture $case).Replace('"RealLoopbackTls":true','"RealLoopbackTls":false')) 1).State }
        Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult $case 0 ((Fixture $case).Replace('"RealPostgres":true','"RealPostgres":false')) 1).State }
    }
    Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult DatabaseOutageRecovery 0 ((Fixture DatabaseOutageRecovery).Replace('"RealLoopbackTls":true,','')) 1).State }
    foreach ($case in @('RuntimeRoleReadiness','RuntimeRoleDuplicateConflict','RuntimeRoleMutationDenied','RuntimeRoleSchemaDenied')) {
        Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult $case 0 ((Fixture $case).Replace('"RealLoopbackTls":false','"RealLoopbackTls":true')) 1).State }
        Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult $case 0 ((Fixture $case).Replace('"RealPostgres":true','"RealPostgres":false')) 1).State }
    }
    foreach ($case in @('RuntimeRoleDelivery','RuntimeRoleRestartReplay','RuntimeRoleInsertPermissionRecovery','RuntimeRoleReadPermissionRecovery')) {
        Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult $case 0 ((Fixture $case).Replace('"RealLoopbackTls":true','"RealLoopbackTls":false')) 1).State }
        Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult $case 0 ((Fixture $case).Replace('"RealPostgres":true','"RealPostgres":false')) 1).State }
    }
    Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult RuntimeRoleReadiness 0 ((Fixture RuntimeRoleReadiness).Replace('"RealPostgres":true','"RealPostgres":"true"')) 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult RuntimeRoleDelivery 0 ((Fixture RuntimeRoleDelivery).Replace('"RealLoopbackTls":true,','')) 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult RuntimeRoleSchemaDenied 0 ((Fixture RuntimeRoleSchemaDenied).Replace('"RealPostgres":true,','')) 1).State }
    Check { Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult MigrationReadiness 0 (Fixture) ([double]::NaN)).State }
    Check { Assert-DrawerPostgresReport (PassingReport) }
    Check { Assert-DrawerPostgresReport (PassingReport $expectedPlan[0..7]) }
    Check { $report=PassingReport $expectedPlan[0..18]; Assert-DrawerPostgresReport $report; Equal 19 $report.Passed; Equal 14 @($report.Cases | Where-Object RealLoopbackTls -eq $true).Count }
    Check { $report=PassingReport $expectedPlan[0..25]; Assert-DrawerPostgresReport $report; Equal 26 $report.Passed; Equal 17 @($report.Cases | Where-Object RealLoopbackTls -eq $true).Count }
    Check {
        $report=PassingReport $expectedPlan; Assert-DrawerPostgresReport $report
        Equal 34 $report.Passed; Equal 34 @($report.Cases | Where-Object RealPostgres -eq $true).Count
        Equal 21 @($report.Cases | Where-Object RealLoopbackTls -eq $true).Count
        Equal 13 @($report.Cases | Where-Object RealLoopbackTls -eq $false).Count
    }
    Check { $report=PassingReport $expectedPlan; $report.Cases[13].RealLoopbackTls=$true; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases[8].RealLoopbackTls=$false; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases[18].RealPostgres=$false; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases=$report.Cases[0..17]; $report.Attempted=18; $report.Passed=18; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases[8].Case='UnregisteredCertificate'; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases[19].RealLoopbackTls=$true; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases[23].RealLoopbackTls=$false; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases[25].RealPostgres=$false; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases=$report.Cases[0..24]; $report.Attempted=25; $report.Passed=25; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases[20].Case='ConcurrentBranches'; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases[26].RealLoopbackTls=$true; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases[30].RealLoopbackTls=$false; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases[33].RealPostgres=$false; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases=$report.Cases[0..32]; $report.Attempted=33; $report.Passed=33; Reject { Assert-DrawerPostgresReport $report } }
    Check { $report=PassingReport $expectedPlan; $report.Cases[31].Case='RuntimeRoleDelivery'; Reject { Assert-DrawerPostgresReport $report } }
    foreach ($fault in @('totals','commit','date','timeorder','rawfield','casephase','version','flags','duration','native','plan','tls')) {
        Check {
            $r=PassingReport
            switch ($fault) {
                totals { $r.Passed=0 } commit { $r.Commit='invalid' } date { $r.StartedUtc='2026-12-01T01:00:00+00:00' }
                timeorder { $r.UpdatedUtc='2026-12-01T00:00:00Z' } rawfield { $r | Add-Member -NotePropertyName RawOutput -NotePropertyValue 'private' }
                casephase { $r.Cases[0].Phase='Execution' } version { $r.Cases[0].ServerVersion='private' } flags { $r.Cases[0].RealPostgres=$false }
                duration { $r.Cases[0].Seconds=[double]::PositiveInfinity } native { $r.Cases[0].NativeExitCode=1 }
                plan { $r.PlannedCases=@('MigrationReadiness','MigrationReadiness'); $r.Selected=2 } tls { $r.Cases[0].RealLoopbackTls=$true }
            }
            Reject { Assert-DrawerPostgresReport $r }
        }
    }
    Check { $r=PassingReport; $r.State='BuildFailed'; $r.Attempted=0; $r.Passed=0; $r.Cases=@(); Assert-DrawerPostgresReport $r }
    Check { Reject { Get-DrawerPostgresReportPath (Join-Path $root '../outside.json') $root } }
    Check { Reject { Get-DrawerPostgresReportPath (Join-Path $root 'raw.log') $root } }
    Check { Reject { Get-DrawerPostgresReportPath (Join-Path $root 'CON.json') $root } }
    Check { Reject { Get-DrawerPostgresReportPath $root $root } }
    Check {
        $path=Get-DrawerPostgresReportPath (Join-Path $root 'nested/result.json') $root
        Write-DrawerPostgresReport $path (PassingReport) $root
        Assert-DrawerPostgresReport (Read-DrawerPostgresReport $path)
        $bytes=[IO.File]::ReadAllBytes($path); if ($bytes[0] -eq 239 -or $bytes -contains 13) { throw 'Invalid report encoding.' }
        $saved=[IO.File]::ReadAllText($path); Reject { Write-DrawerPostgresReport $path (PassingReport) $root }
        Equal $saved ([IO.File]::ReadAllText($path)); Reject { Get-DrawerPostgresReportPath $path $root }
    }
    Check {
        $path=Get-DrawerPostgresReportPath (Join-Path $root 'mixed-security-recovery.json') $root
        Write-DrawerPostgresReport $path (PassingReport $expectedPlan) $root
        $saved=Read-DrawerPostgresReport $path
        Equal $expectedPlan @($saved.PlannedCases); Equal 34 $saved.Passed
        Equal 21 @($saved.Cases | Where-Object RealLoopbackTls -eq $true).Count
        Equal $false $saved.Cases[13].RealLoopbackTls
        Equal $false $saved.Cases[19].RealLoopbackTls; Equal $true $saved.Cases[23].RealLoopbackTls
        Equal $false $saved.Cases[26].RealLoopbackTls; Equal $true $saved.Cases[30].RealLoopbackTls
    }
    Check { [IO.File]::WriteAllText((Join-Path $root 'file-parent'),'x'); Reject { Get-DrawerPostgresReportPath (Join-Path $root 'file-parent/result.json') $root } }
    Check {
        $path=Join-Path $root 'duplicate.json'; $json=(PassingReport | ConvertTo-Json -Depth 8 -Compress).Replace('"Suite":','"Suite":"DrawerPostgres","Suite":')
        [IO.File]::WriteAllText($path,$json,[Text.UTF8Encoding]::new($false)); Reject { Read-DrawerPostgresReport $path }
    }
    Check {
        $path=Join-Path $root 'bad-encoding.json'; [IO.File]::WriteAllBytes($path,[byte[]](255,254,128)); Reject { Read-DrawerPostgresReport $path }
    }
    Check {
        $stub=Join-Path $root 'host stub with spaces.ps1'
        [IO.File]::WriteAllText($stub,'param([string]$Protocol,[int]$Code) [Console]::Out.WriteLine($Protocol); exit $Code',[Text.UTF8Encoding]::new($false))
        $run=Invoke-DrawerPostgresProcess ([Environment]::ProcessPath) @('-NoProfile','-NonInteractive','-File',$stub,(Fixture),'0') $root -CaptureOutput
        Equal 'Passed' (ConvertTo-DrawerPostgresCaseResult MigrationReadiness $run.ExitCode $run.Output 1).State
        $bad=Invoke-DrawerPostgresProcess ([Environment]::ProcessPath) @('-NoProfile','-NonInteractive','-File',$stub,'raw private diagnostics','0') $root -CaptureOutput
        Equal 'Failed' (ConvertTo-DrawerPostgresCaseResult MigrationReadiness $bad.ExitCode $bad.Output 1).State
        $failed=Invoke-DrawerPostgresProcess ([Environment]::ProcessPath) @('-NoProfile','-NonInteractive','-File',$stub,(Fixture),'17') $root -CaptureOutput
        Equal 'NativeFailure' (ConvertTo-DrawerPostgresCaseResult MigrationReadiness $failed.ExitCode $failed.Output 1).Phase
    }
    Check { $run=Invoke-DrawerPostgresProcess ([Environment]::ProcessPath) @('-NoProfile','-NonInteractive','-Command',"Write-Output 'private native diagnostics'; exit 17") $root; Equal 17 $run.ExitCode; Equal $null $run.Output }
    Check { $run=Invoke-DrawerPostgresProcess ([Environment]::ProcessPath) @('-NoProfile','-NonInteractive','-Command','Start-Sleep -Seconds 10') $root -TimeoutSeconds 1; Equal $true $run.TimedOut }
    Check {
        $wrapper=Join-Path $PSScriptRoot 'Test-DrawerPostgresAcceptance.ps1'
        $run=Invoke-DrawerPostgresProcess ([Environment]::ProcessPath) @('-NoProfile','-NonInteractive','-File',$wrapper,'-PostgresBin',(Join-Path $root 'missing bin')) $root -CaptureOutput
        Equal 1 $run.ExitCode
        if ($run.Output.Contains($root) -or -not $run.Output.Contains('failed (PostgresBin)')) { throw 'Missing PostgreSQL did not fail safely.' }
    }
    Write-Host "PostgreSQL drawer acceptance protocol: $count/$count passed"
} finally {
    $full=[IO.Path]::GetFullPath($root); $temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)
    if ([IO.Path]::GetDirectoryName($full) -ne $temp -or [IO.Path]::GetFileName($full) -cnotmatch '^drawer-postgres-protocol-[0-9a-f]{32}$' -or
        ((Get-Item -LiteralPath $full -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe protocol self-test cleanup target.' }
    Remove-Item -LiteralPath $full -Recurse -Force
}
