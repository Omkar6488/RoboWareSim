"""
What-if Simulation (Spec 17 / Demo 08)

  Baseline ──clone──▶ run N ticks ──▶ KPI_b
  LIVE state ─┤
  Scenario ──clone──▶ inject ──▶ run N ticks ──▶ KPI_s      →  delta / key events / AI recommendation

Both clones start from the same tick and the same RNG state, so differences come solely from the injection (the value of a deterministic engine).
The LIVE engine is completely unaffected.

round-10 (community feedback):
  A1 multi-seed ensemble (Vijay) — when ensemble_seeds > 1, run N-1 extra clone pairs, resetting each pair's engines
     to the same derived seed (determined by start_tick and pair index, so the overall result remains reproducible),
     reporting min/median/max of KPI deltas. Pair 0 preserves the original RNG stream so headline fields behave identically
     to the prior version. The range quantifies internal model stochasticity, not real-world uncertainty.
  A3 event-stream divergence (mohsen) — pair 0 is a matched-seed pair whose two event streams are bit-identical before injection;
     after filtering out SCENARIO_INJECTED markers, find the first mismatched event (= first divergence point)
     and report per-type event count deltas so delays/cascades can be pinpointed rather than hidden in averages.
"""
from __future__ import annotations

import os
import time
from typing import Any, Callable

from .engine import SimEngine, mulberry32

MAX_SIG = 4000                      # Cap per event-stream signature (divergence almost always happens right at injection, well below this)
ENSEMBLE_MAX = 5                    # Ensemble cap (free-tier compute budget)
ENSEMBLE_BUDGET_TICKS = 9000        # Cap on seeds * duration per side when ensemble > 1: 3 seeds -> 5 min, 5 seeds -> 3 min


class WhatIfBusy(Exception):
    """Only one What-if may run at a time; callers should immediately return BUSY (WS ERROR / REST 503) without queueing."""


def ensemble_duration_cap(seeds: int) -> int:
    """Per-run duration cap (ticks) for ensemble. Uncapped at seeds=1 (keeps 6000). Frontend dropdown uses the same rule."""
    return 6000 if seeds <= 1 else max(300, ENSEMBLE_BUDGET_TICKS // seeds)

METRICS = [
    # key, label, higher_is_better
    ("completed", "Tasks completed", True),
    ("throughput_per_min", "Throughput (tasks/min)", True),
    ("avg_task_time_s", "Avg task time (s)", False),
    ("on_time_rate", "On-time rate", True),
    ("avg_wait_s", "Avg wait per robot (s)", False),
    ("utilization", "Utilization", True),
    ("congestion_index", "Congestion index", False),
    ("replans", "Route replans", False),
    ("transfers", "Task transfers", False),
    ("energy_kwh", "Energy (kWh)", False),
    ("robots_offline", "Robots offline/error", False),
    ("pending_end", "Pending tasks at end", False),
]


def _window_kpi(eng: SimEngine, start_tick: int, start_completed: int, start_wait: float, start_energy: float, duration: int, counts: dict[str, int]) -> dict[str, Any]:
    S = eng.state; K = S["kpi"]; robots = list(S["robots"].values())
    completed = eng.completed_count - start_completed
    minutes = max(1e-9, duration / 600)
    done = [t for t in S["tasks"].values() if t["status"] == "COMPLETED" and t["completed_tick"] is not None and t["completed_tick"] > start_tick]
    avg_task = (sum(t["completed_tick"] - t["created_tick"] for t in done) / len(done) / 10) if done else 0
    on_time = (sum(1 for t in done if t["deadline_tick"] is None or t["completed_tick"] <= t["deadline_tick"]) / len(done)) if done else 1.0
    wait_total = sum(r["stats"]["wait_ticks"] for r in robots)
    energy = sum(r["stats"]["energy_wh"] for r in robots)
    return {
        "completed": completed,
        "throughput_per_min": round(completed / minutes, 2),
        "avg_task_time_s": round(avg_task, 1),
        "on_time_rate": round(on_time, 3),
        "avg_wait_s": round((wait_total - start_wait) / len(robots) / 10, 1),
        "utilization": round(K["operation"]["avg_utilization"], 3),
        "congestion_index": K["efficiency"]["congestion_index"],
        "replans": counts.get("ROUTE_REPLANNED", 0),     # Counted from the full run's event stream, not limited by the 500-event ring
        "transfers": counts.get("TASK_TRANSFERRED", 0),
        "energy_kwh": round((energy - start_energy) / 1000, 3),
        "robots_offline": sum(1 for r in robots if r["status"] in ("OFFLINE", "ERROR")),
        "pending_end": K["operation"]["pending"],
    }


def _run(eng: SimEngine, injections: list[dict[str, Any]], duration: int) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any], dict[str, int], list[tuple[int, str, str]]]:
    start_tick = eng.state["sim"]["tick"]
    start_completed = eng.completed_count
    start_wait = sum(r["stats"]["wait_ticks"] for r in eng.state["robots"].values())
    start_energy = sum(r["stats"]["energy_wh"] for r in eng.state["robots"].values())
    eng.state["sim"]["mode"] = "WHATIF"
    for inj in injections:
        eng.inject(inj)
    events: list[dict[str, Any]] = []
    counts: dict[str, int] = {}
    sig: list[tuple[int, str, str]] = []   # Event-stream signature (tick, type, message): used for A3 divergence comparison
    for _ in range(duration):
        eng.step()
        if eng.new_events:
            for e in eng.new_events:
                counts[e["type"]] = counts.get(e["type"], 0) + 1
                if len(sig) < MAX_SIG:
                    sig.append((e["tick"], e["type"], e["message"]))
                if e["severity"] in ("MEDIUM", "HIGH", "CRITICAL"):
                    events.append(e)
            eng.new_events = []
    eng._update_kpi()
    return _window_kpi(eng, start_tick, start_completed, start_wait, start_energy, duration, counts), events, eng.state["kpi"], counts, sig


