Set-StrictMode -Version Latest

function Get-DotnetTestScratchRoot {
    param([bool]$Windows, [string]$LocalData, [string]$DefaultTemp, [scriptblock]$Format)
    if (-not $Windows) { return [IO.Path]::GetFullPath($DefaultTemp) }
    if (-not $LocalData) { throw 'Local application data is unavailable.' }
    $root = [IO.Path]::GetFullPath((Join-Path $LocalData 'Temp'))
    if ((& $Format $root) -cne 'NTFS') { throw 'Windows SQLite verification requires an NTFS scratch volume.' }
    return $root
}

function Invoke-IsolatedDotnetTest {
    param([Parameter(Mandatory)][scriptblock]$Run)
    $root = Get-DotnetTestScratchRoot -Windows $IsWindows -LocalData ([Environment]::GetFolderPath('LocalApplicationData')) -DefaultTemp ([IO.Path]::GetTempPath()) -Format {
        param($path)
        $current = $path
        while ($current) {
            if ((Test-Path -LiteralPath $current) -and ((Get-Item -LiteralPath $current -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Linked scratch ancestry is not supported.' }
            $current = [IO.Path]::GetDirectoryName($current)
        }
        ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($path))).DriveFormat
    }
    $defaultFilesystem = if ($IsWindows) { ([IO.DriveInfo]::new([IO.Path]::GetPathRoot([IO.Path]::GetTempPath()))).DriveFormat } else { 'native' }
    $name = 'pos-dotnet-test-' + [guid]::NewGuid().ToString('N')
    $path = [IO.Path]::GetFullPath((Join-Path $root $name))
    if (Test-Path -LiteralPath $path) { throw 'Scratch directory already exists.' }
    New-Item -ItemType Directory -Path $path -ErrorAction Stop | Out-Null
    $previous = @{ TMP = $env:TMP; TEMP = $env:TEMP; TMPDIR = $env:TMPDIR }
    $commandExit = 0
    try {
        $env:TMP = $path; $env:TEMP = $path; $env:TMPDIR = $path
        $filesystem = if ($IsWindows) { 'NTFS' } else { 'native' }
        Write-Output "Dotnet test scratch: defaultFilesystem=$defaultFilesystem; filesystem=$filesystem; private=true; durabilitySettings=unchanged"
        & $Run
        $commandExit = $global:LASTEXITCODE
    } finally {
        $env:TMP = $previous.TMP; $env:TEMP = $previous.TEMP; $env:TMPDIR = $previous.TMPDIR
        $item = Get-Item -LiteralPath $path -Force -ErrorAction Stop
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            [IO.Path]::GetDirectoryName($item.FullName) -ine $root.TrimEnd([IO.Path]::DirectorySeparatorChar) -or $item.Name -cne $name) {
            throw 'Unsafe scratch cleanup target.'
        }
        Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction Stop
    }
    $global:LASTEXITCODE = $commandExit
}

Export-ModuleMember -Function Get-DotnetTestScratchRoot, Invoke-IsolatedDotnetTest
