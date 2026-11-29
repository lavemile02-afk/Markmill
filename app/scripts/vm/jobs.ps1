$j = Get-Content "$env:LOCALAPPDATA\Markmill\jobs.json" -Raw | ConvertFrom-Json
foreach ($x in $j) { "{0} {1} {2}/{3} {4}" -f (Split-Path $x.input -Leaf), $x.status, $x.done, $x.total, $x.message }
Get-ChildItem "$env:USERPROFILE\Documents\Markmill" | Select-Object Name, Length | Format-Table | Out-String
