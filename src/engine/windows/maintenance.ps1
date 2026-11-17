function Convert-ToIsoDate($value) {
    if ($null -eq $value) { return $null }
    if ($value -is [datetime]) { return $value.ToUniversalTime().ToString('o') }
    return [System.Management.ManagementDateTimeConverter]::ToDateTime([string]$value).ToUniversalTime().ToString('o')
}

function Get-RestorePointItems {
    $points = @(Get-CimInstance -Namespace 'root/default' -ClassName SystemRestore -ErrorAction Stop)
    return @($points | Sort-Object SequenceNumber -Descending | ForEach-Object {
        @{
            id = [string]$_.SequenceNumber
            description = [string]$_.Description
            createdAt = Convert-ToIsoDate $_.CreationTime
            type = $_.RestorePointType
        }
    })
}

function Initialize-MaintenanceNative {
    if ('CandsMaintenanceNative' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class CandsMaintenanceNative {
    [StructLayout(LayoutKind.Sequential)]
    public struct RecycleBinInfo {
        public uint cbSize;
        public long bytes;
        public long count;
    }
    // shellapi.h uses one-byte packing for 32-bit callers only.
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    private struct RecycleBinInfo32 {
        public uint cbSize;
        public long bytes;
        public long count;
    }


    public sealed class ActivePowerPlan {
        public string id;
        public string name;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int SHQueryRecycleBinW(string root, ref RecycleBinInfo info);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, EntryPoint = "SHQueryRecycleBinW")]
    private static extern int SHQueryRecycleBin32(string root, ref RecycleBinInfo32 info);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int SHEmptyRecycleBinW(IntPtr window, string root, uint flags);
    [DllImport("powrprof.dll")]
    private static extern uint PowerGetActiveScheme(IntPtr rootKey, out IntPtr scheme);
    [DllImport("powrprof.dll", CharSet = CharSet.Unicode)]
    private static extern uint PowerReadFriendlyName(IntPtr rootKey, ref Guid scheme, IntPtr subgroup, IntPtr setting, byte[] buffer, ref uint size);
    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr memory);

    private static void CheckHResult(int result, string operation) {
        if (result < 0) throw new COMException(operation + " failed (HRESULT 0x" + unchecked((uint)result).ToString("X8") + ").", result);
    }

    public static RecycleBinInfo QueryRecycleBin() {
        if (IntPtr.Size == 4) {
            var info32 = new RecycleBinInfo32();
            info32.cbSize = (uint)Marshal.SizeOf(typeof(RecycleBinInfo32));
            CheckHResult(SHQueryRecycleBin32(null, ref info32), "SHQueryRecycleBinW");
            return new RecycleBinInfo { cbSize = info32.cbSize, bytes = info32.bytes, count = info32.count };
        }
        var info = new RecycleBinInfo();
        info.cbSize = (uint)Marshal.SizeOf(typeof(RecycleBinInfo));
        // NULL requests the current user's Recycle Bin across all drives.
        CheckHResult(SHQueryRecycleBinW(null, ref info), "SHQueryRecycleBinW");
        return info;
    }

    public static void EmptyRecycleBin() {
        // Caller provides irreversible confirmation; suppress Shell confirmation,
        // progress UI and sound only. Never enumerate or delete $Recycle.Bin.
        CheckHResult(SHEmptyRecycleBinW(IntPtr.Zero, null, 0x1 | 0x2 | 0x4), "SHEmptyRecycleBinW");
    }

    public static ActivePowerPlan ReadActivePowerPlan() {
        IntPtr memory;
        uint result = PowerGetActiveScheme(IntPtr.Zero, out memory);
        if (result != 0) throw new Win32Exception((int)result);
        try {
            Guid scheme = (Guid)Marshal.PtrToStructure(memory, typeof(Guid));
            uint size = 0;
            result = PowerReadFriendlyName(IntPtr.Zero, ref scheme, IntPtr.Zero, IntPtr.Zero, null, ref size);
            if (result != 0 && result != 234) throw new Win32Exception((int)result);
            var buffer = new byte[size];
            result = PowerReadFriendlyName(IntPtr.Zero, ref scheme, IntPtr.Zero, IntPtr.Zero, buffer, ref size);
            if (result != 0) throw new Win32Exception((int)result);
            return new ActivePowerPlan { id = scheme.ToString(), name = Encoding.Unicode.GetString(buffer, 0, (int)size).TrimEnd('\0') };
        } finally {
            LocalFree(memory);
        }
    }
}
'@ -ErrorAction Stop
}

