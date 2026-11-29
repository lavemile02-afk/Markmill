"""Resource profiles: pure logic, and the priority lever on a dummy process.

Run from the repository root: python -m unittest discover -s engines/tests -v
"""

from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engines" / "sdk"))

from markmill_engine import resources as r  # noqa: E402
from markmill_engine.protocol import Engine  # noqa: E402


class ProfileTests(unittest.TestCase):
    def test_profiles_order(self):
        full, bal, bg = (r.PROFILES[n] for n in ("full", "balanced", "background"))
        self.assertGreater(full.gpu_duty, bal.gpu_duty)
        self.assertGreater(bal.gpu_duty, bg.gpu_duty)
        self.assertGreaterEqual(r.threads_for(full, 12), r.threads_for(bal, 12))
        self.assertGreater(r.threads_for(bal, 12), r.threads_for(bg, 12))
        self.assertEqual([p.priority for p in (full, bal, bg)], ["normal", "below_normal", "idle"])

    def test_no_resources_runs_unthrottled(self):
        self.assertEqual(r.profile_of(None).name, "full")
        self.assertEqual(r.profile_of({}).name, "full")
        self.assertEqual(r.profile_of({"profile": "nonsense"}).name, r.DEFAULT)
        self.assertEqual(r.profile_of({"profile": "background"}).name, "background")

    def test_threads_at_least_one(self):
        for p in r.PROFILES.values():
            self.assertGreaterEqual(r.threads_for(p, 1), 1)
            self.assertGreaterEqual(r.threads_for(p, 2), 1)
        self.assertEqual(r.threads_for(r.PROFILES["balanced"], 12), 10)
        self.assertEqual(r.threads_for(r.PROFILES["background"], 12), 3)
        self.assertEqual(r.thread_env(r.PROFILES["background"], 12)["OMP_NUM_THREADS"], "3")

    def test_pause_gives_duty_cycle(self):
        self.assertEqual(r.pause_after(r.PROFILES["full"], 30), 0)
        self.assertAlmostEqual(r.pause_after(r.PROFILES["background"], 30), 30)  # duty 0.5
        self.assertAlmostEqual(r.pause_after(r.PROFILES["balanced"], 40), 10)  # duty 0.8
        self.assertEqual(r.pause_after(r.PROFILES["background"], 10_000), 300)  # capped
        self.assertEqual(r.pause_after(r.PROFILES["background"], 0), 0)

    def test_vram_fraction_keeps_room_for_display(self):
        self.assertAlmostEqual(r.vram_fraction(r.PROFILES["full"], 8), 6.5 / 8)
        self.assertAlmostEqual(r.vram_fraction(r.PROFILES["background"], 8), 3 / 8)
        self.assertAlmostEqual(r.vram_fraction(r.PROFILES["background"], 24), 9 / 24)  # grows with the card
        self.assertAlmostEqual(r.vram_fraction(r.PROFILES["full"], 24, 12), 0.5)  # the app's budget wins
        self.assertEqual(r.vram_fraction(r.PROFILES["full"], 1), 1.0)  # tiny GPU: the 1 GB floor, never 0
        self.assertEqual(r.vram_fraction(r.PROFILES["full"], 24, 1), 0.1)  # tiny budget: never under a tenth
        self.assertIsNone(r.vram_fraction(r.PROFILES["full"], 0))

    def test_memory_budget_follows_ram(self):
        # 16 GB: the fixed budgets of 0.1.0; 32 GB: twice as much
        self.assertEqual([r.memory_budget(r.PROFILES[n], 16) for n in ("full", "balanced", "background")], [7.0, 5.0, 3.5])
        self.assertEqual([r.memory_budget(r.PROFILES[n], 32) for n in ("full", "balanced", "background")], [14.5, 10.0, 7.0])
        self.assertEqual(r.memory_budget(r.PROFILES["background"], 4), r.MIN_MEMORY_GB)

    def test_budgets_match_the_app(self):
        # app/src/shared/resources.ts suggests the same figures (scripts/test-resources.ts)
        self.assertEqual([r.vram_budget(r.PROFILES[n], 24) for n in ("full", "balanced", "background")], [22.5, 22.0, 9.0])
        self.assertEqual([r.vram_budget(r.PROFILES[n], 8) for n in ("full", "balanced", "background")], [6.5, 6.0, 3.0])

    def test_total_ram_is_read(self):
        self.assertGreater(r.total_ram_gb(), 0.5)


