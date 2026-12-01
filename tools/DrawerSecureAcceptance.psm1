Set-StrictMode -Version Latest
$script:DeliveryClass = 'Pos.Central.Api.Tests.ManualDrawerSecureDeliveryTests'
$script:DeliveryMethod = 'Delivery_recovers_securely_without_physical_side_effects'
$script:SecurityClass = 'Pos.Central.Api.Tests.ManualDrawerSecureSecurityTests'
$script:SecurityMethod = 'Security_case_runs_over_real_mtls_loopback'
$script:DeliveryCases = @('LostAcknowledgementRestart','ReadinessRecovery','ConflictRetention','LeaseCancellationRecovery')
$script:SecurityCases = @('MissingCertificate','UnregisteredCertificate','DisabledCertificate','DuplicateCertificate','BranchMismatch','HttpRejected','RedirectRejected','WrongAcknowledgementBranch','WrongAcknowledgementHash')
$script:Cases = $script:DeliveryCases + $script:SecurityCases

function Get-DrawerSecureCasePlan {
    param([AllowEmptyCollection()][string[]]$Cases = $script:Cases)
    if (-not $Cases -or $Cases.Count -eq 0) { throw 'Select at least one canonical secure drawer case.' }
    $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($case in $Cases) {
        if ($case -cnotin $script:Cases -or -not $seen.Add($case)) { throw 'Select unique canonical secure drawer cases.' }
        $case
    }
}
function Get-DrawerSecureCaseSpec {
    param([Parameter(Mandatory)][string]$Case)
    [void]@(Get-DrawerSecureCasePlan @($Case))
    $delivery = $Case -cin $script:DeliveryCases
    $class = if ($delivery) { $script:DeliveryClass } else { $script:SecurityClass }
    $method = if ($delivery) { $script:DeliveryMethod } else { $script:SecurityMethod }
    [pscustomobject]@{ Class=$class; Method=$method; FullyQualifiedMethod="$class.$method";
        Filter="AcceptanceSuite=DrawerSecure&Category!=Hardware&FullyQualifiedName~$class.$method&DisplayName~$Case" }
}
function Invoke-DrawerSecureProcess {
    param([Parameter(Mandatory)][string]$File, [Parameter(Mandatory)][string[]]$Arguments,
        [Parameter(Mandatory)][string]$WorkingDirectory, [int]$TimeoutSeconds = 180, [switch]$CaptureOutput)
    if ($TimeoutSeconds -lt 1 -or $TimeoutSeconds -gt 600) { throw 'Invalid bounded process deadline.' }
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName=$File; $start.WorkingDirectory=$WorkingDirectory; $start.UseShellExecute=$false
    $start.CreateNoWindow=$true; $start.RedirectStandardOutput=$true; $start.RedirectStandardError=$true
    foreach ($argument in $Arguments) { [void]$start.ArgumentList.Add($argument) }
    $process=[Diagnostics.Process]::new(); $process.StartInfo=$start
    $exitCode=1; $timedOut=$false; $output=$null
    try {
        if (-not $process.Start()) { throw 'Cannot start bounded acceptance process.' }
        $stdout=$process.StandardOutput.ReadToEndAsync(); $stderr=$process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit($TimeoutSeconds * 1000)) { $timedOut=$true; $process.Kill($true); $process.WaitForExit() }
        $raw=$stdout.GetAwaiter().GetResult(); [void]$stderr.GetAwaiter().GetResult()
        $exitCode=$process.ExitCode
        if ($CaptureOutput) { $output=$raw }
    } finally { $process.Dispose() }
    [pscustomobject]@{ ExitCode=$exitCode; TimedOut=$timedOut; Output=$output }
}
function ConvertTo-DrawerSecureCaseResult {
    param([Parameter(Mandatory)][string]$Case, [int]$ExitCode, [AllowNull()][string]$Trx,
        [double]$Seconds, [bool]$TimedOut=$false)
    $spec=Get-DrawerSecureCaseSpec $Case
    $verified=$false; $tests=0; $passed=0; $failed=0; $skipped=0; $phase='EvidenceRejected'
    try {
        if ([string]::IsNullOrEmpty($Trx) -or $Trx.Length -gt 2097152) { throw 'Missing bounded test evidence.' }
        $settings=[Xml.XmlReaderSettings]::new(); $settings.DtdProcessing=[Xml.DtdProcessing]::Prohibit
        $settings.XmlResolver=$null; $settings.MaxCharactersInDocument=2097152
        $inputReader=[IO.StringReader]::new($Trx); $reader=[Xml.XmlReader]::Create($inputReader,$settings)
        $xml=[Xml.XmlDocument]::new(); $xml.XmlResolver=$null
        try { $xml.Load($reader) } finally { $reader.Dispose(); $inputReader.Dispose() }
        $ns=[Xml.XmlNamespaceManager]::new($xml.NameTable); $ns.AddNamespace('t','http://microsoft.com/schemas/VisualStudio/TeamTest/2010')
        $results=@($xml.SelectNodes('/t:TestRun/t:Results/t:UnitTestResult',$ns))
        $definitions=@($xml.SelectNodes('/t:TestRun/t:TestDefinitions/t:UnitTest',$ns))
        $counter=$xml.SelectSingleNode('/t:TestRun/t:ResultSummary/t:Counters',$ns)
        if ($results.Count -ne 1 -or $definitions.Count -ne 1 -or $null -eq $counter) { throw 'Ambiguous test selection.' }
        $total=0; $executed=0
        foreach ($entry in @(@('total',[ref]$total),@('executed',[ref]$executed),@('passed',[ref]$passed),@('failed',[ref]$failed),@('notExecuted',[ref]$skipped))) {
            if (-not [int]::TryParse($counter.GetAttribute($entry[0]),[Globalization.NumberStyles]::None,[Globalization.CultureInfo]::InvariantCulture,$entry[1])) { throw 'Invalid test count.' }
        }
        if ($total -ne 1 -or $passed -lt 0 -or $failed -lt 0 -or $skipped -lt 0 -or $passed+$failed+$skipped -ne 1 -or $executed -ne $passed+$failed) { throw 'Unexpected test counts.' }
        foreach ($field in @('error','timeout','aborted','inconclusive','passedButRunAborted','notRunnable','disconnected','warning','inProgress','pending')) {
            if ($counter.HasAttribute($field) -and $counter.GetAttribute($field) -cne '0') { throw 'Unexpected additional test outcome.' }
        }
        $definition=$definitions[0]; $result=$results[0]; $method=$definition.SelectSingleNode('t:TestMethod',$ns)
        $name=$spec.FullyQualifiedMethod + '(scenario: "' + $Case + '")'
        $testId=[Guid]::Empty
        if ($null -eq $method -or $method.GetAttribute('className').Split(',')[0] -cne $spec.Class -or
            $method.GetAttribute('name') -cne $spec.Method -or $result.GetAttribute('testId') -cne $definition.GetAttribute('id') -or
            -not [Guid]::TryParse($result.GetAttribute('testId'),[ref]$testId) -or $testId -eq [Guid]::Empty -or
            $result.GetAttribute('testName') -cne $name -or $definition.GetAttribute('name') -cne $name) { throw 'Selected test identity mismatch.' }
        $outcome=$result.GetAttribute('outcome')
        if (($passed -eq 1 -and $outcome -cne 'Passed') -or ($failed -eq 1 -and $outcome -cne 'Failed') -or
            ($skipped -eq 1 -and $outcome -cne 'NotExecuted')) { throw 'Inconsistent test outcome.' }
        if ($passed -eq 1 -and $xml.SelectSingleNode('/t:TestRun/t:ResultSummary',$ns).GetAttribute('outcome') -cne 'Completed') { throw 'Test run did not complete.' }
        $tests=1; $verified=$true; $phase=if ($passed -eq 1) { 'Completed' } else { 'TestFailure' }
    } catch { $verified=$false; $tests=0; $passed=0; $failed=0; $skipped=0; $phase='EvidenceRejected' }
    if ($TimedOut) { $phase='Timeout' } elseif ($ExitCode -ne 0) { $phase='NativeFailure' }
    $success=$verified -and $passed -eq 1 -and $failed -eq 0 -and $skipped -eq 0 -and $ExitCode -eq 0 -and -not $TimedOut
    [pscustomobject]@{ Case=$Case; State=if ($success) { 'Passed' } else { 'Failed' }; Phase=$phase;
        NativeExitCode=$ExitCode; Tests=$tests; Passed=$passed; Failed=$failed; Skipped=$skipped; EvidenceVerified=$verified;
        Seconds=[double][Math]::Round([Math]::Max(0,$Seconds),2); LoopbackOnly=$success;
        RealLoopbackTls=($success -and $Case -cne 'HttpRejected'); ControlledPostgres=$success; HardwareFree=$success }
}
function Get-DrawerSecureReportPath {
    param([Parameter(Mandatory)][string]$Path,[Parameter(Mandatory)][string]$Root)
    $rootPath=[IO.Path]::GetFullPath($Root).TrimEnd([IO.Path]::DirectorySeparatorChar,[IO.Path]::AltDirectorySeparatorChar)
    $full=[IO.Path]::GetFullPath($Path); $comparison=if ($IsWindows) { [StringComparison]::OrdinalIgnoreCase } else { [StringComparison]::Ordinal }
    if (-not $full.StartsWith($rootPath+[IO.Path]::DirectorySeparatorChar,$comparison) -or
        [IO.Path]::GetFileName($full) -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]*\.json$' -or
        [IO.Path]::GetFileName($full) -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)' -or (Test-Path -LiteralPath $full)) { throw 'Report requires a new JSON file under the ignored handoff root.' }
    $candidate=[IO.Path]::GetDirectoryName($full)
    while ($candidate.Length -ge $rootPath.Length) {
        if (Test-Path -LiteralPath $candidate) { $item=Get-Item -LiteralPath $candidate -Force; if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Report must not traverse a file or link.' } }
        if ($candidate.Equals($rootPath,$comparison)) { break }; $candidate=[IO.Path]::GetDirectoryName($candidate)
    }
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($full)); $full
}
function Assert-DrawerSecureReport {
    param([Parameter(Mandatory)]$Report)
    $expected=@('SchemaVersion','Suite','State','Commit','WorkingTreeClean','StartedUtc','UpdatedUtc','PlannedCases','Selected','Attempted','Passed','Failed','Cases')
    $names=@($Report.PSObject.Properties.Name)
    if ($names.Count -ne $expected.Count -or @($names | Where-Object { $_ -cnotin $expected }).Count) { throw 'Unexpected secure report fields.' }
    if ($Report.SchemaVersion -ne 1 -or $Report.Suite -cne 'DrawerSecure' -or $Report.State -cnotin @('Completed','StoppedOnFailure','BuildFailed') -or
        $Report.Commit -isnot [string] -or $Report.Commit -cnotmatch '^[0-9a-f]{40}$' -or $Report.WorkingTreeClean -isnot [bool]) { throw 'Invalid secure report provenance.' }
    foreach ($field in @('SchemaVersion','Selected','Attempted','Passed','Failed')) { if ($Report.$field -isnot [int] -and $Report.$field -isnot [long] -or $Report.$field -lt 0) { throw 'Invalid report count.' } }
    $times=@()
    foreach ($date in @($Report.StartedUtc,$Report.UpdatedUtc)) {
        $parsed=[DateTimeOffset]::MinValue
        if ($date -isnot [string] -or -not [DateTimeOffset]::TryParseExact($date,"yyyy-MM-dd'T'HH:mm:ss'Z'",[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::AssumeUniversal,[ref]$parsed)) { throw 'Invalid UTC report time.' }
        $times+=$parsed
    }
    if ($times[1] -lt $times[0] -or $Report.PlannedCases -isnot [Array] -or $Report.Cases -isnot [Array]) { throw 'Invalid report timeline/plan.' }
    $plan=@(Get-DrawerSecureCasePlan @($Report.PlannedCases)); $passed=0
    if ($Report.Selected -ne $plan.Count -or $Report.Attempted -ne $Report.Cases.Count -or $Report.Attempted -gt $Report.Selected) { throw 'Invalid report plan.' }
    $caseFields=@('Case','State','Phase','NativeExitCode','Tests','Passed','Failed','Skipped','EvidenceVerified','Seconds','LoopbackOnly','RealLoopbackTls','ControlledPostgres','HardwareFree')
    for ($i=0;$i -lt $Report.Attempted;$i++) {
        $case=$Report.Cases[$i]; $caseNames=@($case.PSObject.Properties.Name)
        if ($caseNames.Count -ne $caseFields.Count -or @($caseNames | Where-Object { $_ -cnotin $caseFields }).Count -or
            $case.Case -cne $plan[$i] -or $case.State -cnotin @('Passed','Failed') -or $case.Phase -cnotin @('Completed','TestFailure','EvidenceRejected','Timeout','NativeFailure','RunnerFailure')) { throw 'Invalid report case.' }
        foreach ($field in @('NativeExitCode','Tests','Passed','Failed','Skipped')) { if ($case.$field -isnot [int] -and $case.$field -isnot [long]) { throw 'Invalid case count.' } }
        foreach ($field in @('EvidenceVerified','LoopbackOnly','RealLoopbackTls','ControlledPostgres','HardwareFree')) { if ($case.$field -isnot [bool]) { throw 'Invalid case evidence flag.' } }
        if ($case.Tests -lt 0 -or $case.Tests -gt 1 -or $case.Passed -lt 0 -or $case.Failed -lt 0 -or $case.Skipped -lt 0 -or
            $case.Tests -ne $case.Passed+$case.Failed+$case.Skipped -or ($case.Seconds -isnot [double] -and $case.Seconds -isnot [long] -and $case.Seconds -isnot [int]) -or
            -not [double]::IsFinite($case.Seconds) -or $case.Seconds -lt 0 -or $case.EvidenceVerified -ne ($case.Tests -eq 1)) { throw 'Invalid observed counts or duration.' }
        if ($case.State -ceq 'Passed') {
            if (-not $case.EvidenceVerified -or $case.NativeExitCode -ne 0 -or $case.Tests -ne 1 -or $case.Passed -ne 1 -or $case.Failed -ne 0 -or $case.Skipped -ne 0 -or
                $case.Phase -cne 'Completed' -or -not $case.LoopbackOnly -or -not $case.ControlledPostgres -or -not $case.HardwareFree -or
                $case.RealLoopbackTls -ne ($case.Case -cne 'HttpRejected')) { throw 'Invalid passing secure evidence.' }
            $passed++
        } elseif ($i -ne $Report.Attempted-1 -or $case.LoopbackOnly -or $case.RealLoopbackTls -or $case.ControlledPostgres -or $case.HardwareFree) { throw 'Failure must stop and cannot claim transport evidence.' }
    }
    if ($Report.Passed -ne $passed -or $Report.Failed -ne $Report.Attempted-$passed -or
        ($Report.State -ceq 'Completed' -and ($Report.Attempted -ne $Report.Selected -or $Report.Failed -ne 0)) -or
        ($Report.State -ceq 'StoppedOnFailure' -and $Report.Failed -ne 1) -or
        ($Report.State -ceq 'BuildFailed' -and $Report.Attempted -ne 0)) { throw 'Invalid secure report totals.' }
}
function Write-DrawerSecureReport {
    param([Parameter(Mandatory)][string]$Path,[Parameter(Mandatory)]$Report)
    Assert-DrawerSecureReport $Report
    $temp=$Path+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
    try {
        $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Report | ConvertTo-Json -Depth 8).Replace("`r`n","`n")+"`n")
        $stream=[IO.File]::Open($temp,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
        try { $stream.Write($bytes); $stream.Flush($true) } finally { $stream.Dispose() }
        [IO.File]::Move($temp,$Path,$false)
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
}
Export-ModuleMember -Function Get-DrawerSecureCasePlan,Get-DrawerSecureCaseSpec,Invoke-DrawerSecureProcess,ConvertTo-DrawerSecureCaseResult,Get-DrawerSecureReportPath,Assert-DrawerSecureReport,Write-DrawerSecureReport
