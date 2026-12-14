# Samples CPU and memory of the whole app: the app process plus every WebView2 process under it.
# Memory is the private working set, the number Task Manager shows.
# Usage:  powershell -File scripts/measure.ps1 [-Seconds 60] [-Detail]
param(
  [ValidateRange(1, 86400)][int]$Seconds = 60,
  [switch]$Detail,
  [string]$Name = "youtube-music-native"
)

$ErrorActionPreference = 'Stop'
$app = Get-Process -Name $Name -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $app) { Write-Error "$Name is not running"; exit 1 }

# Rebuild the tree each time: WebView2 can start or replace renderers mid-sample.
function Get-Sample {
  $all = Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess, CreatingProcessID, WorkingSetPrivate, PrivateBytes, PercentProcessorTime, Timestamp_Sys100NS
  $s = @{}
  $s[$app.Id] = $all | Where-Object { $_.IDProcess -eq $app.Id } | Select-Object -First 1
  if ($app.HasExited -or !$s[$app.Id]) { throw "App exited or process counters unavailable" }
  do {
    $added = $false
    foreach ($p in $all) {
      $id = [int]$p.IDProcess
      if ($id -and $s.ContainsKey([int]$p.CreatingProcessID) -and !$s.ContainsKey($id)) {
        $s[$id] = $p
        $added = $true
      }
    }
  } while ($added)
  return $s
}

$cores = [Environment]::ProcessorCount
$prev = Get-Sample
$cpuSamples = @(); $memSamples = @()
$perProcCpu = @{}
$commitSamples = @()

for ($i = 0; $i -lt $Seconds; $i++) {
  Start-Sleep -Seconds 1
  $now = Get-Sample
  $cpu = 0.0; $mem = 0; $commit = 0
  foreach ($id in $now.Keys) {
    $n = $now[$id]
    $mem += $n.WorkingSetPrivate
    $commit += $n.PrivateBytes
    if ($prev.ContainsKey($id)) {
      $p = $prev[$id]
      $elapsed = [double]($n.Timestamp_Sys100NS - $p.Timestamp_Sys100NS)
      if ($elapsed -gt 0) {
        # CPU as a share of the whole machine, like Task Manager.
        $c = ($n.PercentProcessorTime - $p.PercentProcessorTime) / $elapsed / $cores * 100
        $cpu += $c
        $perProcCpu[$id] = ($perProcCpu[$id] + $c)
      }
    }
  }
  $prev = $now
  $cpuSamples += $cpu
  $memSamples += $mem / 1MB
  $commitSamples += $commit / 1MB
}

$cpuStats = $cpuSamples | Measure-Object -Average -Maximum
"{0} processes | CPU avg {1:N2}% (max {2:N2}%)" -f $prev.Count, $cpuStats.Average, $cpuStats.Maximum
foreach ($metric in @("Private working set", "Private commit")) {
  $values = if ($metric -eq "Private working set") { $memSamples } else { $commitSamples }
  $stats = $values | Measure-Object -Minimum -Average -Maximum
  "{0} (MiB) | min {1:N1} | avg {2:N1} | peak {3:N1} | last {4:N1}" -f $metric, $stats.Minimum, $stats.Average, $stats.Maximum, @($values)[-1]
}

if ($Detail) {
  Get-CimInstance Win32_Process -Property ProcessId, CommandLine | Where-Object { $prev.ContainsKey([int]$_.ProcessId) } | ForEach-Object {
    $type = if ($_.CommandLine -match '--type=([\w-]+)') { $Matches[1] } else { 'main' }
    if ($_.CommandLine -match '--utility-sub-type=\w+\.mojom\.(\w+)') { $type = $Matches[1] }
    $id = [int]$_.ProcessId
    [pscustomobject]@{
      Id      = $id
      Type    = $type
      'MiB'   = [int]($prev[$id].WorkingSetPrivate / 1MB)
      'CPU %' = [math]::Round($perProcCpu[$id] / $Seconds, 2)
    }
  } | Sort-Object MiB -Descending | Format-Table -AutoSize | Out-String
}
