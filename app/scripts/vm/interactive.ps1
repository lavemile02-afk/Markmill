# Run a program in the logged-in user's desktop session (guestcontrol runs
# processes in a hidden session). Usage: interactive.ps1 EXE [ARGS]
param([string]$Exe, [string]$Arguments = "")
$name = "mm-" + [guid]::NewGuid().ToString("N").Substring(0, 8)
$action = New-ScheduledTaskAction -Execute $Exe -Argument $Arguments
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive
Register-ScheduledTask -TaskName $name -Action $action -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $name
Start-Sleep -Seconds 3
Unregister-ScheduledTask -TaskName $name -Confirm:$false
"started $Exe $Arguments"
