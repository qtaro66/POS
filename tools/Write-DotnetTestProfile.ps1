[CmdletBinding()]
param([string]$Directory, [switch]$SelfTest)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Read-Profile([string]$Text) {
    $settings = [Xml.XmlReaderSettings]::new()
    $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
    $settings.XmlResolver = $null
    $reader = [Xml.XmlReader]::Create([IO.StringReader]::new($Text), $settings)
    $document = [Xml.XmlDocument]::new()
    $document.XmlResolver = $null
    try { $document.Load($reader) } finally { $reader.Dispose() }
    $map = @{}
    foreach ($definition in @($document.TestRun.TestDefinitions.UnitTest)) {
        $class = [string]$definition.TestMethod.className
        $method = [string]$definition.TestMethod.name
        if ($class -cnotmatch '^[A-Za-z_][A-Za-z0-9_.+`]*$' -or $method -cnotmatch '^[A-Za-z_][A-Za-z0-9_]*$' -or $map.ContainsKey([string]$definition.id)) { throw 'Invalid test definition.' }
        $map[[string]$definition.id] = @{ Class = $class; Method = $method }
    }
    $rows = foreach ($result in @($document.TestRun.Results.UnitTestResult)) {
        if (-not $map.ContainsKey([string]$result.testId) -or $result.outcome -cnotin @('Passed','Failed','NotExecuted','Inconclusive','Timeout','Aborted','Error','Warning','NotRunnable')) { throw 'Invalid test result.' }
        $duration = [TimeSpan]::Parse([string]$result.duration, [Globalization.CultureInfo]::InvariantCulture)
        if ($duration.Ticks -lt 0) { throw 'Invalid test duration.' }
        [pscustomobject]@{ Class = $map[[string]$result.testId].Class; Method = $map[[string]$result.testId].Method; Seconds = $duration.TotalSeconds; Outcome = [string]$result.outcome }
    }
    $counter = $document.TestRun.ResultSummary.Counters
    foreach ($pair in @(@('total', @($rows).Count), @('passed', @($rows | Where-Object Outcome -ceq Passed).Count), @('failed', @($rows | Where-Object Outcome -ceq Failed).Count))) {
        $value = 0L
        if (-not [long]::TryParse([string]$counter.GetAttribute($pair[0]), [Globalization.NumberStyles]::None, [Globalization.CultureInfo]::InvariantCulture, [ref]$value) -or $value -ne $pair[1]) { throw 'Inconsistent test counters.' }
    }
    if (-not @($rows).Count) { throw 'Empty test profile.' }
    return @($rows)
}

if ($SelfTest) {
    $good = '<TestRun><TestDefinitions><UnitTest id="one"><TestMethod className="Synthetic.ReadTests" name="Reads" /></UnitTest></TestDefinitions><Results><UnitTestResult testId="one" outcome="Passed" duration="00:00:01.2500000" /></Results><ResultSummary><Counters total="1" passed="1" failed="0" /></ResultSummary></TestRun>'
    $rows = @(Read-Profile $good)
    if ($rows.Count -ne 1 -or $rows[0].Seconds -ne 1.25) { throw 'Valid profile rejected.' }
    $bad = @($good.Replace('total="1"','total="2"'), $good.Replace('testId="one"','testId="foreign"'), $good.Replace('00:00:01.2500000','-00:00:01'), $good.Replace('Synthetic.ReadTests','PRIVATE INPUT'), ('<!DOCTYPE TestRun [<!ENTITY value SYSTEM "file:///forbidden">]>' + $good), '<TestRun>')
    $index = 0
    foreach ($text in $bad) { $rejected = $false; try { Read-Profile $text | Out-Null } catch { $rejected = $true }; if (-not $rejected) { throw "Invalid profile accepted: $index" }; $index++ }
    Write-Output 'Dotnet profile self-test: PASS (7 cases)'
    exit 0
}

try {
    if (-not $Directory) { throw 'Profile directory required.' }
    $files = @(Get-ChildItem -LiteralPath $Directory -File -Filter '*.trx')
    if (-not $files.Count) { throw 'Missing test profiles.' }
    $all = @(foreach ($file in $files) { Read-Profile ([IO.File]::ReadAllText($file.FullName)) })
    Write-Output ('Test profile: projects={0}; cases={1}; passed={2}; failed={3}; logicalProcessors={4}; profileHostRuntime={5}' -f $files.Count, $all.Count, @($all | Where-Object Outcome -ceq Passed).Count, @($all | Where-Object Outcome -ceq Failed).Count, [Environment]::ProcessorCount, [Runtime.InteropServices.RuntimeInformation]::FrameworkDescription)
    Write-Output 'Largest class sums (case durations overlap; not project wall time):'
    $all | Group-Object Class | ForEach-Object { [pscustomobject]@{ Class = $_.Name; Cases = $_.Count; Seconds = ($_.Group | Measure-Object Seconds -Sum).Sum } } | Sort-Object Seconds -Descending | Select-Object -First 12 | ForEach-Object { Write-Output ('{0}: cases={1}; sumSeconds={2}' -f $_.Class, $_.Cases, $_.Seconds.ToString('0.000', [Globalization.CultureInfo]::InvariantCulture)) }
    Write-Output 'Slowest cases (method names only; no arguments, raw output or machine identifiers):'
    $all | Sort-Object Seconds -Descending | Select-Object -First 12 | ForEach-Object { Write-Output ('{0}.{1}: seconds={2}' -f $_.Class, $_.Method, $_.Seconds.ToString('0.000', [Globalization.CultureInfo]::InvariantCulture)) }
} catch { Write-Error 'Cannot read a consistent dotnet test profile.'; exit 1 }
