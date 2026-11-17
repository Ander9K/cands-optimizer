# StartupApproved is undocumented. Only observed 12-byte 2/3 forms are writable;
# the journal retains the entire original binary payload (including FILETIME).
$script:warnings = New-Object 'System.Collections.Generic.List[string]'
$script:items = New-Object 'System.Collections.Generic.List[object]'
$runRoot = 'Software\Microsoft\Windows\CurrentVersion'
$approvalRoot = 'Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved'
$uwpRoot = 'Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\SystemAppData'

function Open-Base($hive, $view) {
    if ($hive -notin @('HKCU', 'HKLM') -or $view -notin @('Registry64', 'Registry32')) { throw 'Registry target not allowed.' }
    $h = [Microsoft.Win32.RegistryHive]::CurrentUser
    if ($hive -eq 'HKLM') { $h = [Microsoft.Win32.RegistryHive]::LocalMachine }
    return [Microsoft.Win32.RegistryKey]::OpenBaseKey($h, [Microsoft.Win32.RegistryView]([Enum]::Parse([Microsoft.Win32.RegistryView], $view)))
}
function Entry-Id($target) {
    if ($target.kind -eq 'registry') { return 'registry|' + $target.hive + '|' + $target.view + '|' + $target.key + '|' + [Uri]::EscapeDataString($target.name) }
    if ($target.kind -eq 'folder') { return 'folder|' + $target.scope + '|' + [Uri]::EscapeDataString($target.name) }
    if ($target.kind -eq 'uwp') { return 'uwp|' + [Uri]::EscapeDataString($target.family) + '|' + [Uri]::EscapeDataString($target.task) }
    throw 'Startup target not allowed.'
}
function Target-Location($target) {
    if ($target.kind -eq 'registry') {
        if ($target.hive -notin @('HKCU', 'HKLM') -or $target.view -notin @('Registry64', 'Registry32') -or $target.key -ne 'Run' -or [string]::IsNullOrEmpty($target.name) -or $target.name.Contains([char]0)) { throw 'Registry startup target not allowed.' }
        $bucket = 'Run'
        if ($target.view -eq 'Registry32' -and [Environment]::Is64BitOperatingSystem) { $bucket = 'Run32' }
        return @{ hive = $target.hive; view = 'Registry64'; key = "$approvalRoot\$bucket"; name = $target.name }
    }
    if ($target.kind -eq 'folder') {
        if ($target.scope -notin @('user', 'common') -or [string]::IsNullOrEmpty($target.name) -or $target.name -match '[\\/:\x00]' -or $target.name -in @('.', '..')) { throw 'Startup folder target not allowed.' }
        $hive = 'HKCU'
        if ($target.scope -eq 'common') { $hive = 'HKLM' }
        return @{ hive = $hive; view = 'Registry64'; key = "$approvalRoot\StartupFolder"; name = $target.name }
    }
    if ($target.kind -eq 'uwp') {
        if ($target.family -notmatch '^[A-Za-z0-9][A-Za-z0-9.\-]*_[A-Za-z0-9]+$' -or [string]::IsNullOrEmpty($target.task) -or $target.task -match '[\\/\x00]' -or $target.task -in @('.', '..')) { throw 'Packaged startup target not allowed.' }
        return @{ hive = 'HKCU'; view = 'Registry64'; key = "$uwpRoot\$($target.family)\$($target.task)"; name = 'State' }
    }
    throw 'Startup target not allowed.'
}
function Read-Snapshot($target) {
    $location = Target-Location $target
    $base = Open-Base $location.hive $location.view
    try {
        $key = $base.OpenSubKey($location.key)
        try {
            if ($null -eq $key -or $key.GetValueNames() -notcontains $location.name) { return @{ target = $target; exists = $false; type = $null; value = $null } }
            $type = $key.GetValueKind($location.name).ToString()
            $value = $key.GetValue($location.name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
            if ($type -eq 'Binary') { $value = [Convert]::ToBase64String($value) }
            return @{ target = $target; exists = $true; type = $type; value = $value }
        } finally { if ($key) { $key.Dispose() } }
    } finally { $base.Dispose() }
}
function Approval-State($snapshot) {
    if ($snapshot.target.kind -eq 'uwp') {
        if (!$snapshot.exists -or $snapshot.type -ne 'DWord') { return @{ enabled = $null; status = 'unknown'; canToggle = $false } }
        switch ([long]$snapshot.value) {
            0 { return @{ enabled = $false; status = 'disabled'; canToggle = $true } }
            1 { return @{ enabled = $false; status = 'disabledByUser'; canToggle = $true } }
            2 { return @{ enabled = $true; status = 'enabled'; canToggle = $true } }
            3 { return @{ enabled = $false; status = 'disabledByPolicy'; canToggle = $false } }
            4 { return @{ enabled = $true; status = 'enabledByPolicy'; canToggle = $false } }
            default { return @{ enabled = $null; status = 'unknown'; canToggle = $false } }
        }
    }
    if (!$snapshot.exists) { return @{ enabled = $true; status = 'enabled'; canToggle = $true } }
    if ($snapshot.type -eq 'Binary') {
        $bytes = [Convert]::FromBase64String($snapshot.value)
        if ($bytes.Length -eq 12 -and $bytes[1] -eq 0 -and $bytes[2] -eq 0 -and $bytes[3] -eq 0) {
            if ($bytes[0] -eq 3) { return @{ enabled = $false; status = 'disabled'; canToggle = $true } }
            if ($bytes[0] -eq 2 -and @($bytes[4..11] | Where-Object { $_ -ne 0 }).Count -eq 0) { return @{ enabled = $true; status = 'enabled'; canToggle = $true } }
        }
    }
    return @{ enabled = $null; status = 'unknown'; canToggle = $false }
}
function Resolve-CommandPath([string]$command) {
    if ([string]::IsNullOrWhiteSpace($command)) { return $null }
    $expanded = [Environment]::ExpandEnvironmentVariables($command.Trim())
    $candidate = $null
    if ($expanded -match '^"([^"\r\n]+)"(?:\s|$)') { $candidate = $matches[1] }
    elseif ($expanded -match '^([A-Za-z]:\\[^"\r\n]*?\.(?:exe|com|bat|cmd))(?=\s|$)') { $candidate = $matches[1] }
    if ($candidate -and $candidate -match '^[A-Za-z]:\\' -and [IO.File]::Exists($candidate)) { return [IO.Path]::GetFullPath($candidate) }
    return $null
}
function Publisher($file) {
    if (!$file -or $file -notmatch '^[A-Za-z]:\\' -or ![IO.File]::Exists($file)) { return $null }
    try {
        $signature = Get-AuthenticodeSignature -LiteralPath $file
        if ($signature.Status -eq 'Valid' -and $signature.SignerCertificate) { return $signature.SignerCertificate.Subject }
        $company = [Diagnostics.FileVersionInfo]::GetVersionInfo($file).CompanyName
        if ($company) { return $company }
    } catch { $script:warnings.Add("Publisher metadata ($file): $($_.Exception.Message)") }
    return $null
}
function Add-Entry($target, $name, $source, $command, $file, $publisher, $readOnly) {
    $snapshot = $null
    $state = @{ enabled = $null; status = 'unknown'; canToggle = $false }
    if (!$readOnly) {
        try { $snapshot = Read-Snapshot $target; $state = Approval-State $snapshot }
        catch { $script:warnings.Add("${source}: no se pudo leer la aprobación de ${name}: $($_.Exception.Message)") }
    }
    if ($state.status -eq 'unknown') { $script:warnings.Add("${source}: ${name} tiene un estado de inicio desconocido o no compatible; es de solo lectura.") }
    $script:items.Add(@{ id = (Entry-Id $target); name = $name; kind = $target.kind; source = $source; command = $command; path = $file; publisher = $publisher; enabled = $state.enabled; status = $state.status; canToggle = $state.canToggle; canReveal = [bool]($file -and [IO.File]::Exists($file)); snapshot = $snapshot })
}
function Inventory {
    $successfulSources = 0
    $script:warnings.Add('StartupApproved es una interfaz de compatibilidad no documentada de Windows. Solo se pueden cambiar los formatos conocidos de 12 bytes (activado/desactivado); los estados desconocidos son de solo lectura. Se conservan los datos originales para poder recuperarlos. Las entradas RunOnce se muestran como solo lectura porque sus reglas de aprobación no están verificadas.')
    $views = @('Registry64')
    if ([Environment]::Is64BitOperatingSystem) { $views += 'Registry32' }
    foreach ($hive in @('HKCU', 'HKLM')) {
        foreach ($view in $views) {
            foreach ($run in @('Run', 'RunOnce')) {
                $source = "$hive $run ($view)"
                try {
                    $base = Open-Base $hive $view
                    try {
                        $key = $base.OpenSubKey("$runRoot\$run")
                        $successfulSources++
                        try {
                            if ($key) {
                                foreach ($name in $key.GetValueNames()) {
                                    try {
                                        $command = [string]$key.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
                                        $file = Resolve-CommandPath $command
                                        Add-Entry @{ kind = 'registry'; hive = $hive; view = $view; key = $run; name = $name } $name $source $command $file (Publisher $file) ($run -eq 'RunOnce' -or [string]::IsNullOrEmpty($name))
                                    } catch { $script:warnings.Add("${source}: ${name}: $($_.Exception.Message)") }
                                }
                            }
                        } finally { if ($key) { $key.Dispose() } }
                    } finally { if ($base) { $base.Dispose() } }
                } catch { $script:warnings.Add("${source}: $($_.Exception.Message)") }
            }
        }
    }
    foreach ($scope in @('user', 'common')) {
        $source = "Startup folder ($scope)"
        try {
            $special = [Environment+SpecialFolder]::Startup
            if ($scope -eq 'common') { $special = [Environment+SpecialFolder]::CommonStartup }
            $folder = [Environment]::GetFolderPath($special)
            if (!$folder -or ![IO.Directory]::Exists($folder)) { throw 'Startup directory is unavailable.' }
            $files = @(Get-ChildItem -LiteralPath $folder -File -Force -ErrorAction Stop)
            $successfulSources++
            foreach ($file in $files) {
                if ($file.Name -ieq 'desktop.ini') { continue }
                $command = $file.FullName
                $publisherFile = $file.FullName
                if ($file.Extension -ieq '.lnk') {
                    try {
                        $shell = New-Object -ComObject WScript.Shell
                        try {
                            $shortcut = $shell.CreateShortcut($file.FullName)
                            try { $command = '"' + $shortcut.TargetPath + '" ' + $shortcut.Arguments; $publisherFile = $shortcut.TargetPath }
                            finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shortcut) }
                        } finally { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell) }
                    } catch { $script:warnings.Add("${source}: shortcut metadata $($file.Name): $($_.Exception.Message)") }
                }
                Add-Entry @{ kind = 'folder'; scope = $scope; name = $file.Name } $file.BaseName $source $command $file.FullName (Publisher $publisherFile) $false
            }
        } catch { $script:warnings.Add("${source}: $($_.Exception.Message)") }
    }
    try {
        $packages = @(Get-AppxPackage -ErrorAction Stop)
        $successfulSources++
        foreach ($package in $packages) {
            try {
                $manifest = Get-AppxPackageManifest -Package $package.PackageFullName -ErrorAction Stop
                foreach ($extension in $manifest.SelectNodes("//*[local-name()='Extension' and @Category='windows.startupTask']")) {
                    foreach ($task in $extension.SelectNodes(".//*[local-name()='StartupTask']")) {
                        $taskId = $task.GetAttribute('TaskId')
                        $name = $task.GetAttribute('DisplayName')
                        if (!$name -or $name.StartsWith('ms-resource:')) { $name = "$($package.Name) ($taskId)" }
                        $executable = $extension.GetAttribute('Executable')
                        if (!$executable) { $executable = $extension.ParentNode.ParentNode.GetAttribute('Executable') }
                        $file = $null
                        if ($executable -and $package.InstallLocation) {
                            $candidate = [IO.Path]::GetFullPath([IO.Path]::Combine($package.InstallLocation, $executable))
                            if ($candidate.StartsWith($package.InstallLocation.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) -and [IO.File]::Exists($candidate)) { $file = $candidate }
                        }
                        Add-Entry @{ kind = 'uwp'; family = $package.PackageFamilyName; task = $taskId } $name "Packaged StartupTask ($($package.PackageFamilyName))" $executable $file $package.Publisher $false
                    }
                }
            } catch { $script:warnings.Add("Packaged StartupTask ($($package.PackageFullName)): $($_.Exception.Message)") }
        }
    } catch { $script:warnings.Add("Packaged StartupTask inventory: $($_.Exception.Message)") }
    if ($successfulSources -eq 0) { throw ('Startup inventory is unavailable: ' + ($script:warnings -join '; ')) }
    return @{ items = @($script:items.ToArray()); warnings = @($script:warnings.ToArray()) }
}
function Same-Snapshot($left, $right) {
    return $left.exists -eq $right.exists -and $left.type -eq $right.type -and (ConvertTo-Json -InputObject $left.value -Compress) -ceq (ConvertTo-Json -InputObject $right.value -Compress)
}
function Write-Snapshot($snapshot) {
    $location = Target-Location $snapshot.target
    if ($snapshot.exists -isnot [bool]) { throw 'Invalid saved approval presence.' }
    if (!$snapshot.exists -and ($null -ne $snapshot.type -or $null -ne $snapshot.value)) { throw 'Invalid saved absent approval.' }
    $value = $null
    if ($snapshot.exists) {
        if ($snapshot.target.kind -eq 'uwp') {
            if ($snapshot.type -ne 'DWord' -or [long]$snapshot.value -notin @(0, 1, 2)) { throw 'Saved packaged startup state is not writable.' }
            $value = [int]$snapshot.value
        } else {
            if ($snapshot.type -ne 'Binary' -or !(Approval-State $snapshot).canToggle) { throw 'Saved startup approval format is not supported.' }
            $value = [Convert]::FromBase64String($snapshot.value)
        }
    }
    $base = Open-Base $location.hive $location.view
    try {
        if ($snapshot.exists) {
            $key = $base.CreateSubKey($location.key)
            try { $key.SetValue($location.name, $value, [Microsoft.Win32.RegistryValueKind]([Enum]::Parse([Microsoft.Win32.RegistryValueKind], $snapshot.type))) } finally { $key.Dispose() }
        } else {
            $key = $base.OpenSubKey($location.key, $true)
            if ($key) { try { $key.DeleteValue($location.name, $false) } finally { $key.Dispose() } }
        }
    } finally { $base.Dispose() }
    if (!(Same-Snapshot (Read-Snapshot $snapshot.target) $snapshot)) { throw 'Windows did not preserve the requested approval state.' }
}

