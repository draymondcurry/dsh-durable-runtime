param(
    [Parameter(Mandatory)][ValidatePattern('^t05-[1234]-[a-f0-9]{12}$')][string]$Tag,
    [Parameter(Mandatory)][ValidateRange(5, 60)][int]$Ticks
)
$ErrorActionPreference = 'Stop'
$start = (Get-Process -Id $PID).StartTime.ToUniversalTime().ToString('o')
$identity = [ordered]@{
    tag = $Tag
    pid = $PID
    start = $start
    shell = $PSVersionTable.PSVersion.ToString()
}
($identity | ConvertTo-Json -Compress) | Add-Content -LiteralPath "$Tag.started" -Encoding ascii
for ($seq = 1; $seq -le $Ticks; $seq++) {
    Write-Output "$Tag stdout $seq"
    [Console]::Error.WriteLine("$Tag stderr $seq")
    Add-Content -LiteralPath "$Tag.heartbeats" -Value "$seq" -Encoding ascii
    Start-Sleep -Seconds 1
}
Set-Content -LiteralPath "$Tag.completed" -Value "$Tag $Ticks" -Encoding ascii
