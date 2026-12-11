"""Recompute the two memory tables from the eight INDEX-04 raw reports."""
import itertools
import json
from pathlib import Path
import sys

PHASES = ["buffer", "decode", "verify", "overlap", "unassigned"]


def classify(active):
    if len(active) > 1:
        return "overlap"
    return next(iter(active.values()), "unassigned")


def account(rows):
    # Charge only growth above all prior readings. Released pages and
    # allocations below the previous peak cannot be inferred from RSS.
    initial = peak = rows[0][1]
    growth = dict.fromkeys(PHASES, 0)
    for phase, value in rows:
        if value > peak:
            growth[phase] += value - peak
            peak = value
    assert sum(growth.values()) == peak - initial
    return [peak - initial, *growth.values()]


def summarize(report):
    events = report["events"]
    samples = report["samples"]
    assert report["wire"] == 33554432 and report["refusals"] == 2 and report["receipts"] == 8
    for request in [1, 2]:
        assert [e["phase"] for e in events if e["id"] == request] == ["buffer", "decode", "verify", "end"]
    assert len(events) == 8
    assert all(a["time"] < b["time"] and a["high"] <= b["high"] for a, b in zip(events, events[1:]))
    assert samples[0]["end"] <= events[0]["time"] and samples[-1]["start"] >= events[-1]["time"]
    assert all(a["end"] <= b["start"] for a, b in zip(samples, samples[1:]))
    assert max(s["processes"] for s in samples) > 1
    active = {}
    supervisor = []
    overlap = {}
    windows = []
    for event in events:
        if len(active) == 2:
            pair = tuple(sorted(active.values(), key=PHASES.index))
            overlap[pair] = overlap.get(pair, 0) + event["high"] - supervisor[-1][1]
        supervisor.append((classify(active), event["high"]))
        if event["phase"] == "end":
            del active[event["id"]]
        else:
            active[event["id"]] = event["phase"]
        windows.append((event["time"], classify(active)))
    assert not active
    assert any(label == "overlap" for _, label in windows) == (report["width"] == 2)

    tree = []
    for sample in samples:
        # ps can span multiple transitions. Only attribute an observation
        # when the full sampling interval fits between two events.
        phase = "unassigned"
        for (start, label), (end, _) in zip(windows, windows[1:]):
            if start <= sample["start"] <= sample["end"] <= end:
                phase = label
                break
        tree.append((phase, sample["bytes"]))
    parts = account(supervisor)
    assert sum(overlap.values()) == parts[4]
    return parts, account(tree), overlap


def main(folder):
    results = {}
    controls = {}
    for backend, reader, width in itertools.product(["sqlite", "postgres"], ["chunks", "declared"], [1, 2]):
        name = f"{backend}-{reader}-{width}"
        report = json.loads((folder / f"{name}.json").read_text())
        assert (report["backend"], report["reader"], report["width"]) == (backend, reader, width)
        for key in ["host", "binary"]:
            assert controls.setdefault(key, report[key]) == report[key]
        assert controls.setdefault(backend, report["database"]) == report["database"]
        results[name] = summarize(report)
    print(controls)
    for index, title in enumerate(["Supervisor", "Service tree"]):
        print(f"\n### {title}\n")
        print("| Run | Increase | Buffer | Decode | Verify | Overlap | Unassigned |")
        print("| --- | ---: | ---: | ---: | ---: | ---: | ---: |")
        for name, rows in results.items():
            cells = " | ".join(f"{value / 2**20:.2f}" for value in rows[index])
            print(f"| [{name}](raw/{name}.json) | {cells} |")


    print("\n### Simultaneous supervisor phases")
    pairs = list(itertools.combinations_with_replacement(PHASES[:3], 2))
    print("\n| Run | " + " | ".join(f"{a} + {b}" for a, b in pairs) + " |")
    print("| --- |" + " ---: |" * len(pairs))
    for name, (_, _, overlap) in results.items():
        if overlap:
            cells = " | ".join(f"{overlap.get(pair, 0) / 2**20:.2f}" for pair in pairs)
            print(f"| {name} | {cells} |")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