if ($request.operation -eq 'list') { return Inventory }
if ($request.operation -notin @('setEnabled', 'restore')) { throw 'Startup operation not allowed.' }
if ($request.operation -eq 'setEnabled') {
    if ($request.enabled -isnot [bool]) { throw 'Invalid enabled state.' }
    $inventory = Inventory
    $entry = @($inventory.items | Where-Object { $_.id -ceq $request.id })
    if ($entry.Count -ne 1 -or !$entry[0].canToggle) { throw 'Startup entry missing, policy-controlled or unsupported.' }
    $current = $entry[0].snapshot
    if (!(Same-Snapshot $current $request.expected) -or (Entry-Id $request.expected.target) -cne $request.id) { throw 'Startup approval changed; refresh before retrying.' }
    $target = $current.target
    if ($target.kind -eq 'uwp') {
        $value = 0
        if ($request.enabled) { $value = 2 }
        $desired = @{ target = $target; exists = $true; type = 'DWord'; value = $value }
    } else {
        $bytes = New-Object byte[] 12
        $bytes[0] = 2
        if (!$request.enabled) { $bytes[0] = 3; [BitConverter]::GetBytes([DateTime]::UtcNow.ToFileTimeUtc()).CopyTo($bytes, 4) }
        $desired = @{ target = $target; exists = $true; type = 'Binary'; value = [Convert]::ToBase64String($bytes) }
    }
    Write-Snapshot $desired
} else {
    $snapshot = $request.snapshot
    if ((Entry-Id $snapshot.target) -cne $request.id) { throw 'Saved startup target does not match the exact identifier.' }
    $current = Read-Snapshot $snapshot.target
    if ($current.exists -and !(Approval-State $current).canToggle) { throw 'Current startup state is policy-controlled or unsupported; restoration is read-only.' }
    Write-Snapshot $snapshot
}
return @{ success = $true }
