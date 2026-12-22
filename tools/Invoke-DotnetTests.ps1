[CmdletBinding()]
param([string]$Solution, [string]$ResultsDirectory, [switch]$SelfTest)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
Import-Module (Join-Path $PSScriptRoot 'DotnetTestEnvironment.psm1') -Force

if ($SelfTest) {
    $local = [IO.Path]::GetTempPath()
    $chosen = Get-DotnetTestScratchRoot -Windows $true -LocalData $local -DefaultTemp $local -Format { 'NTFS' }
    if (-not $chosen.EndsWith('Temp')) { throw 'Wrong Windows scratch selection.' }
    $rejected = $false; try { Get-DotnetTestScratchRoot -Windows $true -LocalData $local -DefaultTemp $local -Format { 'ReFS' } | Out-Null } catch { $rejected = $true }
    if (-not $rejected) { throw 'Unsupported Windows filesystem accepted.' }
    if ((Get-DotnetTestScratchRoot -Windows $false -DefaultTemp $local -Format { throw 'Not used.' }) -cne [IO.Path]::GetFullPath($local)) { throw 'Non-Windows temp changed.' }
    $before = @{ TMP = $env:TMP; TEMP = $env:TEMP; TMPDIR = $env:TMPDIR }
    $pwsh = (Get-Command pwsh -CommandType Application | Select-Object -First 1).Source
    $root = $null
    $global:LASTEXITCODE = 0
    Invoke-IsolatedDotnetTest -Run { & $pwsh -NoProfile -NonInteractive -Command 'exit 0' }
    if ($global:LASTEXITCODE -ne 0) { throw 'Successful native command failed.' }
    Invoke-IsolatedDotnetTest -Run { $script:root = $env:TMP; if ($env:TMP -cne $env:TEMP -or $env:TMP -cne $env:TMPDIR -or -not (Test-Path -LiteralPath $env:TMP)) { throw 'Scratch variables inconsistent.' }; & $pwsh -NoProfile -NonInteractive -Command 'if (-not [IO.Path]::GetTempPath().StartsWith($env:TMP, [StringComparison]::OrdinalIgnoreCase)) { exit 9 }; exit 7' }
    if ($global:LASTEXITCODE -ne 7 -or (Test-Path -LiteralPath $script:root)) { throw 'Exit code or scratch cleanup lost.' }
    $rejected = $false
    try { Invoke-IsolatedDotnetTest -Run { throw 'Synthetic failure.' } } catch { $rejected = $true }
    if (-not $rejected -or $env:TMP -cne $before.TMP -or $env:TEMP -cne $before.TEMP -or $env:TMPDIR -cne $before.TMPDIR) { throw 'Exception or environment restoration failed.' }
    Write-Output 'Dotnet test environment self-test: PASS (6 cases)'
    exit 0
}

if (-not $Solution -or -not $ResultsDirectory) { throw 'Solution and fresh result directory required.' }
if (Test-Path -LiteralPath $ResultsDirectory) { throw 'Test profile directory already exists.' }
Invoke-IsolatedDotnetTest -Run {
    dotnet test $Solution -c Release --no-build --filter 'Category!=Hardware' --logger trx --results-directory $ResultsDirectory
}
exit $global:LASTEXITCODE
