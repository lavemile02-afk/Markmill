# Native crashes of Python processes since a given time, by faulting module
# (Windows Application log, event 1000). Diagnostic of the engine's silent stops.
# Usage: powershell -File bench/scripts/crash_tally.ps1 [-Since "2026-10-07 01:00"]
param([string]$Since = (Get-Date).AddHours(-12).ToString("yyyy-MM-dd HH:mm"))
$start = [datetime]::Parse($Since)
$events = Get-WinEvent -FilterHashtable @{ LogName = 'Application'; Id = 1000; StartTime = $start } -ErrorAction SilentlyContinue |
  Where-Object { $_.Message -like '*python*' }
$rows = foreach ($e in $events) {
  $m = [regex]::Match($e.Message, '(?:module d\S+faillant|[Ff]aulting module name)\s*:\s*([^,\r\n]+)')
  $module = if ($m.Success) { $m.Groups[1].Value } else { '?' }
  $p = [regex]::Match($e.Message, '(?:processus d\S+faillant|[Ff]aulting process id)\s*:\s*(0x[0-9A-Fa-f]+)')
  $proc = if ($p.Success) { $p.Groups[1].Value } else { '?' }
  [pscustomobject]@{ Time = $e.TimeCreated.ToString('HH:mm'); Module = $module.Trim(); Process = $proc.Trim() }
}
"Crash events since {0}: {1}" -f $Since, @($rows).Count
$rows | Group-Object Module | Sort-Object Count -Descending | ForEach-Object { "{0,4}  {1}  (processes: {2})" -f $_.Count, $_.Name, (($_.Group.Process | Sort-Object -Unique) -join ', ') }
