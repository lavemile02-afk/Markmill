"""Markmill engine SDK: the stdio protocol between the Electron app and a Python engine.

Import it before any heavy library: on Windows it makes the Visual C++
runtime DLLs of the engine's environment (msvc-runtime wheel, installed in
sys.prefix) loadable. A fresh Windows has no msvcp140.dll, and PyTorch fails
to load without it (clean-machine test, 2026-10-05).
"""

import os
import sys

_dll_dirs = []
if os.name == "nt":
    for _d in (sys.prefix, os.path.join(sys.prefix, "Scripts")):
        if os.path.exists(os.path.join(_d, "msvcp140.dll")):
            _dll_dirs.append(os.add_dll_directory(_d))  # keep the handle alive
            os.environ["PATH"] = _d + os.pathsep + os.environ.get("PATH", "")

from markmill_engine.protocol import Engine, StopRequested  # noqa: E402

__all__ = ["Engine", "StopRequested"]
