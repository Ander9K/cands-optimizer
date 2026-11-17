# Current-user AppX inventory only. No family/name-based removal and no other-user scope.
function Get-CurrentPackages {
    @(Get-AppxPackage -PackageTypeFilter Main,Bundle -ErrorAction Stop)
}

function Get-ProtectedReason($package) {
    if ($package.IsFramework) { return 'Framework compartido por otras aplicaciones.' }
    if ($package.NonRemovable) { return 'Windows marca este paquete como no extraíble.' }
    if ([string]$package.SignatureKind -eq 'System') { return 'Componente del sistema Windows.' }
    # Infrastructure protection, deliberately not a list of supposedly safe applications.
    $infrastructure = '^(?:Microsoft\.(?:WindowsStore|StorePurchaseApp|DesktopAppInstaller|SecHealthUI|AAD\.BrokerPlugin|AccountsControl|LockApp|Windows\.(?:ShellExperienceHost|StartMenuExperienceHost|CloudExperienceHost|SecHealthUI|Apprep\.ChxApp|AssignedAccessLockApp|CapturePicker|ContentDeliveryManager|CredDialogHost|OOBENetworkCaptivePortal|OOBENetworkConnectionFlow|ParentalControls|PeopleExperienceHost|PinningConfirmationDialog|SecureAssessmentBrowser|XGpuEjectDialog))|MicrosoftWindows\.(?:Client\..+|UndockedDevKit)|Windows\.(?:SecHealthUI|PrintDialog)|Microsoft\.Win32WebViewHost)$'
    if ([string]$package.Name -match $infrastructure) { return 'Componente esencial de Windows, seguridad, Store o instalación.' }
    if ($null -eq $package.NonRemovable -or $null -eq $package.IsFramework) { return 'Windows no confirmó las restricciones de este paquete.' }
    return $null
}

function Convert-Package($package) {
    $reason = Get-ProtectedReason $package
    $displayName = [string]$package.Name
    # Resource identifiers are not human-readable labels; keep the actual identity as fallback.
    try {
        $manifest = Get-AppxPackageManifest -Package $package.PackageFullName -ErrorAction Stop
        $label = [string]$manifest.Package.Properties.DisplayName
        if ($label -and $label -notmatch '^ms-resource:') { $displayName = $label }
    } catch { }
    return @{
        id = [string]$package.PackageFullName
        name = [string]$package.Name
        displayName = $displayName
        familyName = [string]$package.PackageFamilyName
        publisher = [string]$package.Publisher
        version = [string]$package.Version
        location = [string]$package.InstallLocation
        architecture = [string]$package.Architecture
        signatureKind = [string]$package.SignatureKind
        isBundle = [bool]$package.IsBundle
        isFramework = [bool]$package.IsFramework
        nonRemovable = [bool]$package.NonRemovable
        canRemove = [bool](-not $reason)
        protectedReason = $reason
        risk = $(if ($reason) { 'protected' } else { 'review' })
    }
}

function Get-ExactPackage([string]$id) {
    $matches = @(Get-CurrentPackages | Where-Object { $_.PackageFullName -ceq $id })
    if ($matches.Count -ne 1) { throw 'El paquete exacto ya no está instalado. Actualiza el inventario.' }
    return $matches[0]
}

function Get-MatchingProvisioned($package) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    try {
        $principal = New-Object Security.Principal.WindowsPrincipal($identity)
        if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
            throw 'Se necesitan permisos de administrador para cambiar el aprovisionamiento.'
        }
    } finally { $identity.Dispose() }
    if (-not $package.PublisherId) { throw 'No se pudo confirmar el editor del paquete para el aprovisionamiento.' }
    # Online inventory is read before ANY current-user mutation. Version may differ for future users.
    $online = @(Get-AppxProvisionedPackage -Online -ErrorAction Stop)
    $matching = @($online | Where-Object {
        $parts = ([string]$_.PackageName).Split('_')
        $parts.Count -eq 5 -and $parts[0] -ceq [string]$package.Name -and $parts[4] -ceq [string]$package.PublisherId
    } | ForEach-Object { [string]$_.PackageName } | Sort-Object -Unique)
    return $matching
}

if ($request.operation -eq 'list') {
    $items = @(Get-CurrentPackages | ForEach-Object { Convert-Package $_ })
    return @{ items = $items; warnings = @() }
}

