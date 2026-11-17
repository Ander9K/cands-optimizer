import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('service helper restores an explicit delayed-start DWORD zero in isolated HKCU state', { skip: process.platform !== 'win32' }, () => {
  const sourcePath = fileURLToPath(new URL('../src/engine/windows/services.ps1', import.meta.url)).replaceAll("'", "''");
  const script = `
$source = [System.IO.File]::ReadAllText('${sourcePath}')
$tokens = $null; $parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseInput($source, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count -gt 0) { throw 'Service script did not parse.' }
$definitions = @($ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -in @('Get-DelayedAutoStartInfo', 'Set-DelayedAutoStart') }, $true))
if ($definitions.Count -ne 2) { throw 'Delayed-start helper functions were not found.' }
foreach ($definition in $definitions) { . ([scriptblock]::Create($definition.Extent.Text)) }
$hive = [Microsoft.Win32.RegistryHive]::CurrentUser
$registry = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, [Microsoft.Win32.RegistryView]::Default)
$root = 'Software\\CandsOptimizer\\ServiceHelperTests\\' + [Guid]::NewGuid().ToString('N')
$serviceName = 'ExampleSvc'
$key = $null
try {
    $key = $registry.CreateSubKey("$root\\$serviceName")
    if ($null -eq $key) { throw 'Could not create isolated test key.' }
    $key.SetValue('DelayedAutoStart', 0, [Microsoft.Win32.RegistryValueKind]::DWord)
    $key.Flush(); $key.Dispose(); $key = $null

    $original = [pscustomobject]@{ delayedAutoStartPresent = $true; delayedAutoStartValue = 0; delayedAutoStartKind = 'DWord' }
    Set-DelayedAutoStart $serviceName $true $null $hive $root
    $changed = Get-DelayedAutoStartInfo $serviceName $hive $root
    if (-not $changed.present -or $changed.value -ne 1 -or $changed.kind -cne 'DWord') { throw 'Delayed startup was not written as DWORD 1.' }

    Set-DelayedAutoStart $serviceName $false $original $hive $root
    $restored = Get-DelayedAutoStartInfo $serviceName $hive $root
    if (-not $restored.present -or $restored.value -ne 0 -or $restored.kind -cne 'DWord') { throw 'Original explicit DWORD 0 was not restored.' }

    $absent = [pscustomobject]@{ delayedAutoStartPresent = $false; delayedAutoStartValue = $null; delayedAutoStartKind = $null }
    Set-DelayedAutoStart $serviceName $true $null $hive $root
    Set-DelayedAutoStart $serviceName $false $absent $hive $root
    $restoredAbsent = Get-DelayedAutoStartInfo $serviceName $hive $root
    if ($restoredAbsent.present) { throw 'Originally absent delayed-start value was not removed.' }
    Write-Output 'Delayed-start registry restoration verified.'
} finally {
    if ($null -ne $key) { $key.Dispose() }
    $registry.DeleteSubKeyTree($root, $false)
    $registry.Dispose()
}
`;
  const output = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true });
  assert.match(output, /Delayed-start registry restoration verified\./);
});
