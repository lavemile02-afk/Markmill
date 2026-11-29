# Markmill desktop app

Electron 44 + React 19 + TypeScript, built with electron-vite. The engines (Python) live in `../engines` and are installed at first run by the bundled `uv` into `%LOCALAPPDATA%\Markmill`.

## Develop

```
npm install            # then: npm install-scripts approve esbuild
npm run dev            # app with hot reload
npm run typecheck
```

To drive the app from scripts (tests), start it with DevTools enabled:

```
npx electron-vite dev -- --remote-debugging-port=9222
node scripts/cdp.mjs "document.querySelector('h1').textContent"
node scripts/e2e-pdf.mjs OUTPUT_DIR SHORT.pdf LONG.pdf   # end-to-end PDF test
node scripts/e2e-audio.mjs OUTPUT_DIR AUDIO_FILE        # end-to-end audio test
node scripts/e2e-hq.mjs OUTPUT_DIR SCANNED.pdf          # High-quality OCR extension (NVIDIA GPU)
```

These start the app themselves (Markmill must be closed: single instance):

```
node --test scripts/test-*.ts                 # unit tests (no Electron)
node scripts/ui-check.mjs OUT_DIR             # screenshots: every screen, 6 sizes, both themes
node scripts/e2e-review.mjs [SHOT.png]        # review mode on the latest finished audio job (test notes only)
node scripts/e2e-app.mjs OUT_DIR PDF RANGE.pdf AUDIO        # PDF, page range, audio; user state kept
node scripts/e2e-queue.mjs OUT_DIR LONG.pdf SHORT.pdf BOOK.epub  # Start, order, pause, restart, resume; user state kept
```

## Build the Windows installer

```
npm run dist           # fetches uv, builds, writes dist\Markmill Setup <version>.exe
```

The installer is per-user (no administrator rights). It contains the app, `uv` and the engines' source and lock files; Python, PyTorch and the models are downloaded at first use (about 4.5 GB for the PDF engine).

## Layout

- `src/main`: window, IPC, `runtime.ts` (installs a component: `uv sync --frozen`, then its models), `jobs.ts` (persistent queue, one job at a time, stop / resume, keeps the computer awake while converting), `engineHost.ts` (engine process over stdio).
- `src/preload`: the typed bridge exposed as `window.markmill` (the renderer is sandboxed, no Node access).
- `src/main/estimate.ts`: time estimate shown when a file is added (reads the file with the engine's environment, no model loaded).
- `src/renderer`: React UI (tool sidebar, setup card, `ToolPanel` with per-tool options and the extension note).
- `src/shared/types.ts`: types shared by the three.

## Clean-machine test

`scripts/vm/` drives a Windows 11 VirtualBox VM from the host (see
`docs/testing/clean-machine.md` and `scripts/vm/guest.sh`).

## Icon

`python scripts/make-icon.py` (Pillow) writes `build/icon.ico` and `build/icon.png`.
