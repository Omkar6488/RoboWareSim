"""Phase 6: What-if — clone determinism, LIVE unaffected, scenario divergence, endpoint contracts"""
import json
from fastapi.testclient import TestClient
from app.main import app, server
from app.sim.navgrid import load_layout
from app.sim.engine import SimEngine
from app.sim.whatif import run_whatif
from app.schema import WhatIfResult

L = load_layout()


def test_clone_is_deterministic_and_independent():
    e = SimEngine(L, seed=42)
    for _ in range(2000): e.step()
    snap = json.dumps(e.state, sort_keys=True)
    a, b = e.clone(), e.clone()
    for _ in range(1000): a.step(); b.step()
    assert json.dumps(a.state, sort_keys=True) == json.dumps(b.state, sort_keys=True)
    assert json.dumps(e.state, sort_keys=True) == snap           # LIVE untouched
    assert a.state["sim"]["tick"] == e.state["sim"]["tick"] + 1000


def test_whatif_compound_scenario_hurts_task_time():
    e = SimEngine(L, seed=42)
    for _ in range(3000): e.step()
    r = run_whatif(e.clone(), e.clone(), {"injections": [{"kind": "CONVEYOR_FAILURE", "conveyor_id": "CV03"}, {"kind": "HUMAN_INTRUSION", "zone_id": "B", "duration_ticks": 900}, {"kind": "TASK_BURST", "count": 20, "priority": "HIGH"}], "duration_ticks": 3000}, e.state["sim"]["tick"])
    b, s = r["window"]["baseline"], r["window"]["scenario"]
    assert e.state["sim"]["tick"] == 3000
    assert s["avg_task_time_s"] > b["avg_task_time_s"] * 1.15
    # (No assertion on throughput: TASK_BURST adds more tasks so completed count may exceed baseline; key metric is avg task time degrading above)
    assert any(ev["type"] == "CONVEYOR_STATUS_CHANGED" for ev in r["key_events"])
    assert r["ai_recommendation"]
    WhatIfResult.model_validate(r)   # Full result must satisfy shared contract (extra="forbid": any extra field fails)


