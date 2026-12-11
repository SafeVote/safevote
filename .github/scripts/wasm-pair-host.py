"""Record Linux guest CPU conditions immediately before a Wasm measurement pair."""
import json
import os
from pathlib import Path
import platform
import time

# Counts are cumulative scheduler ticks. The guest and guest_nice counters
# duplicate time already in user and nice and must not be added again.
def ticks():
    result = {}
    for line in Path("/proc/stat").read_text().splitlines():
        name, *values = line.split()
        if name.startswith("cpu") and name[3:].isdigit():
            counters = list(map(int, values[:8]))
            if len(counters) != 8:
                raise ValueError("incomplete CPU counters")
            result[name] = counters
    if not result:
        raise ValueError("no per-CPU counters")
    return result


def window(before, after):
    if before.keys() != after.keys():
        raise ValueError("CPU set changed")
    cpus = {}
    for name, start in before.items():
        delta = [y - x for x, y in zip(start, after[name])]
        if min(delta) < 0 or sum(delta) == 0:
            raise ValueError("CPU counters reset or stalled")
        cpus[name] = {"total": sum(delta), "idle": delta[3], "steal": delta[7]}
    total = sum(cpu["total"] for cpu in cpus.values())
    idle = sum(cpu["idle"] for cpu in cpus.values())
    quiet = idle * 100 >= total * 95 and all(
        cpu["idle"] * 100 >= cpu["total"] * 80 and cpu["steal"] == 0 for cpu in cpus.values())
    return {"status": "quiet" if quiet else "busy", "cpuTicks": cpus}


def observe():
    report = {"system": platform.system(), "kernel": platform.release(), "arch": platform.machine(),
              "windows": []}
    if report["system"] != "Linux":
        return {**report, "status": "unsupported", "reason": "Linux /proc/stat required"}
    try:
        report["affinity"] = sorted(os.sched_getaffinity(0))
        quota = Path("/sys/fs/cgroup/cpu.max")
        report["cgroupV2CpuMax"] = quota.read_text().strip() if quota.is_file() else None
        for _ in range(3):
            before = ticks()
            start = time.monotonic()
            time.sleep(5)
            reading = window(before, ticks())
            reading.update(durationSeconds=round(time.monotonic() - start, 3),
                           endUnixTime=time.time(), loadAverage=os.getloadavg())
            report["windows"].append(reading)
            if reading["status"] == "quiet":
                break
        return {**report, "status": reading["status"]}
    except (OSError, ValueError) as exc:
        return {**report, "status": "unsupported", "reason": str(exc)}


if __name__ == "__main__":
    print(json.dumps(observe(), separators=(",", ":")))
