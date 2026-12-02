# SPDX-License-Identifier: MPL-2.0
Set-StrictMode -Version Latest
Import-Module (Join-Path $PSScriptRoot 'DrawerSecureAcceptance.psm1') -Force
$script:StorageCases=@('MigrationReadiness','ImmutableEvidence','ConcurrentIdempotency','PostgresRestart')
$script:DeliveryCases=@('LostAcknowledgementRestart','ReadinessRecovery','ConflictRetention','PhysicalUnknownDelivered')
$script:SecurityCases=@('MissingCertificate','UnregisteredCertificate','DisabledCertificate','DuplicateCertificate','BranchMismatch','HttpRejected','RedirectRejected','WrongAcknowledgementBranch','WrongAcknowledgementHash')
$script:HttpCases=@('HttpRejected')
$script:LeaseCases=@('ExpiredLeaseRecovery','CancelledPublicationRecovery')
$script:IsolationCases=@('TransactionRollbackRecovery','ConcurrentConflictRetention','ConcurrentBranches','CrossBranchConflictIsolation')
$script:ResilienceCases=@('DatabaseOutageRecovery','DatabaseRestartAfterLostAcknowledgement','CrossBranchReplayRejected')
$script:RuntimeStorageCases=@('RuntimeRoleReadiness','RuntimeRoleDuplicateConflict','RuntimeRoleMutationDenied','RuntimeRoleSchemaDenied')
$script:RuntimeTlsCases=@('RuntimeRoleDelivery','RuntimeRoleRestartReplay','RuntimeRoleInsertPermissionRecovery','RuntimeRoleReadPermissionRecovery')
$script:TlsCases=$script:DeliveryCases+@($script:SecurityCases | Where-Object { $_ -cnotin $script:HttpCases })+$script:LeaseCases+$script:ResilienceCases+$script:RuntimeTlsCases
$script:Cases=$script:StorageCases+$script:DeliveryCases+$script:SecurityCases+$script:LeaseCases+$script:IsolationCases+$script:ResilienceCases+$script:RuntimeStorageCases+$script:RuntimeTlsCases
$script:HostPhases=@('Arguments','PostgresStartup','Migration','Execution','Cleanup')
$script:Prefix='DRAWER_POSTGRES_RESULT_JSON: '

