# Task Scheduler COM uses literal folder/task names; no wildcard cmdlets or shell commands.
$service = New-Object -ComObject 'Schedule.Service'
[void]$service.Connect()

function Assert-TaskId([string]$id) {
    if ([string]::IsNullOrEmpty($id) -or $id -notmatch '^\\[^\\]+(\\[^\\]+)*$' -or $id -match '[\x00-\x1f/*?]' -or @($id.Split('\') | Where-Object { $_ -eq '.' -or $_ -eq '..' }).Count -gt 0) {
        throw 'A complete literal task path is required.'
    }
}

function Get-TaskLocation([string]$id) {
    Assert-TaskId $id
    $index = $id.LastIndexOf('\')
    $folder = '\'
    if ($index -gt 0) { $folder = $id.Substring(0, $index) }
    return @{ folder = $folder; name = $id.Substring($index + 1) }
}

function Find-ExactTask([string]$id) {
    $location = Get-TaskLocation $id
    try {
        $folder = $service.GetFolder($location.folder)
        $task = $folder.GetTask($location.name)
        if ([string]$task.Path -cne $id) { throw 'The exact task path was not found; no changes were made.' }
        return $task
    } catch {
        # Do not turn access-denied or service errors into a missing task.
        $exception = $_.Exception
        while ($exception.InnerException) { $exception = $exception.InnerException }
        if ($exception.HResult -eq -2147024894 -or $exception.HResult -eq -2147024893) { return $null }
        throw
    }
}

function Get-TaskItem($task) {
    $definition = $task.Definition
    $actions = @()
    foreach ($action in $definition.Actions) {
        switch ([int]$action.Type) {
            0 { $actions += @{ type = 'exec'; path = [string]$action.Path; arguments = [string]$action.Arguments; workingDirectory = [string]$action.WorkingDirectory } }
            5 { $actions += @{ type = 'comHandler'; classId = [string]$action.ClassId; data = [string]$action.Data } }
            default { $actions += @{ type = 'other'; nativeType = [int]$action.Type } }
        }
    }
    $triggerNames = @{ 0 = 'Event'; 1 = 'Time'; 2 = 'Daily'; 3 = 'Weekly'; 4 = 'Monthly'; 5 = 'Monthly day of week'; 6 = 'Idle'; 7 = 'Registration'; 8 = 'Boot'; 9 = 'Logon'; 11 = 'Session state change'; 12 = 'Custom' }
    $triggers = @()
    $startup = $false
    foreach ($trigger in $definition.Triggers) {
        $type = [int]$trigger.Type
        if ($type -eq 8 -or $type -eq 9) { $startup = $true }
        $label = $triggerNames[$type]
        if (-not $label) { $label = "Unknown ($type)" }
        $triggers += "$label; enabled=$([bool]$trigger.Enabled); start=$([string]$trigger.StartBoundary); end=$([string]$trigger.EndBoundary)"
    }
    $states = @{ 0 = 'Unknown'; 1 = 'Disabled'; 2 = 'Queued'; 3 = 'Ready'; 4 = 'Running' }
    $location = Get-TaskLocation ([string]$task.Path)
    return @{
        id = [string]$task.Path; name = [string]$task.Name; folder = $location.folder
        enabled = [bool]$task.Enabled; state = $states[[int]$task.State]
        author = [string]$definition.RegistrationInfo.Author; description = [string]$definition.RegistrationInfo.Description
        actions = @($actions); triggers = @($triggers); startup = $startup
        needsCredentials = ([int]$definition.Principal.LogonType -in @(1, 6))
    }
}

function Get-TaskSnapshot($task) {
    $principal = $task.Definition.Principal
    return @{
        id = [string]$task.Path; enabled = [bool]$task.Enabled; xml = [string]$task.Xml
        principal = @{ userId = [string]$principal.UserId; groupId = [string]$principal.GroupId; logonType = [int]$principal.LogonType; runLevel = [int]$principal.RunLevel; id = [string]$principal.Id }
        # Owner, group and DACL only: never request SACL privileges or weaken ACLs.
        securityDescriptor = [string]$task.GetSecurityDescriptor(7)
        needsCredentials = ([int]$principal.LogonType -in @(1, 6))
    }
}

function Read-TaskFolder($folder, $items, $warnings) {
    foreach ($task in $folder.GetTasks(1)) { [void]$items.Add((Get-TaskItem $task)) }
    foreach ($child in $folder.GetFolders(0)) {
        try { Read-TaskFolder $child $items $warnings }
        catch { [void]$warnings.Add("Cannot enumerate $([string]$child.Path): $($_.Exception.Message)") }
    }
}

$operation = [string]$request.operation
if ($operation -eq 'list') {
    $items = New-Object 'System.Collections.Generic.List[object]'
    $warnings = New-Object 'System.Collections.Generic.List[string]'
    Read-TaskFolder ($service.GetFolder('\')) $items $warnings
    return @{ items = @($items.ToArray()); warnings = @($warnings.ToArray()) }
}

$id = [string]$request.id
Assert-TaskId $id
$task = Find-ExactTask $id
if ($operation -eq 'get') {
    if ($null -eq $task) { return @{ item = $null; snapshot = $null } }
    return @{ item = (Get-TaskItem $task); snapshot = (Get-TaskSnapshot $task) }
}

if ($operation -eq 'restore') {
    if ($null -ne $task) { throw 'A task already exists at this path. It will not be overwritten.' }
    $snapshot = $request.snapshot
    if ($null -eq $snapshot -or [string]$snapshot.id -cne $id -or $snapshot.enabled -isnot [bool] -or [string]::IsNullOrEmpty([string]$snapshot.xml) -or [string]::IsNullOrEmpty([string]$snapshot.securityDescriptor)) { throw 'Invalid original task snapshot.' }
    $logonType = [int]$snapshot.principal.logonType
    if ($logonType -notin @(0, 2, 3, 4, 5) -or $snapshot.needsCredentials) { throw 'Task XML contains no credentials. Automatic recovery of password tasks is unsupported.' }
    # Reject entities/DTDs in a persisted backup before handing XML to COM.
    $settings = New-Object System.Xml.XmlReaderSettings
    $settings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
    $settings.XmlResolver = $null
    $text = New-Object System.IO.StringReader([string]$snapshot.xml)
    $reader = [System.Xml.XmlReader]::Create($text, $settings)
    try {
        $document = New-Object System.Xml.XmlDocument
        $document.XmlResolver = $null
        $document.Load($reader)
        if ($document.DocumentElement.LocalName -cne 'Task' -or $document.DocumentElement.NamespaceURI -cne 'http://schemas.microsoft.com/windows/2004/02/mit/task') { throw 'Invalid Task Scheduler XML.' }
    } finally { $reader.Dispose(); $text.Dispose() }
    $definition = $service.NewTask(0)
    $definition.XmlText = [string]$snapshot.xml
    $principal = $definition.Principal
    if ([int]$principal.LogonType -ne $logonType -or [string]$principal.UserId -cne [string]$snapshot.principal.userId -or [string]$principal.GroupId -cne [string]$snapshot.principal.groupId -or [int]$principal.RunLevel -ne [int]$snapshot.principal.runLevel) { throw 'The saved principal does not match the original task XML.' }
    $definition.Settings.Enabled = [bool]$snapshot.enabled
    $location = Get-TaskLocation $id
    # Missing folders/permissions fail visibly; never create folders or bypass ACLs.
    $folder = $service.GetFolder($location.folder)
    $identity = [string]$principal.UserId
    if ($logonType -eq 4) { $identity = [string]$principal.GroupId }
    if ([string]::IsNullOrEmpty($identity)) { $identity = $null }
    # TASK_CREATE | TASK_DONT_ADD_PRINCIPAL_ACE: no overwrite, no implicit ACL additions.
    [void]$folder.RegisterTaskDefinition($location.name, $definition, 18, $identity, $null, $logonType, [string]$snapshot.securityDescriptor)
    $restored = Find-ExactTask $id
    if ($null -eq $restored -or [bool]$restored.Enabled -ne [bool]$snapshot.enabled) { throw 'Windows did not confirm restoration. The backup must be retained.' }
    return @{ success = $true }
}

if ($null -eq $task) { throw 'The exact task no longer exists.' }
switch ($operation) {
    'setEnabled' {
        if ($request.enabled -isnot [bool]) { throw 'Enabled must be a boolean.' }
        $task.Enabled = [bool]$request.enabled
        $updated = Find-ExactTask $id
        if ($null -eq $updated -or [bool]$updated.Enabled -ne [bool]$request.enabled) { throw 'Windows did not confirm the enabled state.' }
        return @{ success = $true }
    }
    'delete' {
        $location = Get-TaskLocation $id
        $folder = $service.GetFolder($location.folder)
        [void]$folder.DeleteTask($location.name, 0)
        if ($null -ne (Find-ExactTask $id)) { throw 'Windows did not confirm deletion.' }
        return @{ success = $true }
    }
    'run' {
        $instance = $task.Run($null)
        if ($null -eq $instance) { throw 'Windows did not accept the task run request.' }
        return @{ success = $true; requested = $true }
    }
    'stop' {
        [void]$task.Stop(0)
        return @{ success = $true; requested = $true }
    }
    default { throw 'Unsupported scheduled task operation.' }
}
