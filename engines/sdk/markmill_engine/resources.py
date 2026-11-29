"""Resource profiles: how much of the computer a job may take.

Profiles, per tool, chosen in the app and sent with each job
(job["resources"] = {"profile": "balanced"}); the app can change them while a
job runs ({"type": "policy", "resources": {...}} on stdin).

  full        normal priority, every CPU thread, no pause; VRAM capped only
              to leave room for the display (the GPU also drives the screens)
  balanced    below-normal priority, all threads but two, the GPU rests 20 %
              of the time, tighter memory budget
  background  idle priority, a quarter of the threads, the GPU rests half of
              the time, smallest VRAM and memory budgets

Levers:
  priority     set by the app on the engine process (Node os.setPriority);
               Windows children (extensions) inherit an idle or below-normal
               class. set_own_priority() is the same lever from Python, for
               tests and for engines started outside the app.
  threads      OMP/MKL/OpenBLAS variables (read when the libraries load) and
               torch.set_num_threads (applied whenever torch is loaded)
  gpu_duty     pause after each finished unit (page chunk, audio segment):
               t * (1 / duty - 1), at the same checkpoints as the pause
               button, so a stop request still answers within 0.2 s
  vram_reserve GB kept free for the display (torch per-process fraction)
  vram_cap     share of the card, upper bound for the engine (background only)
  memory       resident memory budget, a share of the computer's RAM: over
               it, at a checkpoint, the engine recycles (exits and resumes
               from the checkpoint, the mechanism of the 300-page recycle)

Budgets set by the app win: job["resources"] may carry "memory_gb" and
"vram_gb" (app/src/shared/resources.ts: suggested from the computer's memory,
which the user may correct, or set by hand with a slider). Without them (tests,
engines started by hand) the engine works them out from the shares below, the
same formula as the app's suggestions. The graphics memory budget binds torch
only (Docling, Unlimited-OCR); Paddle (PaddleOCR-VL) is not capped.

The shares give the fixed budgets of 0.1.0 on a 16 GB computer (7, 5 and
3.5 GB), which were sized for it; on 32 GB they double (2026-10-12). The
priority, thread and duty values are still provisional.
"""

from __future__ import annotations

import os
import sys
import time
from dataclasses import dataclass
from typing import Callable

PRIORITIES = ("normal", "below_normal", "idle")


@dataclass(frozen=True)
class Profile:
    name: str
    priority: str
    thread_share: float  # of the logical CPUs
    threads_spare: int  # CPUs always left free
    gpu_duty: float  # share of the time the GPU may work, 0 < duty <= 1
    vram_reserve_gb: float
    vram_cap_share: float | None  # of the card, never under 3 GB
    memory_share: float  # of the computer's RAM


PROFILES = {
    "full": Profile("full", "normal", 1.0, 0, 1.0, 1.5, None, 0.45),
    "balanced": Profile("balanced", "below_normal", 1.0, 2, 0.8, 2.0, None, 0.32),
    "background": Profile("background", "idle", 0.25, 0, 0.5, 2.5, 0.375, 0.22),
}
MIN_MEMORY_GB = 2.0  # same floors as the app's sliders
MIN_VRAM_GB = 1.0
DEFAULT = "balanced"  # the app's default setting


def profile_of(resources: dict | None) -> Profile:
    """A job without "resources" (model downloads, tests) runs unthrottled:
    resting during a download would only make it slower."""
    if not resources:
        return PROFILES["full"]
    return PROFILES.get(resources.get("profile") or DEFAULT, PROFILES[DEFAULT])


def threads_for(p: Profile, cpus: int | None = None) -> int:
    cpus = cpus or os.cpu_count() or 1
    return max(1, min(cpus - p.threads_spare, round(cpus * p.thread_share)))


def thread_env(p: Profile, cpus: int | None = None) -> dict[str, str]:
    n = str(threads_for(p, cpus))
    return {k: n for k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "NUMEXPR_NUM_THREADS")}


def pause_after(p: Profile, unit_seconds: float) -> float:
    """Rest after a unit of `unit_seconds` so that the GPU works `duty` of the time."""
    if p.gpu_duty >= 1 or unit_seconds <= 0:
        return 0.0
    return min(unit_seconds * (1 / p.gpu_duty - 1), 300.0)  # never more than 5 min


def _half(gb: float) -> float:
    return round(gb * 2) / 2


def memory_budget(p: Profile, ram_gb: float) -> float:
    """Resident memory budget (GB) on a computer with `ram_gb` of RAM."""
    return max(MIN_MEMORY_GB, _half(ram_gb * p.memory_share))


def vram_budget(p: Profile, total_gb: float) -> float:
    """Graphics memory budget (GB) on a card of `total_gb`."""
    allowed = total_gb - p.vram_reserve_gb
    if p.vram_cap_share is not None:
        allowed = min(allowed, max(3.0, total_gb * p.vram_cap_share))
    return max(MIN_VRAM_GB, _half(allowed))


def vram_fraction(p: Profile, total_gb: float, budget_gb: float | None = None) -> float | None:
    """Share of the GPU memory torch may take, or None for no cap. `budget_gb`:
    the app's budget, else the profile's own."""
    if total_gb <= 0:
        return None
    allowed = budget_gb if budget_gb else vram_budget(p, total_gb)
    return max(0.1, min(1.0, allowed / total_gb))