switch ([string]$request.operation) {
    'info' {
        $warnings = New-Object 'System.Collections.Generic.List[string]'
        $system = @{
            caption = $null; version = $null; build = $null; architecture = $null
            installedAt = $null; lastBootAt = $null; uptimeSeconds = $null
        }
        try {
            $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop
            $system.caption = $os.Caption
            $system.version = $os.Version
            $system.build = $os.BuildNumber
            $system.architecture = $os.OSArchitecture
            $system.installedAt = Convert-ToIsoDate $os.InstallDate
            $system.lastBootAt = Convert-ToIsoDate $os.LastBootUpTime
            if ($null -ne $os.LastBootUpTime) {
                $boot = [datetime]::Parse($system.lastBootAt).ToUniversalTime()
                $system.uptimeSeconds = [math]::Floor(([datetime]::UtcNow - $boot).TotalSeconds)
            }
        } catch { $warnings.Add('Operating system inventory: ' + $_.Exception.Message) }

        $powerPlan = $null
        try {
            Initialize-MaintenanceNative
            $plan = [CandsMaintenanceNative]::ReadActivePowerPlan()
            $powerPlan = @{ id = $plan.id; name = $plan.name }
        } catch { $warnings.Add('Active power scheme: ' + $_.Exception.Message) }

        $volumes = @()
        try {
            $volumes = @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType = 2 OR DriveType = 3 OR DriveType = 5 OR DriveType = 6' -ErrorAction Stop | Sort-Object DeviceID | ForEach-Object {
                @{
                    id = [string]$_.DeviceID
                    root = [string]$_.DeviceID + '\'
                    label = $_.VolumeName
                    fileSystem = $_.FileSystem
                    totalBytes = $(if ($null -eq $_.Size) { $null } else { [long]$_.Size })
                    freeBytes = $(if ($null -eq $_.FreeSpace) { $null } else { [long]$_.FreeSpace })
                }
            })
        } catch { $warnings.Add('Local volume inventory: ' + $_.Exception.Message) }
        return @{ system = $system; powerPlan = $powerPlan; volumes = $volumes; warnings = @($warnings.ToArray()) }
    }
    'restorePoints' {
        return @{ items = @(Get-RestorePointItems) }
    }
    'createRestorePoint' {
        $description = [string]$request.description
        if ([string]::IsNullOrWhiteSpace($description) -or $description.Length -gt 256 -or $description -match '[\x00-\x1f\x7f]') {
            throw 'Restore point description must contain 1-256 characters without control characters.'
        }
        # Use Windows' policy and frequency limits unchanged. Never enable
        # protection or modify SystemRestorePointCreationFrequency implicitly.
        $result = Invoke-CimMethod -Namespace 'root/default' -ClassName SystemRestore -MethodName CreateRestorePoint -Arguments @{
            Description = $description
            RestorePointType = [uint32]12
            EventType = [uint32]100
        } -ErrorAction Stop
        if ($null -eq $result.ReturnValue -or [uint32]$result.ReturnValue -ne 0) {
            return @{ success = $false; error = 'Windows refused restore point creation (SystemRestore code ' + [string]$result.ReturnValue + '). Protection and throttle settings were not changed.' }
        }
        # The JS owner compares pre/post inventories before reporting success.
        return @{ success = $true }
    }
    'recycleBin' {
        Initialize-MaintenanceNative
        $info = [CandsMaintenanceNative]::QueryRecycleBin()
        return @{ bytes = $info.bytes; count = $info.count }
    }
    'emptyRecycleBin' {
        Initialize-MaintenanceNative
        [CandsMaintenanceNative]::EmptyRecycleBin()
        $info = [CandsMaintenanceNative]::QueryRecycleBin()
        return @{ success = $true; remaining = @{ bytes = $info.bytes; count = $info.count } }
    }
    default { throw 'Unsupported maintenance operation.' }
}
