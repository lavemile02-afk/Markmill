$f = Join-Path $env:USERPROFILE 'Downloads\Markmill Setup 0.1.0.exe'
Set-Content -LiteralPath $f -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3`r`nHostUrl=https://github.com/"
Get-Content -LiteralPath $f -Stream Zone.Identifier
Get-ChildItem -Recurse (Join-Path $env:USERPROFILE 'Downloads') | Select-Object FullName, Length | Format-Table -AutoSize | Out-String -Width 200