def total_ram_gb() -> float:
    """Physical memory of the computer (GB), 16 if it cannot be read."""
    try:
        if os.name == "nt":
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong)] + [(n, ctypes.c_ulonglong) for n in ("ullTotalPhys", "ullAvailPhys", "ullTotalPageFile", "ullAvailPageFile", "ullTotalVirtual", "ullAvailVirtual", "ullAvailExtendedVirtual")]

            s = MEMORYSTATUSEX()
            s.dwLength = ctypes.sizeof(s)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s)):
                return s.ullTotalPhys / 2**30
            return 16.0
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2**30
    except (OSError, ValueError, AttributeError):
        return 16.0


def _gb(resources: dict | None, key: str) -> float | None:
    v = (resources or {}).get(key)
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0 else None


def set_own_priority(priority: str, pid: int | None = None) -> None:
    """Set a process's priority class (this process by default)."""
    if priority not in PRIORITIES:
        raise ValueError(priority)
    if os.name == "nt":
        import ctypes

        classes = {"normal": 0x20, "below_normal": 0x4000, "idle": 0x40}
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.OpenProcess.restype = ctypes.c_void_p
        handle = k32.OpenProcess(0x0200 | 0x0400, False, pid or os.getpid())  # SET_INFORMATION | QUERY_INFORMATION
        if not handle:
            raise OSError(ctypes.get_last_error(), "OpenProcess failed")
        try:
            if not k32.SetPriorityClass(ctypes.c_void_p(handle), classes[priority]):
                raise OSError(ctypes.get_last_error(), "SetPriorityClass failed")
        finally:
            k32.CloseHandle(ctypes.c_void_p(handle))
    else:
        nice = {"normal": 0, "below_normal": 10, "idle": 19}[priority]
        os.setpriority(os.PRIO_PROCESS, pid or 0, nice)


def resident_gb() -> float:
    """Resident memory of this process (working set), in GB."""
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes

        class PMC(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [(n, ctypes.c_size_t) for n in ("PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage")]

        c = PMC()
        c.cb = ctypes.sizeof(PMC)
        k32 = ctypes.WinDLL("kernel32")
        k32.GetCurrentProcess.restype = ctypes.c_void_p
        if not ctypes.WinDLL("psapi").GetProcessMemoryInfo(ctypes.c_void_p(k32.GetCurrentProcess()), ctypes.byref(c), c.cb):
            return 0.0
        return c.WorkingSetSize / 2**30
    import resource

    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 2**20  # Linux: KB


class Policy:
    """The profile of the running job, applied at job start and at checkpoints."""

    def __init__(self, resources: dict | None = None, sleep: Callable[[float], None] = time.sleep) -> None:
        self.profile = profile_of(resources)
        self.resources = dict(resources or {})
        self._sleep = sleep
        self._torch_applied: tuple | None = None
        self._unit_start = time.monotonic()
        self._baseline: float | None = None

    def update(self, resources: dict | None) -> None:
        self.profile = profile_of(resources)
        self.resources = dict(resources or {})
        self._torch_applied = None

    @property
    def memory_gb(self) -> float:
        """The resident memory budget: the app's, else the profile's share of the RAM."""
        return _gb(self.resources, "memory_gb") or memory_budget(self.profile, total_ram_gb())

    def apply_env(self) -> None:
        os.environ.update(thread_env(self.profile))

    def apply_torch(self) -> None:
        """Thread count and VRAM cap, if torch is loaded (cheap when unchanged)."""
        torch = sys.modules.get("torch")
        if torch is None:
            return
        key = (self.profile.name, _gb(self.resources, "vram_gb"))
        if self._torch_applied == key:
            return
        try:
            torch.set_num_threads(threads_for(self.profile))
            if torch.cuda.is_available() and torch.cuda.is_initialized():
                total = torch.cuda.get_device_properties(0).total_memory / 2**30
                frac = vram_fraction(self.profile, total, _gb(self.resources, "vram_gb"))
                if frac is not None:
                    torch.cuda.set_per_process_memory_fraction(frac, 0)
            self._torch_applied = key
        except Exception as exc:  # noqa: BLE001 - a lever that fails must not stop the job
            os.write(2, f"[markmill-engine] resource limits not applied: {exc}\n".encode())
            self._torch_applied = key

    def over_memory_budget(self, resident: float | None = None) -> bool:
        """True when the engine should recycle. The budget is never below 1.5
        times the memory after the first unit (models loaded): a budget under
        the engine's own floor would recycle it after every unit."""
        resident = resident_gb() if resident is None else resident
        if self._baseline is None:
            self._baseline = resident
            return False
        return resident > max(self.memory_gb, self._baseline * 1.5)

    def rest(self, stop_asked: Callable[[], bool]) -> float:
        """At a checkpoint: rest so the GPU works `duty` of the time. Returns the rest taken."""
        now = time.monotonic()
        wanted = pause_after(self.profile, now - self._unit_start)
        slept = 0.0
        while slept < wanted and not stop_asked():
            step = min(0.2, wanted - slept)
            self._sleep(step)
            slept += step
        self._unit_start = time.monotonic()
        return slept

    def start_unit(self) -> None:
        self._unit_start = time.monotonic()