function Get-DrawerPostgresCasePlan {
    param([AllowEmptyCollection()][string[]]$Cases=$script:Cases)
    if (-not $Cases -or $Cases.Count -eq 0) { throw 'Select at least one canonical PostgreSQL drawer case.' }
    $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($case in $Cases) {
        if ($case -cnotin $script:Cases -or -not $seen.Add($case)) { throw 'Select unique canonical PostgreSQL drawer cases.' }
        $case
    }
}
function Get-DrawerPostgresCaseSpec {
    param([Parameter(Mandatory)][string]$Case)
    [void]@(Get-DrawerPostgresCasePlan @($Case))
    [pscustomobject]@{ Case=$Case; RealLoopbackTls=($Case -cin $script:TlsCases) }
}
function Get-DrawerPostgresBin {
    param([AllowNull()][AllowEmptyString()][string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path) -or -not [IO.Path]::IsPathFullyQualified($Path)) { throw 'An explicit absolute PostgreSQL binary directory is required.' }
    $full=[IO.Path]::GetFullPath($Path)
    $item=Get-Item -LiteralPath $full -Force -ErrorAction Stop
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'PostgreSQL binaries require a regular directory.' }
    foreach ($name in @('initdb','postgres','pg_ctl')) {
        $file=Get-Item -LiteralPath (Join-Path $full ($name+$(if ($IsWindows) { '.exe' } else { '' }))) -Force -ErrorAction Stop
        if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Required PostgreSQL executable is unavailable.' }
    }
    $full
}
function Invoke-DrawerPostgresProcess {
    param([Parameter(Mandatory)][string]$File,[Parameter(Mandatory)][string[]]$Arguments,
        [Parameter(Mandatory)][string]$WorkingDirectory,[int]$TimeoutSeconds=180,[switch]$CaptureOutput)
    Invoke-DrawerSecureProcess -File $File -Arguments $Arguments -WorkingDirectory $WorkingDirectory -TimeoutSeconds $TimeoutSeconds -CaptureOutput:$CaptureOutput
}
function Test-DrawerPostgresVersion($Value) {
    $Value -is [string] -and $Value -cmatch '^17\.(?:0|[1-9][0-9]{0,2})$'
}
function ConvertTo-DrawerPostgresCaseResult {
    param([Parameter(Mandatory)][string]$Case,[int]$ExitCode,[AllowNull()][string]$Output,
        [double]$Seconds,[bool]$TimedOut=$false)
    $spec=Get-DrawerPostgresCaseSpec $Case
    $verified=$false; $success=$false; $phase='EvidenceRejected'; $version=$null
    try {
        if ([string]::IsNullOrEmpty($Output) -or [Text.Encoding]::UTF8.GetByteCount($Output) -gt 16384 -or
            -not [double]::IsFinite($Seconds) -or $Seconds -lt 0) { throw 'Missing bounded host evidence.' }
        $lines=@($Output -split '\r?\n' | Where-Object { $_.Length -gt 0 })
        if ($lines.Count -ne 1 -or -not $lines[0].StartsWith($script:Prefix,[StringComparison]::Ordinal)) { throw 'Expected exactly one host protocol block.' }
        $json=$lines[0].Substring($script:Prefix.Length)
        $document=[Text.Json.JsonDocument]::Parse($json)
        try {
            $root=$document.RootElement
            if ($root.ValueKind -ne [Text.Json.JsonValueKind]::Object) { throw 'Host evidence is not an object.' }
            $expected=@('Case','State','Phase','ServerVersion','RealPostgres','RealLoopbackTls','HardwareFree')
            $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
            foreach ($property in $root.EnumerateObject()) {
                if ($property.Name -cnotin $expected -or -not $seen.Add($property.Name)) { throw 'Unexpected or duplicate host field.' }
            }
            if ($seen.Count -ne $expected.Count) { throw 'Missing host fields.' }
            foreach ($field in @('Case','State','Phase')) { if ($root.GetProperty($field).ValueKind -ne [Text.Json.JsonValueKind]::String) { throw 'Invalid host text type.' } }
            foreach ($field in @('RealPostgres','RealLoopbackTls','HardwareFree')) {
                if ($root.GetProperty($field).ValueKind -notin @([Text.Json.JsonValueKind]::True,[Text.Json.JsonValueKind]::False)) { throw 'Invalid host evidence flag.' }
            }
            $name=$root.GetProperty('Case').GetString(); $state=$root.GetProperty('State').GetString(); $hostPhase=$root.GetProperty('Phase').GetString()
            if ($name -cne $Case -or $state -cnotin @('Passed','Failed') -or $hostPhase -cnotin (@('Completed')+$script:HostPhases)) { throw 'Invalid host identity or outcome.' }
            $savedVersion=$root.GetProperty('ServerVersion')
            if ($savedVersion.ValueKind -eq [Text.Json.JsonValueKind]::String) {
                $version=$savedVersion.GetString(); if (-not (Test-DrawerPostgresVersion $version)) { throw 'Invalid PostgreSQL version.' }
            } elseif ($savedVersion.ValueKind -ne [Text.Json.JsonValueKind]::Null) { throw 'Invalid PostgreSQL version type.' }
            $postgres=$root.GetProperty('RealPostgres').GetBoolean(); $tls=$root.GetProperty('RealLoopbackTls').GetBoolean(); $hardwareFree=$root.GetProperty('HardwareFree').GetBoolean()
            if ($state -ceq 'Passed') {
                if ($hostPhase -cne 'Completed' -or -not (Test-DrawerPostgresVersion $version) -or -not $postgres -or
                    $tls -ne $spec.RealLoopbackTls -or -not $hardwareFree) { throw 'Passing host lacks required real evidence.' }
                $success=$ExitCode -eq 0 -and -not $TimedOut; $phase=if ($success) { 'Completed' } else { 'NativeFailure' }
            } else {
                if ($hostPhase -ceq 'Completed' -or $postgres -or $tls -or $hardwareFree -or $ExitCode -eq 0) { throw 'Invalid failing host evidence.' }
                $phase=$hostPhase
            }
            $verified=$true
        } finally { $document.Dispose() }
    } catch { $verified=$false; $success=$false; $phase='EvidenceRejected'; $version=$null }
    if ($TimedOut) { $success=$false; $phase='Timeout' } elseif ($ExitCode -ne 0 -and (-not $verified -or $success)) { $success=$false; $phase='NativeFailure' }
    [pscustomobject]@{ Case=$Case; State=if ($success) { 'Passed' } else { 'Failed' }; Phase=$phase; NativeExitCode=$ExitCode;
        EvidenceVerified=$verified; Seconds=if ([double]::IsFinite($Seconds) -and $Seconds -ge 0) { [double][Math]::Round($Seconds,2) } else { 0.0 };
        ServerVersion=$version; RealPostgres=$success; RealLoopbackTls=($success -and $spec.RealLoopbackTls); HardwareFree=$success }
}
function Get-DrawerPostgresReportPath {
    param([Parameter(Mandatory)][string]$Path,[Parameter(Mandatory)][string]$Root)
    Get-DrawerSecureReportPath -Path $Path -Root $Root
}
function Assert-DrawerPostgresReport {
    param([Parameter(Mandatory)]$Report)
    $expected=@('SchemaVersion','Suite','State','Commit','WorkingTreeClean','StartedUtc','UpdatedUtc','PlannedCases','Selected','Attempted','Passed','Failed','Cases')
    $names=@($Report.PSObject.Properties.Name)
    if ($names.Count -ne $expected.Count -or @($names | Where-Object { $_ -cnotin $expected }).Count -or
        $Report.SchemaVersion -ne 1 -or $Report.Suite -cne 'DrawerPostgres' -or $Report.State -cnotin @('Completed','StoppedOnFailure','BuildFailed') -or
        $Report.Commit -isnot [string] -or $Report.Commit -cnotmatch '^[0-9a-f]{40}$' -or $Report.WorkingTreeClean -isnot [bool]) { throw 'Invalid PostgreSQL report provenance or fields.' }
    foreach ($field in @('SchemaVersion','Selected','Attempted','Passed','Failed')) {
        if (($Report.$field -isnot [int] -and $Report.$field -isnot [long]) -or $Report.$field -lt 0) { throw 'Invalid report count.' }
    }
    $times=@()
    foreach ($date in @($Report.StartedUtc,$Report.UpdatedUtc)) {
        $parsed=[DateTimeOffset]::MinValue
        if ($date -isnot [string] -or -not [DateTimeOffset]::TryParseExact($date,"yyyy-MM-dd'T'HH:mm:ss'Z'",[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::AssumeUniversal,[ref]$parsed)) { throw 'Invalid UTC report timestamp.' }
        $times+=$parsed
    }
    if ($times[1] -lt $times[0] -or $Report.PlannedCases -isnot [Array] -or $Report.Cases -isnot [Array]) { throw 'Invalid report timeline or plan.' }
    $plan=@(Get-DrawerPostgresCasePlan @($Report.PlannedCases)); $passed=0
    if ($Report.Selected -ne $plan.Count -or $Report.Attempted -ne $Report.Cases.Count -or $Report.Attempted -gt $Report.Selected) { throw 'Invalid report plan counts.' }
    $caseFields=@('Case','State','Phase','NativeExitCode','EvidenceVerified','Seconds','ServerVersion','RealPostgres','RealLoopbackTls','HardwareFree')
    for ($index=0;$index -lt $Report.Attempted;$index++) {
        $case=$Report.Cases[$index]; $spec=Get-DrawerPostgresCaseSpec $plan[$index]; $fields=@($case.PSObject.Properties.Name)
        if ($fields.Count -ne $caseFields.Count -or @($fields | Where-Object { $_ -cnotin $caseFields }).Count -or
            $case.Case -cne $plan[$index] -or $case.State -cnotin @('Passed','Failed') -or
            $case.Phase -cnotin (@('Completed','EvidenceRejected','NativeFailure','Timeout','RunnerFailure')+$script:HostPhases) -or
            ($case.NativeExitCode -isnot [int] -and $case.NativeExitCode -isnot [long])) { throw 'Invalid report case identity or fields.' }
        foreach ($flag in @('EvidenceVerified','RealPostgres','RealLoopbackTls','HardwareFree')) { if ($case.$flag -isnot [bool]) { throw 'Invalid report case evidence flag.' } }
        if (($case.Seconds -isnot [double] -and $case.Seconds -isnot [int] -and $case.Seconds -isnot [long]) -or
            -not [double]::IsFinite($case.Seconds) -or $case.Seconds -lt 0 -or ($null -ne $case.ServerVersion -and -not (Test-DrawerPostgresVersion $case.ServerVersion))) { throw 'Invalid duration or PostgreSQL version.' }
        if ($case.State -ceq 'Passed') {
            if (-not $case.EvidenceVerified -or $case.NativeExitCode -ne 0 -or $case.Phase -cne 'Completed' -or
                -not $case.RealPostgres -or $case.RealLoopbackTls -ne $spec.RealLoopbackTls -or -not $case.HardwareFree -or
                -not (Test-DrawerPostgresVersion $case.ServerVersion)) { throw 'Invalid passing real PostgreSQL evidence.' }
            $passed++
        } elseif ($index -ne $Report.Attempted-1 -or $case.Phase -ceq 'Completed' -or $case.RealPostgres -or $case.RealLoopbackTls -or $case.HardwareFree) { throw 'Failure must stop and cannot claim success evidence.' }
    }
    if ($Report.Passed -ne $passed -or $Report.Failed -ne $Report.Attempted-$passed -or
        ($Report.State -ceq 'Completed' -and ($Report.Attempted -ne $Report.Selected -or $Report.Failed -ne 0)) -or
        ($Report.State -ceq 'StoppedOnFailure' -and $Report.Failed -ne 1) -or
        ($Report.State -ceq 'BuildFailed' -and $Report.Attempted -ne 0)) { throw 'Invalid PostgreSQL report totals.' }
}
function Write-DrawerPostgresReport {
    param([Parameter(Mandatory)][string]$Path,[Parameter(Mandatory)]$Report,[Parameter(Mandatory)][string]$Root)
    Assert-DrawerPostgresReport $Report
    $destination=Get-DrawerPostgresReportPath $Path $Root
    $temporary=$destination+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
    try {
        $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Report | ConvertTo-Json -Depth 8).Replace("`r`n","`n")+"`n")
        $stream=[IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try { $stream.Write($bytes); $stream.Flush($true) } finally { $stream.Dispose() }
        [IO.File]::Move($temporary,$destination,$false)
    } finally { if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) } }
}
function Read-DrawerPostgresReport {
    param([Parameter(Mandatory)][string]$Path)
    $bytes=[IO.File]::ReadAllBytes($Path)
    if ($bytes.Length -eq 0 -or $bytes.Length -gt 131072 -or $bytes -contains 13 -or
        ($bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191)) { throw 'Invalid bounded report encoding.' }
    $json=[Text.UTF8Encoding]::new($false,$true).GetString($bytes)
    function Assert-UniqueJson([Text.Json.JsonElement]$Element) {
        if ($Element.ValueKind -eq [Text.Json.JsonValueKind]::Object) {
            $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
            foreach ($property in $Element.EnumerateObject()) {
                if (-not $seen.Add($property.Name)) { throw 'Duplicate report JSON field.' }
                Assert-UniqueJson $property.Value
            }
        } elseif ($Element.ValueKind -eq [Text.Json.JsonValueKind]::Array) {
            foreach ($entry in $Element.EnumerateArray()) { Assert-UniqueJson $entry }
        }
    }
    $document=[Text.Json.JsonDocument]::Parse($json)
    try { Assert-UniqueJson $document.RootElement } finally { $document.Dispose() }
    $report=$json | ConvertFrom-Json -DateKind String
    Assert-DrawerPostgresReport $report
    $report
}
Export-ModuleMember -Function Get-DrawerPostgresCasePlan,Get-DrawerPostgresCaseSpec,Get-DrawerPostgresBin,Invoke-DrawerPostgresProcess,ConvertTo-DrawerPostgresCaseResult,Get-DrawerPostgresReportPath,Assert-DrawerPostgresReport,Write-DrawerPostgresReport,Read-DrawerPostgresReport