class PolicyTests(unittest.TestCase):
    def test_rest_answers_stop_quickly(self):
        slept = []
        pol = r.Policy({"profile": "background"}, sleep=slept.append)
        pol._unit_start -= 10  # a 10 s unit
        self.assertAlmostEqual(pol.rest(lambda: False), 10, places=1)
        self.assertTrue(all(s <= 0.2 for s in slept))
        pol._unit_start -= 10
        calls = []
        self.assertLess(pol.rest(lambda: len(calls.append(1) or calls) > 3), 1)

    def test_full_never_rests(self):
        pol = r.Policy({"profile": "full"}, sleep=lambda s: self.fail("slept"))
        pol._unit_start -= 100
        self.assertEqual(pol.rest(lambda: False), 0)

    def test_memory_budget_never_below_engine_floor(self):
        pol = r.Policy({"profile": "background", "memory_gb": 3.5})
        self.assertFalse(pol.over_memory_budget(4.0))  # first unit: baseline, models loaded
        self.assertFalse(pol.over_memory_budget(5.5))  # under 1.5 x baseline (6 GB)
        self.assertTrue(pol.over_memory_budget(6.2))
        pol = r.Policy({"profile": "full", "memory_gb": 7})
        self.assertFalse(pol.over_memory_budget(2.0))
        self.assertFalse(pol.over_memory_budget(6.0))
        self.assertTrue(pol.over_memory_budget(7.5))

    def test_memory_budget_from_app_or_ram(self):
        self.assertEqual(r.Policy({"profile": "full", "memory_gb": 12}).memory_gb, 12)
        self.assertEqual(r.Policy({"profile": "full", "memory_gb": "x"}).memory_gb, r.memory_budget(r.PROFILES["full"], r.total_ram_gb()))
        eng = Engine(lambda e, j: None)
        eng._handle_line('{"type": "policy", "resources": {"profile": "balanced", "memory_gb": 9.5, "vram_gb": 10}}')
        self.assertEqual(eng.policy.memory_gb, 9.5)
        self.assertEqual(eng.policy.resources["vram_gb"], 10)

    def test_policy_message_changes_profile(self):
        eng = Engine(lambda e, j: None)
        eng._handle_line('{"type": "policy", "resources": {"profile": "background"}}')
        self.assertEqual(eng.policy.profile.name, "background")
        eng._handle_line("not json")  # an invalid line is ignored
        eng._handle_line('{"type": "policy"}')
        self.assertEqual(eng.policy.profile.name, "full")


@unittest.skipUnless(os.name == "nt", "Windows priority classes")
class PriorityTests(unittest.TestCase):
    def test_priority_on_dummy_process(self):
        import ctypes

        proc = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
        try:
            k32 = ctypes.WinDLL("kernel32")
            k32.OpenProcess.restype = ctypes.c_void_p
            for name, code in (("idle", 0x40), ("below_normal", 0x4000), ("normal", 0x20)):
                r.set_own_priority(name, proc.pid)
                h = k32.OpenProcess(0x1000, False, proc.pid)  # QUERY_LIMITED_INFORMATION
                try:
                    self.assertEqual(k32.GetPriorityClass(ctypes.c_void_p(h)), code)
                finally:
                    k32.CloseHandle(ctypes.c_void_p(h))
        finally:
            proc.kill()
            proc.wait()

    def test_unknown_priority_refused(self):
        with self.assertRaises(ValueError):
            r.set_own_priority("realtime")

    def test_resident_memory_is_measured(self):
        self.assertGreater(r.resident_gb(), 0)


if __name__ == "__main__":
    unittest.main()
