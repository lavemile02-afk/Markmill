Get-ChildItem "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Filter Markmill*.lnk | Select-Object -ExpandProperty Name
Test-Path "$env:LOCALAPPDATA\Programs\Markmill\Markmill.exe"
