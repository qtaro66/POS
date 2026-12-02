#!/usr/bin/env pwsh
# SPDX-License-Identifier: MPL-2.0
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Destination)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or -not [Environment]::Is64BitOperatingSystem) { throw 'This pinned bootstrap is for Windows x64; otherwise supply installed PostgreSQL binaries to the acceptance runner.' }
$uri = 'https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64-binaries.zip'
# Published at the same official URL with the .sha256 suffix; pinned for reproducibility.
$sha256 = '520c8c6f19abb3b31fa83ec5e486e2f769eedd7593d94e60a7cda8a5bfb4df91'
if (-not [IO.Path]::IsPathFullyQualified($Destination)) { throw 'Supply an absolute dedicated runtime-cache directory.' }
$root = [IO.Path]::GetFullPath($Destination).TrimEnd([IO.Path]::DirectorySeparatorChar)
if ([IO.Path]::GetFileName($root) -cne 'postgresql-17.12-2') { throw 'The dedicated cache directory must be named postgresql-17.12-2.' }
function Assert-RegularPath([string]$Path) {
    $probe = $Path
    while ($probe) {
        if (Test-Path -LiteralPath $probe) {
            if ((Get-Item -LiteralPath $probe -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Runtime cache paths must not cross a reparse point.' }
        }
        $parent = [IO.Path]::GetDirectoryName($probe)
        if ($parent -eq $probe) { break }; $probe = $parent
    }
}
Assert-RegularPath $root
$marker = Join-Path $root 'acceptance-runtime-source.txt'
$identity = "$uri`n$sha256`n"
if (Test-Path -LiteralPath $root) {
    if (-not (Test-Path -LiteralPath $marker) -and @(Get-ChildItem -LiteralPath $root -Force).Count) { throw 'Refusing to overwrite an unowned runtime directory.' }
    if ((Test-Path -LiteralPath $marker) -and [IO.File]::ReadAllText($marker) -cne $identity) { throw 'Runtime cache identity mismatch.' }
}
[void][IO.Directory]::CreateDirectory($root)
if (-not (Test-Path -LiteralPath $marker)) { [IO.File]::WriteAllText($marker,$identity,[Text.UTF8Encoding]::new($false)) }
$archive = Join-Path $root 'postgresql-binaries.zip'
if (-not (Test-Path -LiteralPath $archive)) {
    $temporary = Join-Path $root ('download-'+[Guid]::NewGuid().ToString('N')+'.tmp')
    try {
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest $uri -OutFile $temporary -TimeoutSec 900
        if ((Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash.ToLowerInvariant() -cne $sha256) { throw 'Official PostgreSQL archive checksum mismatch.' }
        [IO.File]::Move($temporary,$archive,$false)
    } finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force } }
}
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -cne $sha256) { throw 'Cached PostgreSQL archive checksum mismatch.' }
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
    foreach ($entry in $zip.Entries) {
        if ($entry.FullName -notmatch '^pgsql/(bin|lib|share)/' -and $entry.FullName -notmatch '^pgsql/doc/postgresql/(COPYRIGHT|LICENSE)$') { continue }
        if (($entry.ExternalAttributes -shr 16 -band 0xF000) -eq 0xA000) { throw 'Archive symbolic links are not accepted.' }
        $target = [IO.Path]::GetFullPath((Join-Path $root $entry.FullName))
        if (-not $target.StartsWith($root+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Archive entry escapes its dedicated runtime cache.' }
        Assert-RegularPath $target
        if (-not $entry.Name) { [void][IO.Directory]::CreateDirectory($target); continue }
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$target,$true)
    }
} finally { $zip.Dispose() }
$bin = Join-Path $root 'pgsql/bin'
foreach ($name in @('postgres.exe','initdb.exe','pg_ctl.exe')) { if (-not (Test-Path -LiteralPath (Join-Path $bin $name) -PathType Leaf)) { throw 'Verified archive did not provide the required PostgreSQL tools.' } }
Write-Output $bin
