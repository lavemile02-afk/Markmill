Get-Process python,MsMpEng,Markmill -ErrorAction SilentlyContinue | Select-Object Name,Id,@{n="CPUs";e={[int]$_.CPU}},@{n="MB";e={[int]($_.WorkingSet64/1MB)}} | Format-Table -AutoSize | Out-String
Get-ChildItem "$env:LOCALAPPDATA\Markmill\models" -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum | ForEach-Object { "models MB: " + [int]($_.Sum/1MB) + " files: " + $_.Count }
Get-Date
