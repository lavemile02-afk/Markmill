$d = "$env:LOCALAPPDATA\Markmill"
$m = Get-ChildItem "$d\envs" -Filter *.installed.json -ErrorAction SilentlyContinue
$size = 0; if (Test-Path $d) { $size = [int]((Get-ChildItem $d -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB) }
$py = (Get-Process python -ErrorAction SilentlyContinue | Measure-Object).Count
$uv = (Get-Process uv -ErrorAction SilentlyContinue | Measure-Object).Count
"installed=$([bool]$m) dataMB=$size python=$py uv=$uv freeMB=$([int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024))"
