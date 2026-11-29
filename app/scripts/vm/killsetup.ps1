Get-Process | Where-Object { $_.Name -like "Markmill Setup*" -or $_.Name -like "setup*" } | Stop-Process -Force -PassThru | Select-Object Name