if ($request.operation -notin @('preflight', 'remove', 'verify')) { throw 'Operación de paquetes no permitida.' }
if ($request.id -isnot [string] -or -not $request.id -or $request.id.Length -gt 512 -or $request.id -match '[\x00\r\n]') { throw 'Identidad de paquete no válida.' }
if ($request.operation -eq 'verify') {
    # Read-only reconciliation accepts recorded identities, never paths or commands.
    $identityParts = $request.id.Split('_')
    if ($identityParts.Count -ne 5 -or $request.familyName -isnot [string] -or
        $request.familyName -cne ($identityParts[0] + '_' + $identityParts[4])) {
        throw 'La identidad registrada del paquete no coincide con su familia.'
    }
    $targetIds = @($request.provisionedIds)
    foreach ($targetId in $targetIds) {
        if ($targetId -isnot [string]) { throw 'Identidad de aprovisionamiento registrada no válida.' }
        $targetParts = $targetId.Split('_')
        if ($targetParts.Count -ne 5 -or $targetParts[0] -cne $identityParts[0] -or $targetParts[4] -cne $identityParts[4]) {
            throw 'La identidad de aprovisionamiento no coincide con la familia registrada.'
        }
    }
    $installed = @(Get-CurrentPackages)
    $present = @($installed | Where-Object { $_.PackageFullName -ceq $request.id }).Count -gt 0
    $familyPackages = @($installed | Where-Object { $_.PackageFamilyName -ceq $request.familyName } | ForEach-Object {
        @{ id = [string]$_.PackageFullName; version = [string]$_.Version }
    })
    $online = @()
    # A failed online inventory throws: unknown provisioning must not be reported absent.
    if ($targetIds.Count -gt 0) { $online = @(Get-AppxProvisionedPackage -Online -ErrorAction Stop) }
    $provisionedState = @($targetIds | ForEach-Object {
        $targetId = $_
        @{ packageName = $targetId; present = [bool](@($online | Where-Object { $_.PackageName -ceq $targetId }).Count -gt 0) }
    })
    return @{
        currentUser = @{ id = [string]$request.id; present = [bool]$present }
        provisioned = $provisionedState
        familyPackages = $familyPackages
    }
}
if ($request.removeProvisioned -isnot [bool]) { throw 'La opción de aprovisionamiento debe ser booleana.' }
$package = Get-ExactPackage $request.id
$reason = Get-ProtectedReason $package
# Return protected inventory to the JS layer too, but never permit the native mutation.
if ($request.operation -eq 'remove' -and $reason) { throw "Paquete protegido: $reason" }
$provisioned = @()
if ($request.removeProvisioned -and -not $reason) { $provisioned = @(Get-MatchingProvisioned $package) }
if ($request.operation -eq 'preflight') {
    return @{ item = (Convert-Package $package); provisioned = $provisioned }
}

# Exact provisioned IDs are journaled by the caller. Refuse changed inventory rather than
# uninstalling anything not included in the persisted intent.
$expected = @($request.provisionedIds)
if ($expected.Count -ne $provisioned.Count) { throw 'El inventario de aprovisionamiento cambió. No se han realizado cambios.' }
for ($index = 0; $index -lt $expected.Count; $index++) {
    if ($expected[$index] -isnot [string] -or $expected[$index] -cne $provisioned[$index]) {
        throw 'El inventario de aprovisionamiento cambió. No se han realizado cambios.'
    }
}

$currentUser = @{ status = 'notAttempted' }
$outcomes = @($provisioned | ForEach-Object { @{ packageName = $_; status = 'notAttempted' } })
try {
    Remove-AppxPackage -Package ([string]$package.PackageFullName) -ErrorAction Stop | Out-Null
    $remaining = @(Get-CurrentPackages | Where-Object { $_.PackageFullName -ceq $request.id })
    if ($remaining.Count -ne 0) {
        $currentUser = @{ status = 'failed'; error = 'Windows sigue mostrando el paquete instalado para el usuario actual.' }
    } else { $currentUser = @{ status = 'removed' } }
} catch {
    $nativeError = $_.Exception.Message
    # Removal may have happened before a reporting error. Never promise that an error undid it.
    try {
        $remaining = @(Get-CurrentPackages | Where-Object { $_.PackageFullName -ceq $request.id })
        if ($remaining.Count -eq 0) { $currentUser = @{ status = 'removed'; warning = $nativeError } }
        else { $currentUser = @{ status = 'failed'; error = $nativeError } }
    } catch { $currentUser = @{ status = 'unknown'; error = $nativeError } }
}

if ($currentUser.status -eq 'removed') {
    foreach ($outcome in $outcomes) {
        try {
            Remove-AppxProvisionedPackage -Online -PackageName $outcome.packageName -ErrorAction Stop | Out-Null
            $remaining = @(Get-AppxProvisionedPackage -Online -ErrorAction Stop | Where-Object { $_.PackageName -ceq $outcome.packageName })
            if ($remaining.Count -eq 0) { $outcome.status = 'removed' }
            else { $outcome.status = 'failed'; $outcome.error = 'El paquete continúa aprovisionado para futuros usuarios.' }
        } catch {
            $nativeError = $_.Exception.Message
            try {
                $remaining = @(Get-AppxProvisionedPackage -Online -ErrorAction Stop | Where-Object { $_.PackageName -ceq $outcome.packageName })
                if ($remaining.Count -eq 0) { $outcome.status = 'removed'; $outcome.warning = $nativeError }
                else { $outcome.status = 'failed'; $outcome.error = $nativeError }
            } catch { $outcome.status = 'unknown'; $outcome.error = $nativeError }
        }
    }
}
$success = $currentUser.status -eq 'removed' -and @($outcomes | Where-Object { $_.status -ne 'removed' }).Count -eq 0
return @{ success = [bool]$success; currentUser = $currentUser; provisioned = $outcomes }
