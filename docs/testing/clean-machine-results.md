# Clean-machine test: results

Protocol: `docs/testing/clean-machine.md`. Tools: `app/scripts/vm/`.

## Run 1 and 2, 2026-10-05/06, Markmill 0.1.0 (unsigned)

**Machine**: VirtualBox 7.2.20 VM on the reference computer. Windows 11 Pro
build 26300, fr-CA, installed unattended (about 20 minutes), Guest
Additions. 4 vCPU, 6 GB RAM, 80 GB disk, EFI + TPM 2.0 + Secure Boot, NAT.
**No GPU**: everything ran on the CPU. Before Markmill: no Python (only the
Microsoft Store alias), no Node, no Visual C++ runtime (`msvcp140.dll`
absent).

### Run 1: a real bug found

| Step | Result |
|---|---|
| Installer, marked as downloaded from the Internet | SmartScreen "Windows protected your PC", passed with "More info" then "Run anyway" (to document in the README) |
| Installer pages | French, "Just for me" selected by default, per-user folder `%LOCALAPPDATA%\Programs\Markmill`, **no administrator prompt**, 407 MB installed in under 25 s, Start menu and desktop shortcuts |
| Start from the Start menu | Window opens on the PDF tool with the setup card |
| Install the PDF engine | **Failed** after the environment download: `[WinError 126] ... torch\lib\c10.dll or one of its dependencies`. A fresh Windows has no `msvcp140.dll`; the Python of uv brings only `vcruntime140*.dll` |

**Fix** (commit 0bd2fbd): the `msvc-runtime` wheel in the engine
environments (Microsoft's redistributable DLLs, downloaded from PyPI like
PyTorch) and the engine SDK adds that folder to the DLL search path before
any import. No administrator rights needed.

### Run 2: from the clean snapshot, fixed installer

| Step | Result |
|---|---|
| Installer (same pages as run 1) | Pass |
| Install the PDF engine | **Pass in 783 s** (13 min; environment then the 5 models). Data folder after install: 10.6 GB (including uv's download cache) |
| Convert the 2-page test PDF (CPU) | **Pass**: Markdown written, 818 words, 2 equations and 2 tables found, report without warnings. **81 s per page on the CPU** (161.7 s engine time; 256 s with the first model load) |
| Stop a 20-page PDF | Pass: paused at 16/20 |
| Close Markmill (window close) | Pass: no Markmill, `python.exe` or `uv.exe` process left |
| Reopen, job still listed as paused, resume | **Pass**: the paused job resumed at page 17 and finished (20/20, 47 KB of Markdown) |
| Close during a conversion (at 8/20) | **Pass**: no `python.exe` left 15 s after the window closed; the job stays listed and resumes at the next start |
| Uninstall (silent uninstaller) | **Pass**: app folder and Start menu entry removed; `%LOCALAPPDATA%\Markmill` kept as designed: environments 4.7 GB, models 1.4 GB, Python 63 MB, **uv cache 4.6 GB** |

**Verdict**: the success criterion of the project sheet (install on a clean
Windows and convert a file without a terminal) is met for the PDF tool. The
audio tool was added to the app after this run and is not yet tested on the
clean machine.

### Fixes and notes from run 2

- The uv cache duplicated the environment (files copied, not linked): uv now uses hard links (`UV_LINK_MODE=hardlink`), saving about 4.6 GB.
- Claude Code stopped one host-side monitoring command because the host ran short of RAM (6 GB VM plus the author's applications); the test itself continued inside the VM. Run the VM test with as few applications open as possible.

### Usability notes

- The progress bar stayed empty while uv downloads the environment (several minutes): now an animated bar (commit 1f512e7).
- The progress of a conversion moved once per 8-page chunk: on a CPU, no progress for about 10 minutes. Now 2-page chunks without a CUDA GPU (commit d156841).
- The installer's French text uses "tu" ("Choisis les options d'installation"): electron-builder's default French strings.
- The app and installer use Electron's default icon: a Markmill icon is still to make.
- The installer offers "for all users" (which would ask for administrator rights); "just for me" is the default.

## Run 3, 2026-10-06 (night), Markmill 0.1.0 rebuilt (icon, audio tool, extension)

| Step | Result |
|---|---|
| Installer (GUI, SmartScreen passed) | **Pass**: Markmill icon in the installer, title bar and taskbar; no administrator prompt |
| Audio tool: install the speech engine, transcribe the test recording (CPU) | **Not completed**: Claude Code stopped the host-side driver because the host ran out of RAM (6 GB VM plus the author's applications), and the VM's guest session stopped answering. To redo with fewer applications open on the host (or a 4 GB VM for the audio test alone: the speech engine needs about 2 GB). |

## Run 4, 2026-10-07 (night), Markmill 0.1.0 rebuilt (resource profiles, IPC validation)

Audio tool on the clean VM (Windows 11, 4 cores, 6 GB, no GPU), `app/scripts/vm/run-audio-test.sh`.

- **PASS**: speech component (Parakeet) installed in **327 s** from the installer, without administrator rights.
- **PASS**: synthetic 34 s recording transcribed (the job took 75 s including the engine start; 8.4 s of transcription, 4.1 times real time on this CPU), 77 words, no warning.
- Two earlier attempts the same evening did not reach the transcription: (1) the new validation of the settings refused an output folder that did not exist yet (fixed: commit `e996b5d`); (2) the GUI clicks of the installer ran before the installer was ready (waits lengthened, screenshots added for diagnosis).
- The time estimate said about 6 s of transcription for 1 min of audio on a CPU: right order of magnitude.

## Note, 2026-10-06: what the 81 s per page on the CPU was made of

Measured afterwards on the reference processor with the GPU hidden
(`CUDA_VISIBLE_DEVICES=-1`; an empty value is ignored on Windows): the 2-page
test PDF takes 69.4 s with equations and 4.6 s without. Each equation costs
about 30 s on the processor, so "Equations" is now off by default on
computers without an NVIDIA card, with a warning next to the option.
