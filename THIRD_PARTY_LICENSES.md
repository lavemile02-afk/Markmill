# Third-party software and models

Markmill's own code is under the MIT License (see `LICENSE`). The installer
ships Electron and the `uv` tool; everything else below is downloaded on the
user's computer when an engine is installed, from its official source
(PyPI, the PyTorch index, Hugging Face). Exact versions are pinned in each
engine's `uv.lock`.

The main components are listed below. Each GitHub Release also carries
`third-party-packages.md`: every package of the engine environments, with its
version and declared license. Sources of the FFmpeg builds included in the
PyAV wheels: https://github.com/PyAV-Org/pyav-ffmpeg and https://ffmpeg.org/download.html.

## Shipped in the installer

| Component | License |
|---|---|
| Electron (includes Chromium and Node.js) | MIT (Chromium: BSD-3-Clause and others) |
| React | MIT |
| markdown-it, with linkify-it, mdurl, uc.micro and punycode.js (MIT) and entities (BSD-2-Clause) | MIT |
| thinking-orbs 0.3.2 (progress animations), © 2026 Jakub Antalik, copied in `app/src/renderer/vendor/thinking-orbs` | MIT |
| uv (Astral) | MIT or Apache-2.0 |

## PDF engine (`engines/pdf-docling`)

| Component | License |
|---|---|
| Docling and docling-core (IBM) | MIT |
| Docling models (layout, tables, pictures, formulas, OCR) | Apache-2.0, MIT or CDLA-Permissive-2.0 depending on the model; see the Docling model cards |
| PyTorch, torchvision | BSD-3-Clause |
| pypdfium2 / PDFium | BSD-3-Clause, Apache-2.0 |
| RapidOCR | Apache-2.0 |
| msvc-runtime (Microsoft Visual C++ runtime DLLs) | Microsoft Visual C++ Redistributable license |

## Audio engine (`engines/audio-cohere`)

| Component | License |
|---|---|
| **Cohere Transcribe 03-2026** (speech model, Cohere) | **Apache-2.0**. https://huggingface.co/CohereLabs/cohere-transcribe-03-2026, downloaded unmodified from the ungated copy evewashere/cohere-transcribe-03-2026-ungated (weights and configuration only), pinned revision, checked by SHA-256 (identical to the official repository's file) |
| Transformers | Apache-2.0 |
| PyTorch | BSD-3-Clause |
| silero-vad (voice activity model and code) | MIT |
| librosa | ISC |
| soxr (resampling, used by librosa) | LGPL-2.1-or-later, installed unmodified from PyPI; source: https://github.com/dofuuz/python-soxr |
| SentencePiece | Apache-2.0 |
| PyAV | BSD-3-Clause; its wheels include FFmpeg built under the LGPL 2.1 or later |
| huggingface_hub | Apache-2.0 |
| NumPy | BSD-3-Clause |
| msvc-runtime (Microsoft Visual C++ runtime DLLs) | Microsoft Visual C++ Redistributable license |

## Optional audio engine (`engines/audio-parakeet`)

| Component | License |
|---|---|
| **NVIDIA Parakeet TDT 0.6B v3** (speech model) | **CC-BY-4.0**. Attribution: "Parakeet TDT 0.6B v3" by NVIDIA, https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3, used through its ONNX export (istupakov/parakeet-tdt-0.6b-v3-onnx), unmodified |
| silero VAD (voice activity model) | MIT |
| onnx-asr | MIT |
| ONNX Runtime (DirectML build) | MIT |
| PyAV | BSD-3-Clause; its wheels include FFmpeg built under the LGPL 2.1 or later |
| huggingface_hub | Apache-2.0 |
| NumPy | BSD-3-Clause |
| msvc-runtime (Microsoft Visual C++ runtime DLLs) | Microsoft Visual C++ Redistributable license |

## Speakers extension (`engines/audio-diarization`, optional)

| Component | License |
|---|---|
| **pyannote Community-1** (speaker diarization pipeline: segmentation, embedding, PLDA) | **CC-BY-4.0**. Attribution: "speaker-diarization-community-1" by pyannote (pyannoteAI), https://huggingface.co/pyannote/speaker-diarization-community-1, downloaded unmodified from the ungated copy pyannote-community/speaker-diarization-community-1, pinned revision, every file checked by SHA-256 (identical to the official repository's checkpoints) |
| pyannote.audio, pyannote.core, pyannote.pipeline | MIT (pyannote.audio's usage metrics are switched off by Markmill) |
| PyTorch, torchaudio | BSD-3-Clause, BSD-2-Clause |
| Lightning | Apache-2.0 |
| PyAV | BSD-3-Clause; its wheels include FFmpeg built under the LGPL 2.1 or later |
| msvc-runtime (Microsoft Visual C++ runtime DLLs) | Microsoft Visual C++ Redistributable license |

## Whisper extension: dictation and second opinion (`engines/audio-faster-whisper`, optional)

| Component | License |
|---|---|
| faster-whisper | MIT |
| CTranslate2 | MIT |
| Whisper large-v3 (OpenAI), CTranslate2 conversion (Systran/faster-whisper-large-v3) | MIT |
| Whisper large-v3-turbo (OpenAI), CTranslate2 conversion (mobiuslabsgmbh/faster-whisper-large-v3-turbo) | MIT |
| NVIDIA cuBLAS and cuDNN wheels | NVIDIA software license (redistributable runtime libraries) |
| PyAV | BSD-3-Clause, FFmpeg under the LGPL |

## High-quality OCR extension (`engines/pdf-paddleocr-vl`, optional)

| Component | License |
|---|---|
| PaddleOCR, PaddleX, PaddleOCR-VL 1.6 models | Apache-2.0 |
| PP-FormulaNet+ M model (equation reader) | Apache-2.0 |
| PaddlePaddle (GPU build) | Apache-2.0 |
| NVIDIA CUDA runtime wheels (cuDNN, cuBLAS, …) | NVIDIA software license (redistributable runtime libraries) |
| crc32c, python-bidi | LGPL-2.1 or later (unmodified, installed as separate packages) |
| cssutils, encutils | LGPL-3.0 or later (unmodified, installed as separate packages) |

## High-quality OCR extension, second engine (`engines/pdf-unlimited-ocr`, optional)

| Component | License |
|---|---|
| Unlimited-OCR model and code (Baidu, `baidu/Unlimited-OCR`, pinned revision) | MIT |
| `modeling_deepseekv2.py` (DeepSeek-AI and Hugging Face, shipped with the model) | Apache-2.0 |
| Vision encoders inherited from DeepSeek-OCR: SAM (Meta) and CLIP (OpenAI) | Apache-2.0 and MIT |
| PyTorch, torchvision | BSD-3-Clause |
| Transformers, Accelerate | Apache-2.0 |
| bitsandbytes | MIT |
| einops, addict | MIT |
| easydict | LGPL-3.0 (unmodified, installed as a separate package) |
| matplotlib (imported by the model's code) | Matplotlib license (BSD-style, PSF-based) |
| PyMuPDF | **not used** (AGPL): pages are rendered with pypdfium2 |

## Licence text: thinking-orbs

```
MIT License

Copyright (c) 2026 Jakub Antalik

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