def _range(values: list[float]) -> dict[str, float]:
    v = sorted(values)
    n = len(v)
    med = v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2
    return {"min": round(v[0], 3), "median": round(med, 3), "max": round(v[-1], 3)}


def _fmt_ev(e: tuple[int, str, str]) -> dict[str, Any]:
    return {"tick": e[0], "type": e[1], "message": e[2]}


def _event_diff(base_sig: list[tuple[int, str, str]], scen_sig: list[tuple[int, str, str]],
                base_counts: dict[str, int], scen_counts: dict[str, int], end_tick: int) -> dict[str, Any]:
    """A3: compare two matched-seed event streams grouped by tick (cannot compare by array index — after injection
    scenario has an extra event, shifting all subsequent indices and pairing unrelated baseline events).
    Before injection the two streams are bit-identical (deterministic); after filtering out SCENARIO_INJECTED markers,
    the first tick where the two event multisets differ is the divergence point.
    Reports events appearing only in scenario and only in baseline at that tick (may be empty if one side had none).
    Signatures are capped (MAX_SIG): only compare over ticks fully recorded on both sides; if no divergence is found
    before truncation, complete=False and the streams cannot be claimed identical."""
    scen_f = [e for e in scen_sig if e[1] != "SCENARIO_INJECTED"]
    b_trunc = len(base_sig) >= MAX_SIG
    s_trunc = len(scen_sig) >= MAX_SIG
    # On a truncated side, the last tick may be partially recorded -> compare only up to (last_complete_tick - 1)
    covered = end_tick
    if b_trunc: covered = min(covered, base_sig[-1][0] - 1)
    if s_trunc: covered = min(covered, scen_sig[-1][0] - 1)
    by_tick_b: dict[int, list[tuple[int, str, str]]] = {}
    by_tick_s: dict[int, list[tuple[int, str, str]]] = {}
    for e in base_sig:
        if e[0] <= covered: by_tick_b.setdefault(e[0], []).append(e)
    for e in scen_f:
        if e[0] <= covered: by_tick_s.setdefault(e[0], []).append(e)
    first = None
    for t in sorted(set(by_tick_b) | set(by_tick_s)):
        b = sorted(by_tick_b.get(t, []))
        s = sorted(by_tick_s.get(t, []))
        if b != s:
            # Multiset difference: events appearing on only one side (identical events on both sides at the same tick are not divergence)
            b_rest, s_only = list(b), []
            for e in s:
                if e in b_rest: b_rest.remove(e)
                else: s_only.append(e)
            first = {"tick": t, "scenario": [_fmt_ev(e) for e in s_only], "baseline": [_fmt_ev(e) for e in b_rest]}
            break
    keys = (set(base_counts) | set(scen_counts)) - {"SCENARIO_INJECTED"}
    deltas = [{"type": k, "delta": scen_counts.get(k, 0) - base_counts.get(k, 0)} for k in keys]
    deltas = sorted((d for d in deltas if d["delta"] != 0), key=lambda d: (-abs(d["delta"]), d["type"]))
    return {
        "first_divergence": first,
        "event_count_delta": deltas[:12],
        "compared_until_tick": covered,
        "complete": not (b_trunc or s_trunc) or first is not None,   # Divergence found -> conclusion holds; not found & truncated -> cannot claim identical
    }


