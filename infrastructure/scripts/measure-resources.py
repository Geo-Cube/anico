"""Read-only measurement of container memory/CPU against limits; prints no environment or secrets.

Usage: ssh anico-server python3 - < infrastructure/scripts/measure-resources.py
"""
import json
from pathlib import Path
import subprocess

MIB = 1024 * 1024


def cgroup_directory(pid, root=Path('/sys/fs/cgroup'), proc=Path('/proc')):
    # cgroup v2: jediný řádek "0::/cesta".
    for line in (proc / str(pid) / 'cgroup').read_text().splitlines():
        if line.startswith('0::/'):
            return root / line[4:]
    raise RuntimeError('cgroup v2 is required')


def counters(text):
    return {key: int(value) for key, value in (line.split() for line in text.splitlines())}


def measure(container, directory):
    limit = container['HostConfig']['Memory']
    current = int((directory / 'memory.current').read_text())
    # Cache souborů jádro pod tlakem uvolní; pracovní sada je bez ní.
    working = current - counters((directory / 'memory.stat').read_text())['inactive_file']
    return {
        'name': container['Name'].lstrip('/'),
        'environment': (container['Config']['Labels'] or {}).get('com.anico.environment', 'management'),
        'workingMiB': round(max(working, 0) / MIB),
        'peakMiB': round(int((directory / 'memory.peak').read_text()) / MIB),
        'limitMiB': round(limit / MIB) if limit else None,
        'oomKills': counters((directory / 'memory.events').read_text())['oom_kill'],
        'cpuSeconds': round(counters((directory / 'cpu.stat').read_text())['usage_usec'] / 1e6),
        'throttledPeriods': counters((directory / 'cpu.stat').read_text()).get('nr_throttled', 0),
    }


def main():
    ids = subprocess.check_output(['docker', 'ps', '--quiet', '--no-trunc'], text=True).split()
    if not ids:
        raise SystemExit('No running containers')
    containers = json.loads(subprocess.check_output(['docker', 'inspect', *ids], text=True))
    rows = sorted((measure(item, cgroup_directory(item['State']['Pid'])) for item in containers),
                  key=lambda row: (row['environment'], row['name']))
    columns = list(rows[0])
    print('\t'.join(columns))
    for row in rows:
        print('\t'.join('-' if row[key] is None else str(row[key]) for key in columns))
    memory = {line.split(':')[0]: int(line.split()[1]) // 1024
              for line in Path('/proc/meminfo').read_text().splitlines()}
    print(f"\nHost MiB: total {memory['MemTotal']}, available {memory['MemAvailable']}, swap {memory['SwapTotal']}")
    print(f"Containers MiB: working set {sum(row['workingMiB'] for row in rows)}, "
          f"limits {sum(row['limitMiB'] or 0 for row in rows)}, "
          f"without limit {sum(row['limitMiB'] is None for row in rows)}")


if __name__ == '__main__':
    main()
