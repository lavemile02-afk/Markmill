# Clean-machine test of the audio tool (docs/testing/clean-machine.md, run 4).
# Run it only when the author has closed memory-hungry applications (Teams,
# Slack, Discord, browsers, Docker Desktop, then `wsl --shutdown`).
#
#   bash app/scripts/vm/run-audio-test.sh      (from the repository root)
#
# Steps: record the host's free RAM (refuse below 8.5 GB: the VM takes 6 GB);
# restore the "clean" snapshot; copy the installer and the test files; install
# Markmill through its GUI (SmartScreen passed with clicks); start it with
# DevTools; run the "audio" phase of vm-test.mjs (install the speech engine,
# transcribe the synthetic recording on the CPU); print the result; power the
# VM off. The result goes into docs/testing/clean-machine-results.md by hand.
set -u
cd "$(dirname "$0")/../../.."
. app/scripts/vm/guest.sh
PY=bench/.venv/Scripts/python.exe
UV="${MARKMILL_UV:-uv}"
click() { "$UV" run -q --no-project --with pywin32 python app/scripts/vm/vmclick.py "$@"; sleep "${W:-3}"; }

free_gb=$($PY -c "import psutil; print(round(psutil.virtual_memory().available / 2**30, 1))")
echo "Host RAM available before the test: ${free_gb} GB"
if $PY -c "import sys; sys.exit(0 if $free_gb >= 8.5 else 1)"; then :; else
  echo "Not enough free RAM (8.5 GB needed: the VM takes 6 GB). Close applications and retry."; exit 1
fi

"$VB" snapshot "$VM" restore clean
"$VB" startvm "$VM" --type headless
for i in $(seq 1 40); do sleep 10; "$VB" showvminfo "$VM" --machinereadable | grep -q 'Facility_VirtualBox System Service=50' && break; done
sleep 45
M=$(cygpath -w "$PWD")
gc mkdir --parents "$GDIR"
gc copyto --target-directory 'C:\Users\markmill\Downloads\' "$M\\app\\dist\\Markmill Setup 0.1.0.exe"
gcopy "$M\\docs\\testing\\fixtures\\markmill-test-audio.wav" "$M\\app\\scripts\\vm\\vm-test.mjs" "$M\\app\\scripts\\vm\\interactive.ps1" "$M\\app\\scripts\\vm\\status.ps1" "$M\\app\\scripts\\vm\\motw.ps1" "$M\\app\\scripts\\vm\\power.ps1" "$M\\app\\scripts\\vm\\jobs.ps1"
gps power.ps1
gps motw.ps1 > /dev/null

# Installer through the GUI (coordinates for the 1024x768 guest screen).
gstart 'C:\Windows\explorer.exe' '"C:\Users\markmill\Downloads\Markmill Setup 0.1.0.exe"'
sleep ${START_WAIT:-30}
"$VB" controlvm "$VM" screenshotpng "$M\bench\private\midday\vm-smartscreen.png" || true
click 367 224            # SmartScreen: More info
W=10 click 509 550       # Run anyway
click 623 529            # Next (just for me)
W=${INSTALL_WAIT:-75} click 623 529       # Install
click 449 344            # untick "Start Markmill"
click 623 529            # Close
"$VB" controlvm "$VM" screenshotpng "$M\bench\private\midday\vm-after-install.png" || true
gstart 'C:\Users\markmill\AppData\Local\Programs\Markmill\Markmill.exe' '--remote-debugging-port=9222'
sleep 15

echo "audio phase start $(date +%T)"
gdrive audio 'C:\Users\markmill\Documents\Markmill' 'C:\Users\markmill\Downloads\mmtest\markmill-test-audio.wav' x
echo "audio phase end $(date +%T)"
gps status.ps1
echo "Host RAM available after: $($PY -c "import psutil; print(round(psutil.virtual_memory().available / 2**30, 1))") GB"
"$VB" controlvm "$VM" poweroff