def run_whatif(base_eng: SimEngine, scen_eng: SimEngine, request: dict[str, Any], start_tick: int,
               extra_pairs: list[tuple[SimEngine | None, SimEngine]] | None = None,
               progress: Callable[[int, int], None] | None = None) -> dict[str, Any]:
    """Run What-if. Caller must clone the live engine on the main event loop before passing them in (avoids concurrent
    read/write with the simulation loop); this function only touches those independent clones and is safe on a worker thread.
    extra_pairs (A1 ensemble): (baseline, scenario) pairs for seeds 1..N-1; each pair's two engines are reset to
    the same derived seed (determined by start_tick and pair index -> reproducible), so differences within a pair still
    come solely from the injection.
    progress(done, total): called once per completed pair (on the worker thread) so the server can push progress to the frontend."""
    extra_pairs = extra_pairs or []
    total_pairs = 1 + len(extra_pairs)
    duration = int(request.get("duration_ticks", 600))
    duration = max(50, min(duration, ensemble_duration_cap(total_pairs)))
    injections = [dict(i) for i in request.get("injections", [])]
    for i in injections:
        i.pop("at_tick", None)
    run_baseline = bool(request.get("run_baseline", True))
    t0 = time.perf_counter()
    base_win, _, base_kpi, base_counts, base_sig = _run(base_eng, [], duration) if run_baseline else (None, [], None, {}, [])
    scen_win, scen_events, scen_kpi, scen_counts, scen_sig = _run(scen_eng, injections, duration)
    if progress: progress(1, total_pairs)

    # A1: remaining seed pairs (reset RNG -> same initial state, different random stream)
    scen_wins = [scen_win]
    deltas_all: list[dict[str, float]] = []
    for idx, (b_eng, s_eng) in enumerate(extra_pairs, start=1):
        seed_i = (start_tick * 2654435761 + idx * 1013904223) & 0xFFFFFFFF
        if b_eng is not None:
            b_eng.rng = mulberry32(seed_i)
        s_eng.rng = mulberry32(seed_i)
        b_win_i = _run(b_eng, [], duration)[0] if (run_baseline and b_eng is not None) else None
        s_win_i = _run(s_eng, injections, duration)[0]
        scen_wins.append(s_win_i)
        if b_win_i:
            deltas_all.append({k: round(s_win_i[k] - b_win_i[k], 3) for k, _, _ in METRICS})
        if progress: progress(idx + 1, total_pairs)
    elapsed = time.perf_counter() - t0

    delta: dict[str, float] = {}
    if base_win:
        for k, _, _ in METRICS:
            delta[k] = round(scen_win[k] - base_win[k], 3)
        deltas_all.insert(0, delta)
    rec = recommendation(request, base_win, scen_win, delta)
    result = {
        "request": {"scenario_name": request.get("scenario_name", "scenario"), "injections": injections, "duration_ticks": duration, "run_baseline": run_baseline,
                    "ensemble_seeds": 1 + len(extra_pairs)},
        "baseline_kpi": base_kpi or scen_kpi,
        "scenario_kpi": scen_kpi,
        "delta": delta,
        "key_events": scen_events[:40],
        "ai_recommendation": rec,
        # Supplementary (outside schema, for frontend comparison table)
        "window": {"baseline": base_win, "scenario": scen_win, "metrics": [{"key": k, "label": l, "higher_is_better": h} for k, l, h in METRICS]},
        "start_tick": start_tick,
        "compute_ms": round(elapsed * 1000),
    }
    if extra_pairs:
        result["ensemble"] = {
            "seeds_run": 1 + len(extra_pairs),
            "scenario_range": {k: _range([w[k] for w in scen_wins]) for k, _, _ in METRICS},
            **({"delta_range": {k: _range([d[k] for d in deltas_all]) for k, _, _ in METRICS}} if deltas_all else {}),
        }
    if run_baseline:
        result["event_diff"] = _event_diff(base_sig, scen_sig, base_counts, scen_counts, start_tick + duration)
    return result


