[CmdletBinding()]
param(
    [ValidateNotNullOrEmpty()][string[]]$Cases = @('Flow', 'LostResponse', 'Unsent', 'BranchRestart', 'StatusFailure', 'OwnerReplacement', 'SecondTerminal', 'ConcurrentCancel', 'StaleVersion', 'CashWins', 'CashWrongOwner', 'CashWrongAmounts', 'CashMalformed200', 'CashMalformed409', 'CloseEmpty', 'CloseLost', 'CloseUnsent', 'CloseRestart', 'CloseStatusFailure', 'CloseOwnerReplacement', 'CloseDraft', 'CloseSecondTerminal', 'CloseConcurrent', 'CloseOrderWins', 'CloseWinsOrder', 'CloseRequestConflict', 'CloseWrongReceipt', 'CloseUnsentRestart', 'MoveFlow', 'MoveLost', 'MoveUnsent', 'MoveRestart', 'MoveOccupied', 'MoveStatusFailure', 'MoveOwnerReplacement', 'MoveWrongReceipt', 'MoveUnsentRestart', 'MoveRequestConflict', 'MoveConcurrent', 'MovePaymentWins', 'MoveDraft', 'MoveDeselect', 'MoveSubset', 'PaymentLookup', 'PaymentAbsent', 'PaymentLock', 'PaymentAbsentLock', 'PaymentRetry', 'PaymentRetryLock', 'PaymentJournal', 'PaymentRetryJournal'),
    [switch]$ListCases,
    [Parameter()][ValidateNotNullOrEmpty()][string]$ReportPath
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$allowed = @('Flow', 'LostResponse', 'Unsent', 'BranchRestart', 'StatusFailure', 'OwnerReplacement', 'SecondTerminal', 'ConcurrentCancel', 'StaleVersion', 'CashWins', 'CashWrongOwner', 'CashWrongAmounts', 'CashMalformed200', 'CashMalformed409', 'CloseEmpty', 'CloseLost', 'CloseUnsent', 'CloseRestart', 'CloseStatusFailure', 'CloseOwnerReplacement', 'CloseDraft', 'CloseSecondTerminal', 'CloseConcurrent', 'CloseOrderWins', 'CloseWinsOrder', 'CloseRequestConflict', 'CloseWrongReceipt', 'CloseUnsentRestart', 'MoveFlow', 'MoveLost', 'MoveUnsent', 'MoveRestart', 'MoveOccupied', 'MoveStatusFailure', 'MoveOwnerReplacement', 'MoveWrongReceipt', 'MoveUnsentRestart', 'MoveRequestConflict', 'MoveConcurrent', 'MovePaymentWins', 'MoveDraft', 'MoveDeselect', 'MoveSubset', 'PaymentLookup', 'PaymentAbsent', 'PaymentLock', 'PaymentAbsentLock', 'PaymentRetry', 'PaymentRetryLock', 'PaymentJournal', 'PaymentRetryJournal')
if (-not $Cases.Count -or @($Cases | Where-Object { $_ -cnotin $allowed }).Count -or
    @($Cases | Select-Object -Unique).Count -ne $Cases.Count) { throw 'Select unique canonical cancellation cases.' }
if ($ListCases) { $Cases; return }
Import-Module (Join-Path $PSScriptRoot 'CashHistoryAcceptance.psm1') -Force
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
Push-Location $repo
try {
    $commit = (git rev-parse HEAD).Trim()
    if ($LASTEXITCODE -ne 0 -or $commit -cnotmatch '^[0-9a-f]{40}$') { throw 'Cannot determine commit.' }
    $clean = -not @(git status --porcelain --untracked-files=all).Count
    if ($LASTEXITCODE -ne 0) { throw 'Cannot determine clean state.' }
    $destination = if ($ReportPath) { Get-HistoryReportPath $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ReportPath) (Join-Path $repo '.handoff') }
    function Captured([string]$File, [string[]]$Arguments) {
        $PSNativeCommandUseErrorActionPreference = $false
        $lines = @(& $File @Arguments 2>&1 | ForEach-Object { "$_" })
        [pscustomobject]@{ Code = $LASTEXITCODE; Lines = $lines }
    }
    $npm = if ($IsWindows) { 'npm.cmd' } else { 'npm' }
    $build = Captured $npm @('run', 'build', '--workspace', 'apps/pos-web', '--', '--mode', 'browser-fixture')
    if ($build.Code -eq 0) { $build = Captured 'dotnet' @('build', 'tests/Pos.PcPos.BrowserHost', '--verbosity', 'quiet') }
    if ($build.Code -ne 0) { throw 'Cancellation fixture build failed.' }
    $results = @(
        foreach ($case in $Cases) {
            $run = Captured 'node' @('tests/Pos.PcPos.BrowserHost/browser-cancel-payment.cjs', 'apps/pos-web/dist', $case)
            $lines = @($run.Lines | Where-Object { $_.StartsWith('CANCEL_PAYMENT_RESULT_JSON: ', [StringComparison]::Ordinal) })
            $value = $null
            $failurePhase = 'RunnerProtocol'
            try {
                if ($lines.Count -ne 1) { throw 'Missing evidence.' }
                $json = $lines[0].Substring('CANCEL_PAYMENT_RESULT_JSON: '.Length)
                $document = [Text.Json.JsonDocument]::Parse($json)
                try {
                    if ($document.RootElement.ValueKind -ne [Text.Json.JsonValueKind]::Object) { throw 'Invalid evidence.' }
                    $names = @($document.RootElement.EnumerateObject() | ForEach-Object Name)
                    $fields = @('Case', 'State', 'Phase', 'Assertions', 'EdgeVersion')
                    if ($names.Count -ne 5 -or @($names | Select-Object -Unique).Count -ne 5 -or
                        @($names | Where-Object { $_ -cnotin $fields }).Count) { throw 'Invalid evidence fields.' }
                } finally { $document.Dispose() }
                $value = $json | ConvertFrom-Json
                if ($value.Phase -is [string] -and $value.Phase -cmatch '^[A-Za-z0-9._-]{1,96}$') { $failurePhase = $value.Phase }
                if ($run.Code -ne 0 -or $value.Case -cne $case -or $value.State -cne 'Passed' -or
                    $value.Phase -cne 'complete' -or $value.Assertions -isnot [long] -or $value.Assertions -lt 20 -or $value.EdgeVersion -cnotmatch '^\d+\.\d+\.\d+\.\d+$') { throw 'Failed case.' }
            } catch { $value = [pscustomobject]@{ Case = $case; State = 'Failed'; Phase = $failurePhase; Assertions = 0; EdgeVersion = $null } }
            Write-Host "$case : $($value.State) ($($value.Assertions) assertions, $($value.Phase))"
            $value
        }
    )
    if ((git rev-parse HEAD).Trim() -cne $commit -or (-not @(git status --porcelain --untracked-files=all).Count) -ne $clean) {
        throw 'Repository provenance changed during the browser suite.'
    }
    $report = [ordered]@{ SchemaVersion = 1; Suite = 'CancelPayment'; Commit = $commit; WorkingTreeClean = $clean;
        Generated = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ'); PlannedCases = @($Cases); Cases = @($results);
        Passed = @($results | Where-Object State -CEQ 'Passed').Count; HardwareContacted = $false }
    if ($destination) {
        $temp = $destination + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
        $bytes = [Text.UTF8Encoding]::new($false).GetBytes(($report | ConvertTo-Json -Depth 6).Replace("`r`n", "`n") + "`n")
        $stream = [IO.File]::Open($temp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        try { $stream.Write($bytes); $stream.Flush($true) } finally { $stream.Dispose() }
        [IO.File]::Move($temp, $destination)
    }
    if ($report.Passed -ne $Cases.Count) { throw 'Cancellation browser acceptance failed.' }
} finally { Pop-Location }
