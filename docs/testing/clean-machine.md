# Clean-machine test of the Windows installer

Goal: install Markmill on a Windows 11 that has never seen Python, Node, CUDA or any developer tool, and convert a PDF without opening a terminal (success criterion of the project sheet §10).

## Machine

VirtualBox 7.2 virtual machine on the author's computer (Windows 11 Home has neither Windows Sandbox nor Hyper-V).

- Guest: Windows 11 evaluation ISO, installed unattended (`VBoxManage unattended install`), with the Guest Additions (needed to copy the installer in and the results out).
- Resources: 4 CPU cores, **6 GB of RAM** (Windows 11 needs 4 GB; Docling needs 3-4 GB more), 80 GB dynamic disk, EFI + TPM 2.0 + Secure Boot (Windows 11 requirements), NAT network (the first run downloads ~4.5 GB).
- No GPU passthrough: the test also covers the **CPU fallback** (PyTorch CUDA wheels run on CPU; the formula model stays in float32 without CUDA).
- Host: close memory-hungry applications during the test, and run nothing else (no benchmark).

## Steps and checks

1. Snapshot "clean" right after Windows is installed (to repeat the test for each release).
2. Copy `Markmill Setup <version>.exe` into the guest and run it as the normal user. Check: no administrator prompt; SmartScreen warning (unsigned) can be passed with "More info → Run anyway" (to document in the README).
3. Start Markmill from the Start menu. Check: window opens; PDF tool shows the setup card.
4. Click **Install**. Check: progress goes through the Python environment then the 5 models; no error; time and download size noted.
5. Choose an output folder, add a small copyright-free PDF (two pages), convert. Check: Markdown file written, report without warnings; time per page on CPU noted.
6. Stop a longer job in the middle, close Markmill, reopen it. Check: the job is listed as queued or paused and finishes after resume.
7. Close Markmill during a conversion. Check in Task Manager: no `python.exe` left running.
8. Uninstall from Windows settings. Check: the app is removed; `%LOCALAPPDATA%\Markmill` is kept (models), as designed; note its size.

Results go to `docs/testing/clean-machine-results.md` (date, version, timings, problems).

## Audio tool (run 4, prepared, not run yet)

`bash app/scripts/vm/run-audio-test.sh` from the repository root, **only with
the author's go-ahead** and with memory-hungry applications closed (Teams,
Slack, Discord, browsers; Docker Desktop stopped, then `wsl --shutdown`,
which releases the WSL engine's memory). The script records the host's free
RAM first and refuses to start below 9 GB, then installs Markmill from the
clean snapshot, installs the speech engine and transcribes the synthetic
recording on the CPU. Check: engine installed (onnxruntime needs the Visual
C++ runtime too), transcript of more than 50 words, no process left.
