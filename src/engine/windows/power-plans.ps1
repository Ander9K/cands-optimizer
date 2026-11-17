$powercfg = Join-Path $env:SystemRoot 'System32\powercfg.exe'
$guidPattern = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'

function Get-PowerPlanInventory {
    $output = @(& $powercfg /list 2>&1)
    if ($LASTEXITCODE -ne 0) {
        throw "powercfg /list failed: $($output -join ' ')"
    }

    $items = @()
    foreach ($line in $output) {
        $match = [regex]::Match([string]$line, '\{?(?<guid>[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})\}?\s*\((?<name>[^)]*)\)(?<active>\s*\*)?')
        if (-not $match.Success) { continue }
        $guid = $match.Groups['guid'].Value
        if ($guid -notmatch $guidPattern) { continue }
        $items += @{
            guid = $guid.ToLowerInvariant()
            name = $match.Groups['name'].Value.Trim()
            active = $match.Groups['active'].Success
        }
    }
    if ($items.Count -eq 0) { throw 'powercfg returned no installed power schemes.' }
    $activeItems = @($items | Where-Object { $_.active })
    if ($activeItems.Count -ne 1) { throw 'powercfg did not identify exactly one active power scheme.' }
    return @{ items = $items; activeGuid = $activeItems[0].guid; warnings = @() }
}

if ($request.operation -eq 'list') {
    Get-PowerPlanInventory
} elseif ($request.operation -eq 'activate') {
    $guid = [string]$request.guid
    if ($guid -notmatch $guidPattern) { throw 'Invalid power scheme GUID.' }
    $inventory = Get-PowerPlanInventory
    $installed = @($inventory.items | Where-Object { $_.guid -eq $guid.ToLowerInvariant() })
    if ($installed.Count -ne 1) { throw 'Power scheme is not installed.' }
    $output = @(& $powercfg /setactive $installed[0].guid 2>&1)
    if ($LASTEXITCODE -ne 0) { throw "powercfg /setactive failed: $($output -join ' ')" }
    $verified = Get-PowerPlanInventory
    if ($verified.activeGuid -ne $installed[0].guid) { throw 'Power scheme activation could not be verified.' }
    @{ success = $true; activeGuid = $verified.activeGuid }
} else {
    throw 'Unsupported power plan operation.'
}