def recommendation(request: dict[str, Any], base: dict[str, Any] | None, scen: dict[str, Any], delta: dict[str, float]) -> str:
    kinds = [i["kind"] for i in request.get("injections", [])]
    if not base:
        return f"Scenario ran {scen['completed']} tasks at {scen['throughput_per_min']} tasks/min (no baseline requested)."
    pct = lambda k: (delta[k] / base[k] * 100) if base.get(k) else 0.0
    parts = []
    tp = pct("throughput_per_min")
    parts.append(f"Throughput {tp:+.0f}% ({base['throughput_per_min']} → {scen['throughput_per_min']} tasks/min), avg task time {delta['avg_task_time_s']:+.0f} s, waiting {delta['avg_wait_s']:+.0f} s/robot, replans {delta['replans']:+.0f}.")
    if "ROBOT_FAILURE" in kinds:
        parts.append("Losing one robot is absorbed by the fleet if throughput drops < 10%; otherwise schedule maintenance when the pending queue is short.")
    if "CONVEYOR_FAILURE" in kinds:
        parts.append("Conveyor failure is the dominant cost: unloading ×4 at the fed station creates a queue. Pre-position a manual unloading crew or re-route PICK tasks to the other packing station.")
    if "HUMAN_INTRUSION" in kinds:
        parts.append("Zone blocking mostly adds travel distance; keep walkways outside robot aisles and shorten the blocked window with faster VLM clearance.")
    if "TRAFFIC_CONGESTION" in kinds:
        parts.append("Speed limits hurt less than blocking; the traffic-weighted A* spreads load, so congestion stays local.")
    if "TASK_BURST" in kinds:
        parts.append("A burst raises pending depth but completes within the window if utilization was < 80% before.")
    text = " ".join(parts)
    # Optional LLM version: two-sentence recommendation
    if os.environ.get("OPENAI_API_KEY"):
        try:
            from ..ai.copilot import _client
            client = _client()
            if client:
                resp = client.chat.completions.create(
                    model=os.environ.get("OPENAI_MODEL", "gpt-4o-mini"), temperature=0.2, max_tokens=160,
                    messages=[{"role": "system", "content": "You are a warehouse operations analyst. Given a what-if simulation comparison, write 2 concise sentences: the impact, then the single most useful mitigation. Plain text."},
                              {"role": "user", "content": f"Scenario: {kinds}. Baseline: {base}. Scenario result: {scen}. Delta: {delta}."}],
                )
                llm = (resp.choices[0].message.content or "").strip()
                if llm:
                    return llm
        except Exception:
            pass
    return text
