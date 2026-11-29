# Uninstall Markmill silently, then check what is left.
$u = Join-Path $env:LOCALAPPDATA 'Programs\Markmill\Uninstall Markmill.exe'
"uninstaller found: " + (Test-Path $u)
if (Test-Path $u) { Start-Process -FilePath $u -ArgumentList '/S' -Wait }
Start-Sleep -Seconds 10
"app folder left: " + (Test-Path (Join-Path $env:LOCALAPPDATA 'Programs\Markmill\Markmill.exe'))
"start menu entry left: " + (Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Markmill.lnk")
$d = Join-Path $env:LOCALAPPDATA 'Markmill'
"data folder kept: " + (Test-Path $d)
if (Test-Path $d) { Get-ChildItem $d | ForEach-Object { "{0,-14} {1,8} MB" -f $_.Name, [int]((Get-ChildItem $_.FullName -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB) } }
