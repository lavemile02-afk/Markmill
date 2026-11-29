# Helpers for the clean-machine test (docs/testing/clean-machine.md).
# Source it from Git Bash on the host: . app/scripts/vm/guest.sh
VB="/c/Program Files/Oracle/VirtualBox/VBoxManage.exe"
VM="${VM:-MarkmillClean}"
GUSER="${GUSER:-markmill}"; GPASS="${GPASS:-markmill}"
GDIR='C:\Users\markmill\Downloads\mmtest'
BS='\'  # a literal backslash: "\\$x" in double quotes escapes the $ instead
gc() { "$VB" guestcontrol "$VM" --username "$GUSER" --password "$GPASS" "$@"; }
# Run a PowerShell script copied into $GDIR (quoting through guestcontrol is
# unreliable: pass a file, never an inline command).
gps() { local f="$1"; shift; gc run --timeout "${GTIMEOUT:-120000}" --exe 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe' -- -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$GDIR$BS$f" "$@" 2>&1 | tr -d '\r'; }
gcopy() { gc copyto --target-directory "$GDIR$BS" "$@"; }
# Start a program in the visible desktop session.
gstart() { gps interactive.ps1 -Exe "$1" -Arguments "${2:-}"; }
# Run the test driver with the installed app's own Node runtime.
gdrive() { gc run --timeout "${GTIMEOUT:-14400000}" --putenv ELECTRON_RUN_AS_NODE=1 --exe 'C:\Users\markmill\AppData\Local\Programs\Markmill\Markmill.exe' -- "$GDIR${BS}vm-test.mjs" "$@" 2>&1 | tr -d '\r'; }
shot() { "$VB" controlvm "$VM" keyboardputscancode 2a aa; sleep 2; "$VB" controlvm "$VM" screenshotpng "$(cygpath -w "$1")"; }
