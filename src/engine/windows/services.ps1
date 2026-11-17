function Get-ServiceInventory {
    @(Get-CimInstance -ClassName Win32_Service -ErrorAction Stop)
}

function Get-StartupType($service) {
    $mode = [string]$service.StartMode
    if ($mode -eq 'Auto' -and [bool]$service.DelayedAutoStart) { return 'delayed' }
    if ($mode -eq 'Auto') { return 'automatic' }
    if ($mode -eq 'Manual') { return 'manual' }
    if ($mode -eq 'Disabled') { return 'disabled' }
    return $null
}

function Get-DelayedAutoStartInfo($serviceName, $hive = [Microsoft.Win32.RegistryHive]::LocalMachine, $registryRoot = 'SYSTEM\CurrentControlSet\Services') {
    $registry = $null
    $key = $null
    try {
        $registry = [Microsoft.Win32.RegistryKey]::OpenBaseKey(
            $hive,
            [Microsoft.Win32.RegistryView]::Default
        )
        $key = $registry.OpenSubKey("$registryRoot\$serviceName")
        if ($null -eq $key) { return @{ readable = $false; present = $false; value = $null; kind = $null } }
        if ($key.GetValueNames() -notcontains 'DelayedAutoStart') {
            return @{ readable = $true; present = $false; value = $null; kind = $null }
        }
        $kind = [string]$key.GetValueKind('DelayedAutoStart')
        $value = $key.GetValue('DelayedAutoStart', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        return @{ readable = $true; present = $true; value = $value; kind = $kind }
    } catch {
        return @{ readable = $false; present = $false; value = $null; kind = $null }
    } finally {
        if ($null -ne $key) { $key.Dispose() }
        if ($null -ne $registry) { $registry.Dispose() }
    }
}

function Convert-Service($service) {
    $mode = [string]$service.StartMode
    $protected = $mode -in @('Boot', 'System')
    $delayed = Get-DelayedAutoStartInfo ([string]$service.Name)
    $validDelayed = $delayed.readable -and (
        -not $delayed.present -or
        ($delayed.kind -ceq 'DWord' -and $delayed.value -is [int] -and [int]$delayed.value -in @(0, 1))
    )
    return @{
        name = [string]$service.Name
        displayName = [string]$service.DisplayName
        status = [string]$service.State
        startMode = $mode
        delayedAutoStart = [bool]$service.DelayedAutoStart
        delayedAutoStartReadable = [bool]$delayed.readable
        delayedAutoStartPresent = [bool]$delayed.present
        delayedAutoStartValue = $delayed.value
        delayedAutoStartKind = $delayed.kind
        startupType = Get-StartupType $service
        canChange = [bool](-not $protected -and $mode -in @('Auto', 'Manual', 'Disabled') -and $validDelayed)
    }
}

function Set-DelayedAutoStart($serviceName, $isDelayed, $snapshot, $hive = [Microsoft.Win32.RegistryHive]::LocalMachine, $registryRoot = 'SYSTEM\CurrentControlSet\Services') {
    $registry = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, [Microsoft.Win32.RegistryView]::Default)
    try {
        $key = $registry.OpenSubKey("$registryRoot\$serviceName", $true)
        if ($null -eq $key) { throw 'Service registry key is not writable.' }
        try {
            if ($null -ne $snapshot) {
                if ($snapshot.delayedAutoStartPresent -isnot [bool]) { throw 'Invalid saved delayed-start presence.' }
                if ($snapshot.delayedAutoStartPresent) {
                    if ($snapshot.delayedAutoStartKind -cne 'DWord' -or ($snapshot.delayedAutoStartValue -isnot [int] -and $snapshot.delayedAutoStartValue -isnot [long]) -or [long]$snapshot.delayedAutoStartValue -notin @(0, 1)) { throw 'Invalid saved delayed-start registry value.' }
                    $key.SetValue('DelayedAutoStart', [int]$snapshot.delayedAutoStartValue, [Microsoft.Win32.RegistryValueKind]::DWord)
                } else {
                    if ($null -ne $snapshot.delayedAutoStartValue -or $null -ne $snapshot.delayedAutoStartKind) { throw 'Invalid absent delayed-start registry state.' }
                    $key.DeleteValue('DelayedAutoStart', $false)
                }
            } elseif ($isDelayed) {
                $key.SetValue('DelayedAutoStart', 1, [Microsoft.Win32.RegistryValueKind]::DWord)
            } else {
                $key.DeleteValue('DelayedAutoStart', $false)
            }
            $key.Flush()
        } finally { $key.Dispose() }
    } finally { $registry.Dispose() }
}