def test_whatif_ensemble_ranges_and_event_diff():
    """round-10 A1+A3: multi-seed ranges (min<=median<=max, pair0 delta within range), identifiable event-stream divergence, overall reproducibility"""
    e = SimEngine(L, seed=7)
    for _ in range(1500): e.step()
    req = {"scenario_name": "cv03", "injections": [{"kind": "CONVEYOR_FAILURE", "conveyor_id": "CV03"}],
           "duration_ticks": 1200, "run_baseline": True, "ensemble_seeds": 3}

    def run_once():
        pairs = [(e.clone(), e.clone()) for _ in range(3)]
        return run_whatif(pairs[0][0], pairs[0][1], req, e.state["sim"]["tick"], extra_pairs=pairs[1:])

    r = run_once()
    ens = r["ensemble"]
    assert ens["seeds_run"] == 3 and r["request"]["ensemble_seeds"] == 3
    for k, rng in ens["delta_range"].items():
        assert rng["min"] <= rng["median"] <= rng["max"], k
        assert rng["min"] - 1e-9 <= r["delta"][k] <= rng["max"] + 1e-9, f"pair0 delta of {k} outside range"
    for k, rng in ens["scenario_range"].items():
        assert rng["min"] <= rng["median"] <= rng["max"], k
    # Reseeding must actually produce distinct random streams (otherwise all pairs match and ranges collapse to a point)
    assert any(rng["min"] != rng["max"] for rng in ens["scenario_range"].values()), "reseeding produced identical runs"
    # A3: tick-grouped comparison — first divergence tick is the first step after injection (conveyor status event),
    # and the baseline side at that tick must have no events (review P1: never pair unrelated events from later ticks)
    t0 = e.state["sim"]["tick"]
    ed = r["event_diff"]
    assert ed and ed["first_divergence"], "no divergence found for a conveyor failure"
    fd = ed["first_divergence"]
    assert fd["tick"] == t0 + 1, fd
    assert any(ev["type"] == "CONVEYOR_STATUS_CHANGED" for ev in fd["scenario"]), fd
    assert all(ev["tick"] == fd["tick"] for ev in fd["scenario"] + fd["baseline"]), "divergence events must share the divergence tick"
    assert fd["baseline"] == [], "baseline had no event at the injection tick; pairing anything here is the P1 bug"
    assert ed["complete"] is True and ed["compared_until_tick"] == t0 + 1200
    assert any(c["delta"] != 0 for c in ed["event_count_delta"])
    assert not any(c["type"] == "SCENARIO_INJECTED" for c in ed["event_count_delta"])
    WhatIfResult.model_validate(r)   # ensemble / event_diff / window all conform to shared contract
    # Reproducible: same start_tick + same pair index -> same derived seed -> entire result (excluding timing) bit-identical
    r2 = run_once()
    strip = lambda d: {k: v for k, v in d.items() if k != "compute_ms"}
    assert json.dumps(strip(r), sort_keys=True) == json.dumps(strip(r2), sort_keys=True)
    # Single-seed path unaffected: no ensemble field, no ensemble results
    r1 = run_whatif(e.clone(), e.clone(), {**req, "ensemble_seeds": 1}, t0)
    assert "ensemble" not in r1 and r1["request"]["ensemble_seeds"] == 1
    assert r1["event_diff"]["first_divergence"]           # A3 is independent of ensemble; present in single-seed too
    # review P2: when baseline is off, scenario_range is still present (no delta_range, no event_diff)
    pairs = [(None, e.clone()) for _ in range(3)]
    r0 = run_whatif(None, pairs[0][1], {**req, "run_baseline": False}, t0, extra_pairs=pairs[1:])
    assert r0["ensemble"]["scenario_range"] and "delta_range" not in r0["ensemble"] and "event_diff" not in r0
    assert r0["delta"] == {}
    WhatIfResult.model_validate(r0)
    # Compute budget: seeds * duration <= 9000 -> at 5 seeds, 6000 ticks is clamped to 1800
    from app.sim.whatif import ensemble_duration_cap
    assert ensemble_duration_cap(1) == 6000 and ensemble_duration_cap(3) == 3000 and ensemble_duration_cap(5) == 1800


def test_whatif_busy_rejects_instead_of_queueing():
    """review capacity risk: only one What-if runs at a time; when busy, immediately raise WhatIfBusy (WS -> ERROR BUSY, REST -> 503) without queueing"""
    import asyncio
    import pytest
    from app.sim.whatif import WhatIfBusy

    class HeldLock:
        def locked(self): return True

    real = server._whatif_lock
    server._whatif_lock = HeldLock()   # type: ignore[assignment]
    try:
        with pytest.raises(WhatIfBusy):
            asyncio.run(server.run_whatif_safe({"injections": [], "duration_ticks": 100}))
    finally:
        server._whatif_lock = real


def test_whatif_endpoints():
    with TestClient(app) as client:
        body = {"scenario_name": "t", "injections": [{"kind": "ROBOT_FAILURE", "robot_id": "R07"}], "duration_ticks": 300, "run_baseline": True}
        r = client.post("/api/whatif", json=body); assert r.status_code == 200
        d = r.json(); assert "delta" in d and d["window"]["scenario"]["robots_offline"] == 1
        assert client.post("/api/whatif", json={"injections": [{"kind": "NOPE"}]}).status_code == 400
        with client.websocket_connect("/ws") as ws:
            ws.receive_json()
            ws.send_json({"type": "WHATIF_RUN", "request": body, "request_id": "w-test-1"})
            for _ in range(400):
                m = ws.receive_json()
                if m["type"] == "WHATIF_RESULT":
                    assert m["request_id"] == "w-test-1" and m["result"]["request"]["duration_ticks"] == 300; break
            else:
                raise AssertionError("no WHATIF_RESULT")
        server.paused = True
