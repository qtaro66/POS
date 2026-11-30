#!/usr/bin/env pwsh
# SPDX-License-Identifier: MPL-2.0
[CmdletBinding()]
param([switch]$SelfTest)
$ErrorActionPreference = 'Stop'

# Focused regression guard for the reviewed boundary, not a CodeQL replacement.
function Assert-ManualDrawerBoundary([string]$Handler, [string]$Routes, [string]$Filter) {
    $queue = [regex]::Match($Handler, '(?s)public static async Task<IResult> QueueAsync\b.*?(?=public static async Task<IResult> StatusAsync\b)')
    if (-not $queue.Success) { throw 'Manual drawer queue handler was not found.' }
    if ($queue.Value -match 'Request\s*\.\s*Query|\bSchemaVersion\b|\bTryParseExact\b|\brequest\s+is\s+null\b') {
        throw 'Manual drawer client protocol validation belongs in its registered endpoint filter.'
    }
    if ($Routes -notmatch '(?s)MapPost\("/manual-drawer/requests".*?AddEndpointFilter\(new ManualDrawerQueueEndpoints\.RequestFilter\(configuration\)\).*?WithName\("QueueManualDrawerRequest"\)') {
        throw 'Manual drawer POST must register its request validation filter.'
    }
    foreach ($pattern in @('\brequest\s+is\s+null\b', 'request\s*\.\s*SchemaVersion\s*!=\s*1',
        'Guid\s*\.\s*TryParseExact\(request\s*\.\s*CommandRequestId\s*,\s*"D"', 'Request\s*\.\s*Query\s*\.\s*Count\s*!=\s*0')) {
        if ($Filter -notmatch $pattern) { throw 'Manual drawer filter lost a required strict protocol check.' }
    }
}

$repo = Split-Path -Parent $PSScriptRoot
$directory = Join-Path $repo 'src/Branch/Pos.Branch.Api/Ordering'
$handler = [IO.File]::ReadAllText((Join-Path $directory 'ManualDrawerQueueEndpoints.cs'))
$routes = [IO.File]::ReadAllText((Join-Path $directory 'BranchOrderingEndpoints.cs'))
$filter = [regex]::Match($handler, '(?s)public sealed class RequestFilter\b.*?(?=public static async Task<IResult> QueueAsync\b)').Value
Assert-ManualDrawerBoundary $handler $routes $filter
if ($SelfTest) {
    $rejected = 0
    $oldHandler = $handler.Replace('public static async Task<IResult> StatusAsync', 'if (context.Request.Query.Count != 0 || request is null || request.SchemaVersion != 1 || !Guid.TryParseExact(request.CommandRequestId, "D", out var id)) { return; } public static async Task<IResult> StatusAsync')
    try { Assert-ManualDrawerBoundary $oldHandler $routes $filter } catch { $rejected++ }
    try { Assert-ManualDrawerBoundary $handler ($routes.Replace('.AddEndpointFilter(new ManualDrawerQueueEndpoints.RequestFilter(configuration))', '')) $filter } catch { $rejected++ }
    foreach ($check in @('request is null', 'request.SchemaVersion != 1', 'Guid.TryParseExact', 'Request.Query.Count != 0')) {
        try { Assert-ManualDrawerBoundary $handler $routes ($filter.Replace($check, 'removedCheck')) } catch { $rejected++ }
    }
    if ($rejected -ne 6) { throw 'Manual drawer boundary guard missed a known regression fixture.' }
}
Write-Output 'Manual drawer request boundary: PASS'