if ($request.operation -eq 'list') {
    $items = @(Get-ServiceInventory | ForEach-Object { Convert-Service $_ })
    $unreadable = @($items | Where-Object { -not $_.delayedAutoStartReadable }).Count
$warnings = @()
if ($unreadable -gt 0) { $warnings += "$unreadable servicios en solo lectura: no se pudo verificar su valor de inicio retrasado." }
return @{ items = $items; warnings = $warnings }
}
if ($request.operation -ne 'setStartupType') { throw 'Operation not allowed.' }
if ($request.name -isnot [string] -or -not $request.name -or $request.name.Length -gt 256 -or $request.name -match '[\x00\r\n]') { throw 'Invalid service name.' }
if ($request.startupType -isnot [string] -or $request.startupType -cnotin @('automatic', 'delayed', 'manual', 'disabled')) { throw 'Invalid service startup type.' }
$matches = @(Get-ServiceInventory | Where-Object { [string]$_.Name -ceq $request.name })
if ($matches.Count -ne 1) { throw 'Exact service not found in current inventory.' }
$service = $matches[0]
$item = Convert-Service $service
if (-not $item.canChange) { throw 'Boot, system, or unsupported services cannot be changed.' }
$targetMode = switch -CaseSensitive ($request.startupType) {
    'automatic' { 'Auto' }
    'delayed' { 'Auto' }
    'manual' { 'Manual' }
    'disabled' { 'Disabled' }
}
$targetDelayed = $request.startupType -ceq 'delayed'
$hasSnapshot = $null -ne $request.PSObject.Properties['snapshot']
if ($hasSnapshot) {
    $snapshot = $request.snapshot
    if ($snapshot.startMode -cnotin @('Auto', 'Manual', 'Disabled') -or $snapshot.delayedAutoStart -isnot [bool]) { throw 'Invalid saved service state.' }
    if ($snapshot.delayedAutoStartPresent -isnot [bool]) { throw 'Invalid saved delayed-start presence.' }
    if ($snapshot.delayedAutoStartPresent) {
        if ($snapshot.delayedAutoStartKind -cne 'DWord' -or ($snapshot.delayedAutoStartValue -isnot [int] -and $snapshot.delayedAutoStartValue -isnot [long]) -or [long]$snapshot.delayedAutoStartValue -notin @(0, 1)) { throw 'Invalid saved delayed-start registry value.' }
    } elseif ($null -ne $snapshot.delayedAutoStartValue -or $null -ne $snapshot.delayedAutoStartKind) {
        throw 'Invalid absent delayed-start registry state.'
    }
    $targetMode = [string]$snapshot.startMode
    $targetDelayed = [bool]$snapshot.delayedAutoStart
}
$scExe = Join-Path $env:SystemRoot 'System32\sc.exe'
$scType = if ($targetMode -eq 'Auto' -and $targetDelayed) { 'delayed-auto' } else {
    switch ($targetMode) { 'Auto' { 'auto' } 'Manual' { 'demand' } 'Disabled' { 'disabled' } }
}
$output = @(& $scExe config $service.Name 'start=' $scType 2>&1)
if ($LASTEXITCODE -ne 0) { throw "Service configuration failed: $($output -join ' ')" }
if ($hasSnapshot) { Set-DelayedAutoStart $request.name $targetDelayed $snapshot }
else { Set-DelayedAutoStart $request.name $targetDelayed $null }
$verified = @(Get-ServiceInventory | Where-Object { [string]$_.Name -ceq $request.name })
if ($verified.Count -ne 1 -or [string]$verified[0].StartMode -cne $targetMode) { throw 'Windows did not verify the requested service startup state.' }
$verifiedItem = Convert-Service $verified[0]
$expectedDelayed = if ($hasSnapshot) { [bool]$snapshot.delayedAutoStart } else { [bool]$targetDelayed }
$expectedPresent = if ($hasSnapshot) { [bool]$snapshot.delayedAutoStartPresent } else { [bool]$targetDelayed }
$expectedValue = if ($hasSnapshot) { $snapshot.delayedAutoStartValue } elseif ($targetDelayed) { 1 } else { $null }
$expectedKind = if ($hasSnapshot) { $snapshot.delayedAutoStartKind } elseif ($targetDelayed) { 'DWord' } else { $null }
if (
    [bool]$verifiedItem.delayedAutoStart -ne $expectedDelayed -or
    [bool]$verifiedItem.delayedAutoStartPresent -ne $expectedPresent -or
    $verifiedItem.delayedAutoStartValue -ne $expectedValue -or
    $verifiedItem.delayedAutoStartKind -cne $expectedKind
) { throw 'Windows did not verify the requested delayed-start registry state.' }
return @{ success = $true; item = $verifiedItem }
