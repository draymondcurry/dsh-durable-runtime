param(
    [Parameter(Mandatory)][int]$TaskPid,
    [Parameter(Mandatory)][int]$HostPid,
    [Parameter(Mandatory)][string]$StartedUtc,
    [switch]$TrackChain,
    [switch]$ObserveHostLoss
)
# Hold a handle to the actual workload. Neither a PID lookup after exit nor
# the SDK's job status can establish that this particular process stopped.
$ErrorActionPreference = 'Stop'
if ($ObserveHostLoss) {
    if (!$TrackChain) { throw 'Host loss requires chain observation' }
    # A null job handle tests membership in any Windows Job, not its identity.
    Add-Type -Name Membership -Namespace T05 -MemberDefinition @'
    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError=true)]
    public static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool member);
'@
}
$task = Get-Process -Id $TaskPid
$null = $task.Handle
if ($task.StartTime.ToUniversalTime().ToString('o') -ne $StartedUtc) { throw 'Task PID changed' }
$chain = @()
$ancestors = @()
$current = $TaskPid
while ($current -gt 0 -and $chain.Count -lt 12) {
    $item = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$current"
    if (!$item) { throw 'Incomplete process chain' }
    if ($TrackChain -and $current -ne $TaskPid) {
        $process = Get-Process -Id $current
        $null = $process.Handle
        if ($process.HasExited -or [Math]::Abs(($process.StartTime - $item.CreationDate).TotalMilliseconds) -gt 1) {
            throw 'Ancestor identity changed'
        }
        $ancestors += $process
    }
    $row = [ordered]@{
        pid = $current
        parent = $item.ParentProcessId
        name = $item.Name
        created = $item.CreationDate.ToUniversalTime().ToString('o')
    }
    if ($ObserveHostLoss) {
        $held = if ($current -eq $TaskPid) { $task } else { $process }
        $member = $false
        if (![T05.Membership]::IsProcessInJob($held.Handle, [IntPtr]::Zero, [ref]$member)) {
            throw "Cannot read Job membership for $current"
        }
        $row.inAnyWindowsJob = $member
        # The outer runner can also have the inner runner in its argv.
        if ($current -eq $HostPid) {
            $row.entry = if ($item.CommandLine -match 'apps[\\/]cli[\\/]lib[\\/]bin\.js') { 'dsh' } else { 'unknown' }
        } elseif ($current -eq $TaskPid) {
            $row.entry = 'workload'
        } elseif ($item.CommandLine -match '(subprocess-local|sandbox-windows-acl)[\\/]lib[\\/]runner\.js') {
            $row.entry = $Matches[1]
        }
    }
    $chain += $row
    if ($current -eq $HostPid) { break }
    $current = $item.ParentProcessId
}
if ($current -ne $HostPid -or $task.HasExited) { throw 'Task is not live under the DSH Host' }
@{ state = 'live'; chain = $chain } | ConvertTo-Json -Depth 4 -Compress
$deadline = [DateTime]::UtcNow.AddSeconds(70)
if ($ObserveHostLoss) {
    # Observe each handle independently even if the workload outlives the Host.
    $pending = @($task) + $ancestors
    while ($pending.Count -gt 0) {
        $alive = @()
        foreach ($held in $pending) {
            if (!$held.HasExited) { $alive += $held; continue }
            $state = if ($held.Id -eq $TaskPid) { 'exited' } else { 'ancestor-exit' }
            @{ state = $state; pid = $held.Id; at = $held.ExitTime.ToUniversalTime().ToString('o'); code = $held.ExitCode } |
                ConvertTo-Json -Compress
        }
        $pending = $alive
        if ([DateTime]::UtcNow -gt $deadline) { throw "Still running: $($pending.Id -join ',')" }
        Start-Sleep -Milliseconds 25
    }
    return
}
if (!$task.WaitForExit(65000)) { throw 'Task is still running beyond the observation window' }
@{ state = 'exited'; pid = $TaskPid; at = $task.ExitTime.ToUniversalTime().ToString('o'); code = $task.ExitCode } |
    ConvertTo-Json -Compress
foreach ($process in $ancestors) {
    $remaining = [Math]::Max(0, [int]($deadline - [DateTime]::UtcNow).TotalMilliseconds)
    if (!$process.WaitForExit($remaining)) { throw "Ancestor still running: $($process.Id)" }
    @{ state = 'ancestor-exit'; pid = $process.Id; at = $process.ExitTime.ToUniversalTime().ToString('o'); code = $process.ExitCode } |
        ConvertTo-Json -Compress
}
