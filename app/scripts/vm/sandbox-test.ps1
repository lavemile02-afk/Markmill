# Clean-machine test of the installer in Windows Sandbox (a new, disposable
# Windows each time; no GPU, so everything runs on the processor).
#
# On the host, from the repository root:
#   app\scripts\vm\sandbox-test.ps1              prepare and start the sandbox
# It copies the installer and test files to app\dist\sandbox\in, and the results
# appear in app\dist\sandbox\out (result.txt ends with "DONE").
# Needs the Windows feature "Windows Sandbox" (virtualization on in the BIOS).
# SmartScreen is not covered: files mapped into the sandbox are not marked as
# downloaded from the Internet.
param([switch]$Inside)
$ErrorActionPreference = 'Stop'

if (-not $Inside) {
    $root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
    $base = "$root\app\dist\sandbox"
    if (Test-Path $base) { Remove-Item -Recurse -Force $base }
    New-Item -ItemType Directory -Force "$base\in", "$base\out" | Out-Null
    Copy-Item "$root\app\dist\Markmill Setup *.exe", $PSCommandPath, "$PSScriptRoot\vm-test.mjs",
        "$root\docs\testing\fixtures\markmill-test-short.pdf", "$root\docs\testing\fixtures\markmill-test-long.pdf",
        "$root\docs\testing\fixtures\markmill-test-audio.wav" "$base\in"
    @"
<Configuration>
  <vGPU>Disable</vGPU>
  <MemoryInMB>14336</MemoryInMB>
  <MappedFolders>
    <MappedFolder><HostFolder>$base\in</HostFolder><SandboxFolder>C:\mm\in</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>$base\out</HostFolder><SandboxFolder>C:\mm\out</SandboxFolder></MappedFolder>
  </MappedFolders>
  <LogonCommand><Command>powershell -ExecutionPolicy Bypass -File C:\mm\in\sandbox-test.ps1 -Inside</Command></LogonCommand>
</Configuration>
"@ | Set-Content -Encoding utf8 "$base\markmill.wsb"
    Start-Process "$base\markmill.wsb"
    return
}

# Inside the sandbox.
$log = 'C:\mm\out\result.txt'
function Write-Log($text) { "$(Get-Date -Format T)  $text" | Add-Content -Encoding utf8 $log }
$app = "$env:LOCALAPPDATA\Programs\Markmill\Markmill.exe"
$notes = "$env:USERPROFILE\Documents\Markmill"
$files = "$env:USERPROFILE\Downloads\mm"
function Start-Markmill { Start-Process $app '--remote-debugging-port=9222'; Start-Sleep 15 }
function Invoke-Phase($phase, $a, $b) {
    Write-Log "== $phase"
    $env:ELECTRON_RUN_AS_NODE = '1'
    & $app "$files\vm-test.mjs" $phase $notes $a $b | ForEach-Object { Write-Log $_ }
    Write-Log "exit $LASTEXITCODE"
    Remove-Item Env:ELECTRON_RUN_AS_NODE
}
try {
    New-Item -ItemType Directory -Force $notes, $files | Out-Null
    Copy-Item C:\mm\in\* $files
    Write-Log "msvcp140.dll present before install: $(Test-Path $env:windir\System32\msvcp140.dll)"
    Start-Process (Get-Item "$files\Markmill Setup *.exe").FullName '/S' -Wait
    Write-Log "installed: $(Test-Path $app)"
    $short = "$files\markmill-test-short.pdf"; $long = "$files\markmill-test-long.pdf"
    Start-Markmill
    Invoke-Phase install $short $long
    Invoke-Phase convert $short $long
    Invoke-Phase quit; Start-Sleep 10
    Start-Markmill
    Invoke-Phase resume $short $long
    Invoke-Phase audio "$files\markmill-test-audio.wav" x
    Invoke-Phase quit; Start-Sleep 15
    Write-Log "processes left: $(@(Get-Process Markmill, python, uv -ErrorAction SilentlyContinue).Count)"
    Copy-Item "$notes\*.md", "$notes\*.srt" C:\mm\out -ErrorAction SilentlyContinue
} catch {
    Write-Log "FAIL $_"
}
Write-Log 'DONE'
