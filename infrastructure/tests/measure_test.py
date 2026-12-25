import importlib.util
from pathlib import Path
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location("measure", Path(__file__).parents[1] / "scripts/measure-resources.py")
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class MeasureTest(unittest.TestCase):
    def test_reads_cgroup_of_the_container_and_ignores_reclaimable_cache(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "proc/42").mkdir(parents=True)
            (root / "proc/42/cgroup").write_text("0::/system.slice/docker-x.scope\n")
            group = root / "cgroup/system.slice/docker-x.scope"
            group.mkdir(parents=True)
            mib = 1024 * 1024
            for name, value in {
                "memory.current": f"{100 * mib}\n",
                "memory.peak": f"{150 * mib}\n",
                "memory.stat": f"anon {50 * mib}\ninactive_file {40 * mib}\n",
                "memory.events": "max 3\noom_kill 1\n",
                "cpu.stat": "usage_usec 2000000\nnr_throttled 7\n",
            }.items():
                (group / name).write_text(value)
            found = MODULE.cgroup_directory(42, root / "cgroup", root / "proc")
            row = MODULE.measure({
                "Name": "/anico-prod-events",
                "HostConfig": {"Memory": 0},
                "Config": {"Labels": {"com.anico.environment": "prod"}},
            }, found)
            self.assertEqual((row["workingMiB"], row["peakMiB"], row["limitMiB"], row["oomKills"]), (60, 150, None, 1))


if __name__ == "__main__":
    unittest.main()
