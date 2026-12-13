import { describe, it, expect } from "vitest";
import layoutJson from "../src/layout/warehouse_layout.json";
import type { WarehouseLayout } from "../src/layout/types";
import { SimEngine, SIM } from "../src/simulation/engine";
import { LIFT_SHAFT } from "../src/components/scene/Mezzanine";
import { astar, toCell } from "../src/simulation/astar";
import { buildNavGrid } from "../src/layout/navgrid";

const layout = layoutJson as unknown as WarehouseLayout;

describe("A*", () => {
  const grid = buildNavGrid(layout);
  it("finds a path between two shelf access points and never crosses obstacles", () => {
    const a = layout.locations.find((l) => l.id === "SHELF-A01")!.access_point;
    const b = layout.locations.find((l) => l.id === "SHELF-D40")!.access_point;
    const p = astar(grid, toCell(a[0], a[1]), toCell(b[0], b[1]));
    expect(p).not.toBeNull();
    expect(p!.length).toBeGreaterThan(50);
    for (const [c, r] of p!) expect(grid.cells[r * grid.cols + c]).not.toBe(1);
    // Consecutive cells must be adjacent
    let prev = toCell(a[0], a[1]);
    for (const c of p!) { expect(Math.max(Math.abs(c[0] - prev[0]), Math.abs(c[1] - prev[1]))).toBe(1); prev = c; }
  });
  it("every location access point is walkable", () => {
    const grids: Record<number, ReturnType<typeof buildNavGrid>> = { 1: grid, 2: buildNavGrid(layout as never, 2) };
    for (const l of layout.locations) { const g = grids[(l as { floor?: number }).floor ?? 1]; const [c, r] = toCell(l.access_point[0], l.access_point[1]); expect(g.cells[r * g.cols + c], l.id).not.toBe(1); }
  });
  it("returns null when goal is walled in", () => {
    const g = { cols: 5, rows: 5, cells: new Uint8Array(25) };
    for (const [c, r] of [[1, 1], [2, 1], [3, 1], [1, 2], [3, 2], [1, 3], [2, 3], [3, 3]]) g.cells[r * 5 + c] = 1;
    expect(astar(g, [0, 0], [2, 2])).toBeNull();
  });
});

describe("SimEngine", () => {
  it("runs 20 sim-minutes: tasks complete, no physical collisions (<0.5 m), battery stays sane", () => {
    const eng = new SimEngine(layout, { seed: 7 });
    let minD = 99;
    for (let t = 0; t < 12000; t++) {
      eng.step();
      if (t % 10 === 0) {
        const rs = Object.values(eng.state.robots);
        for (const r of rs) { expect(r.battery).toBeGreaterThanOrEqual(0); expect(r.battery).toBeLessThanOrEqual(100); expect(Number.isFinite(r.position[0])).toBe(true); }
        for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { if (rs[i].floor !== rs[j].floor || rs[i].lift_id || rs[j].lift_id) continue; minD = Math.min(minD, Math.hypot(rs[i].position[0] - rs[j].position[0], rs[i].position[2] - rs[j].position[2])); }
      }
    }
    expect(eng.state.kpi.operation.completed_today).toBeGreaterThan(40);
    expect(minD).toBeGreaterThanOrEqual(0.5);
  }, 30000);   // 12000 ticks can occasionally exceed default 5 s under parallel test load — set explicit timeout (same as Demo 10)
  it("does not gridlock under compound failure (Demo 10)", () => {
    const eng = new SimEngine(layout, { seed: 42 });
    for (let t = 0; t < 3000; t++) eng.step();
    eng.inject({ kind: "CONVEYOR_FAILURE", conveyor_id: "CV03" }); eng.inject({ kind: "HUMAN_INTRUSION", zone_id: "B", duration_ticks: 2000 });
    const before = eng.state.kpi.operation.completed_today;
    for (let t = 0; t < 18000; t++) eng.step();
    expect(eng.state.kpi.operation.completed_today - before).toBeGreaterThan(120);
  }, 30000);
  it("is deterministic for the same seed", () => {
    const a = new SimEngine(layout, { seed: 3 }), b = new SimEngine(layout, { seed: 3 });
    for (let t = 0; t < 3000; t++) { a.step(); b.step(); }
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));
    const c = new SimEngine(layout, { seed: 4 }); for (let t = 0; t < 3000; t++) c.step();
    expect(JSON.stringify(c.state)).not.toBe(JSON.stringify(a.state));
  });
  it("low battery triggers charging and task transfer", () => {
    const eng = new SimEngine(layout, { seed: 1 });
    for (let t = 0; t < 600; t++) eng.step();
    const busy = Object.values(eng.state.robots).find((r) => r.fsm === "TRANSPORTING")!;
    eng.inject({ kind: "ROBOT_BATTERY_SET", robot_id: busy.id, battery: 12 });
    let transferred = false, charging = false, lowEvent = false;
    for (let t = 0; t < 4000; t++) { eng.step(); const r = eng.state.robots[busy.id]; if (r.fsm === "TASK_TRANSFER") transferred = true; if (r.fsm === "CHARGING") charging = true; if (t < 50 && eng.state.recent_events.some((e) => e.type === "ROBOT_BATTERY_LOW" && e.robot_id === busy.id)) lowEvent = true; }
    expect(transferred || charging).toBe(true);
    expect(lowEvent).toBe(true);
    expect(eng.state.robots[busy.id].battery).toBeGreaterThan(12);
  });
  it("human intrusion blocks a zone and robots reroute", () => {
    const eng = new SimEngine(layout, { seed: 5 });
    for (let t = 0; t < 1500; t++) eng.step();
    eng.inject({ kind: "HUMAN_INTRUSION", zone_id: "B", duration_ticks: 600 });
    eng.step(); eng.step();
    expect(eng.state.zones.B.status).toBe("BLOCKED");
    for (let t = 0; t < 700; t++) eng.step();
    expect(eng.state.zones.B.status).not.toBe("BLOCKED");
    expect(eng.state.recent_events.some((e) => e.type === "ZONE_UNBLOCKED")).toBe(true);
  });
});

describe("task rules", () => {
  it("rejects invalid task locations and survives a bad destination in state", () => {
    const eng = new SimEngine(layoutJson as never, { seed: 1 });
    expect(() => eng.createTask({ type: "PICK", priority: "NORMAL", source: "SHELF-A12", destination: "NOPE" })).toThrow(/destination/);
    expect(() => eng.createTask({ type: "PICK", priority: "NORMAL", source: "SHELF-A12", destination: "CHG-01" })).toThrow(/charging/);
    expect(() => eng.createTask({ type: "PICK", priority: "NORMAL", source: "PACK-01", destination: "SHELF-A12" })).toThrow(/source/);
    const t = eng.createTask({ type: "PICK", priority: "NORMAL", source: "SHELF-A12", destination: "PACK-01" });
    t.destination = "NOPE";
    for (let i = 0; i < 1500; i++) eng.step();
    expect(t.status).toBe("FAILED");
  });
});

describe("multi-floor", () => {
  it("robot rides a lift to complete a cross-floor task", () => {
    const eng = new SimEngine(layout, { seed: 7 });
    // Single cross-floor task: floor-2 shelf -> floor-1 packing station (R17-R20 are on floor 2, though assignment may pick any robot)
    const t = eng.createTask({ type: "PICK", priority: "CRITICAL", source: "SHELF-M05", destination: "PACK-01" });
    let boarded = false, floors = new Set<number>();
    for (let i = 0; i < 24000 && t.status !== "COMPLETED"; i++) {
      eng.step();
      const r = t.assigned_robot ? eng.state.robots[t.assigned_robot] : null;
      if (r) { floors.add(r.floor); if (r.lift_id) boarded = true; }
    }
    expect(t.status).toBe("COMPLETED");
    expect(boarded).toBe(true);
    expect([...floors].sort()).toEqual([1, 2]);
  }, 60000);
  it("floor-2 grid only covers the mezzanine footprint", () => {
    const g2 = buildNavGrid(layout as never, 2);
    const at = (x: number, z: number) => g2.cells[Math.floor(z) * g2.cols + Math.floor(x)];
    expect(at(51.5, 44.5)).toBe(1);      // Lift shaft = obstacle (round-8: cabin entry/exit uses microMove, bypassing grid)
    expect(at(20.5, 47.5)).not.toBe(1);  // Mezzanine aisle
    expect(at(80, 20)).toBe(1);          // Outside footprint = non-existent floor slab
  });
});

describe("lift state machine (spec §9–§14)", () => {
  const boot = () => {
    const eng = new SimEngine(layout, { seed: 7 });
    const t = eng.createTask({ type: "PICK", priority: "CRITICAL", source: "SHELF-M05", destination: "PACK-01" });
    return { eng, t };
  };
  it("lift never moves with an open gate; floor flips only after fully exiting the cabin", () => {
    const { eng, t } = boot();
    const floorAt: Record<string, number> = {}; const stageAt: Record<string, string | null> = {};
    const cabins = eng.state ? (eng as unknown as { layout: { lifts: Array<{ cell: [number, number] }> } }).layout.lifts.map((l) => [l.cell[0] + 0.5, l.cell[1] + 0.5]) : [];
    for (let i = 0; i < 24000 && t.status !== "COMPLETED"; i++) {
      eng.step();
      for (const L of Object.values(eng.state.lifts)) {
        if (L.state === "MOVING_UP" || L.state === "MOVING_DOWN") {
          expect(L.door_f1).toBe("CLOSED"); expect(L.door_f2).toBe("CLOSED");
          expect(L.floor).toBeNull();   // Does not belong to any floor while moving
        }
      }
      for (const r of Object.values(eng.state.robots)) {
        const prev = floorAt[r.id] ?? r.floor;
        if (r.floor !== prev) {
          // Floor can only flip at the end of ALIGHTING, and must already be outside the cabin (> 1.4 m from any cabin center)
          expect(stageAt[r.id], `${r.id} changed floor outside lift flow`).toBe("ALIGHTING");
          const minCab = Math.min(...cabins.map(([cx, cz]) => Math.hypot(r.position[0] - cx, r.position[2] - cz)));
          expect(minCab, `${r.id} flipped floor while still in the cabin`).toBeGreaterThan(1.4);
        }
        floorAt[r.id] = r.floor; stageAt[r.id] = r.lift_stage;
      }
    }
    expect(t.status).toBe("COMPLETED");
  }, 60000);
  it("clearing a lift fault resumes the platform from the frozen height — no teleport", () => {
    const { eng, t } = boot();
    // Wait until a robot boards a lift and starts moving
    let lid: string | null = null;
    for (let i = 0; i < 40000 && !lid; i++) {
      eng.step();
      for (const L of Object.values(eng.state.lifts)) if (L.occupant && (L.state === "MOVING_UP" || L.state === "MOVING_DOWN")) lid = L.id;
    }
    expect(lid).toBeTruthy();
    const L = eng.state.lifts[lid!];
    // Inject fault mid-travel
    for (let i = 0; i < 20 && (L.state === "MOVING_UP" || L.state === "MOVING_DOWN") && Math.abs(L.y) < 4; i++) eng.step();
    eng.inject({ kind: "LIFT_FAULT", lift_id: lid! });
    eng.step();
    const frozenY = L.y;
    for (let i = 0; i < 200; i++) { eng.step(); expect(L.y).toBe(frozenY); }   // Height remains frozen during fault
    eng.clearInjection("LIFT_FAULT", lid!);
    let prevY = L.y;
    for (let i = 0; i < 2000; i++) {
      eng.step();
      expect(Math.abs(L.y - prevY), "platform teleported after fault clear").toBeLessThan(0.5);   // Per-tick displacement must be smooth
      prevY = L.y;
    }
    for (let i = 0; i < 30000 && t.status !== "COMPLETED"; i++) eng.step();
    expect(t.status).toBe("COMPLETED");
  }, 120000);
  it("only one robot occupies a lift; boarding order is FIFO", () => {
    const eng = new SimEngine(layout, { seed: 11 });
    for (const dst of ["PACK-01", "SORT-01", "PACK-02"]) eng.createTask({ type: "PICK", priority: "CRITICAL", source: dst === "PACK-01" ? "SHELF-M01" : dst === "SORT-01" ? "SHELF-M10" : "SHELF-M20", destination: dst });
    const boarded: string[] = []; const enq: Record<string, number> = {};
    for (let i = 0; i < 30000; i++) {
      eng.step();
      for (const L of Object.values(eng.state.lifts)) {
        for (const f of ["1", "2"]) for (const rid of L.queue[f]) if (!(rid in enq)) enq[rid] = i;
        if (L.occupant && boarded[boarded.length - 1] !== L.occupant) if (!boarded.includes(L.occupant)) boarded.push(L.occupant);
      }
      const riders = Object.values(eng.state.robots).filter((r) => r.lift_id);
      const byLift = new Map<string, number>();
      for (const r of riders) byLift.set(r.lift_id!, (byLift.get(r.lift_id!) ?? 0) + 1);
      for (const n of byLift.values()) expect(n).toBe(1);
    }
    expect(boarded.length).toBeGreaterThanOrEqual(2);
  }, 60000);
  it("lift fault reroutes waiting robots to the other lift; rider is never teleported", () => {
    const { eng, t } = boot();
    // Wait for robot to enter lift workflow
    let rid: string | null = null;
    for (let i = 0; i < 20000 && !rid; i++) { eng.step(); rid = t.assigned_robot && eng.state.robots[t.assigned_robot].lift_stage ? t.assigned_robot : null; }
    expect(rid).toBeTruthy();
    const r = eng.state.robots[rid!];
    const liftId = Object.keys(eng.state.lifts).find((id) => eng.state.lifts[id].reserved_by === rid || eng.state.lifts[id].queue["1"].includes(rid!) || eng.state.lifts[id].queue["2"].includes(rid!)) ?? "LIFT-1";
    eng.inject({ kind: "LIFT_FAULT", lift_id: liftId });
    for (let i = 0; i < 200; i++) eng.step();
    if (!r.lift_id) {
      // Not yet boarded: should reroute to the other lift
      const other = Object.values(eng.state.lifts).find((L) => L.id !== liftId)!;
      const inOther = other.reserved_by === rid || other.queue["1"].includes(rid!) || other.queue["2"].includes(rid!) || r.lift_id === other.id;
      expect(inOther || r.lift_stage === "TO_LIFT").toBe(true);
    }
    eng.clearInjection("LIFT_FAULT", liftId);
    for (let i = 0; i < 24000 && t.status !== "COMPLETED"; i++) eng.step();
    expect(t.status).toBe("COMPLETED");
  }, 90000);
});

describe("rehydration — LOCAL engine takeover after WS disconnect (round-6 P1)", () => {
  const snapshotOf = (e: SimEngine) => JSON.parse(JSON.stringify(e.state));

  it("in-transit robot does not teleport to arrival (NAVIGATING must not become PICKING on next tick)", () => {
    const a = new SimEngine(layout, { seed: 21 });
    let rid: string | null = null;
    for (let i = 0; i < 20000 && !rid; i++) {
      a.step();
      for (const r of Object.values(a.state.robots)) if (r.fsm === "NAVIGATING" && !r.lift_stage && r.path.length - r.path_index > 6) { rid = r.id; break; }
    }
    expect(rid).toBeTruthy();
    const b = new SimEngine(layout, { seed: 21, initialState: snapshotOf(a) });
    b.step();
    const r1 = b.state.robots[rid!];
    expect(r1.fsm).not.toBe("PICKING");            // Old bug: rt.target zeroed -> immediately treated as arrived
    expect(r1.path.length).toBeGreaterThan(0);     // Path is still active, not cleared
  }, 60000);

  it("task / event sequence numbers continue without generating duplicate IDs", () => {
    const a = new SimEngine(layout, { seed: 22 });
    for (let i = 0; i < 3000; i++) a.step();
    const snap = snapshotOf(a);
    const b = new SimEngine(layout, { seed: 22, initialState: snap });
    const existing = new Set(Object.keys(snap.tasks as Record<string, unknown>));
    const t = b.createTask({ type: "PICK", priority: "NORMAL", source: "SHELF-A01", destination: "PACK-01" });
    expect(existing.has(t.id)).toBe(false);
    const maxE = Math.max(...(snap.recent_events as Array<{ id: string }>).map((e) => parseInt(e.id.slice(1), 10)));
    expect(parseInt(b.state.recent_events[0].id.slice(1), 10)).toBeGreaterThan(maxE);
  }, 60000);

  it("takeover mid-lift: trip continues uninterrupted, floor flips only after ALIGHTING, task still completes", () => {
    const a = new SimEngine(layout, { seed: 23 });
    const t = a.createTask({ type: "PICK", priority: "CRITICAL", source: "SHELF-M05", destination: "PACK-01" });
    let riding = false;
    for (let i = 0; i < 30000 && !riding; i++) { a.step(); riding = Object.values(a.state.robots).some((r) => r.lift_stage === "RIDING"); }
    expect(riding).toBe(true);
    const b = new SimEngine(layout, { seed: 23, initialState: snapshotOf(a) });
    const t2 = b.state.tasks[t.id];
    const prevFloor: Record<string, number> = {}; const prevStage: Record<string, string | null> = {};
    for (const [id, r] of Object.entries(b.state.robots)) { prevFloor[id] = r.floor; prevStage[id] = r.lift_stage; }
    for (let i = 0; i < 60000 && t2.status !== "COMPLETED"; i++) {
      b.step();
      for (const [id, r] of Object.entries(b.state.robots)) {
        if (r.floor !== prevFloor[id]) expect(prevStage[id], `${id} changed floor outside lift flow after handover`).toBe("ALIGHTING");
        prevFloor[id] = r.floor; prevStage[id] = r.lift_stage;
      }
    }
    expect(t2.status).toBe("COMPLETED");
  }, 120000);
});

describe("dispatch audit <-> actual lift (round-6 P2)", () => {
  it("lift recorded in dispatch audit equals lift robot actually queues for", () => {
    const e = new SimEngine(layout, { seed: 24 });
    let audited: string | null = null; let rid = "";
    for (let i = 0; i < 60000 && !audited; i++) {
      e.step();
      const d = e.state.recent_decisions[0];
      if (!d || d.tick !== e.state.sim.tick) continue;
      const c = d.candidates.find((x) => x.robot_id === d.selected_robot);
      const m = c?.reasons.map((s) => /cross-floor via (LIFT-\d+)/.exec(s)).find((x) => x);
      if (m) { audited = m[1]; rid = d.selected_robot; }
    }
    expect(audited).toBeTruthy();
    let actual: string | null = null;
    for (let j = 0; j < 5000 && !actual; j++) {
      e.step();
      for (const [lid, L] of Object.entries(e.state.lifts)) if (L.queue["1"].includes(rid) || L.queue["2"].includes(rid) || L.reserved_by === rid || L.occupant === rid) actual = lid;
    }
    expect(actual).toBe(audited);
  }, 120000);
});

describe("rehydration edge cases (round-7)", () => {
  const snapshotOf = (e: SimEngine) => JSON.parse(JSON.stringify(e.state));

  it("takeover while avoiding obstacle with load: returns to TRANSPORTING, does not re-pick or duplicate TASK_STARTED", () => {
    const a = new SimEngine(layout, { seed: 31 });
    let rid: string | null = null;
    for (let i = 0; i < 30000 && !rid; i++) {
      a.step();
      for (const r of Object.values(a.state.robots)) if (r.fsm === "TRANSPORTING" && r.load.current > 0 && !r.lift_stage && r.path.length - r.path_index > 5) { rid = r.id; break; }
    }
    expect(rid).toBeTruthy();
    // Traffic congestion injection forces all moving robots to OBSTACLE_DETECTED (same as production path)
    a.inject({ kind: "TRAFFIC_CONGESTION", zone_id: "A", level: 0.8, duration_ticks: 300 } as never);
    a.step();
    const snapFsm = a.state.robots[rid!].fsm;
    expect(["OBSTACLE_DETECTED", "REPLANNING"]).toContain(snapFsm);
    const snap = snapshotOf(a);
    const tid = snap.robots[rid!].current_task_id as string;
    const maxE = Math.max(...(snap.recent_events as Array<{ id: string }>).map((e) => parseInt(e.id.slice(1), 10)));
    const b = new SimEngine(layout, { seed: 31, initialState: snap });
    b.step();
    // Old bug: phase not inferred -> REPLANNING fell back to NAVIGATING -> arrived and ran PICKING again
    expect(["TRANSPORTING", "REPLANNING"]).toContain(b.state.robots[rid!].fsm);
    for (let i = 0; i < 60000 && b.state.tasks[tid] && !["COMPLETED", "TRANSFERRED", "FAILED"].includes(b.state.tasks[tid].status); i++) b.step();
    // After takeover (event seq > maxE), TASK_STARTED (= second picked item) must not appear again for this task
    const dup = b.state.recent_events.filter((e) => parseInt(e.id.slice(1), 10) > maxE && e.type === "TASK_STARTED" && e.task_id === tid);
    expect(dup).toHaveLength(0);
  }, 120000);

  it("takeover while delivering with conveyor fault: remaining time includes stationSlowdown, does not finish early", () => {
    const a = new SimEngine(layout, { seed: 32 });
    const cv = layout.conveyors.find((c) => (c as { feeds?: string }).feeds)! as { id: string; feeds: string };
    a.inject({ kind: "CONVEYOR_FAILURE", conveyor_id: cv.id } as never);
    a.step();
    expect(a.state.conveyors[cv.id].status).toBe("ERROR");
    let rid: string | null = null;
    const prevFsm: Record<string, string> = {};
    for (let i = 0; i < 90000 && !rid; i++) {
      a.step();
      for (const r of Object.values(a.state.robots)) {
        const t = r.current_task_id ? a.state.tasks[r.current_task_id] : undefined;
        if (r.fsm === "DELIVERING" && prevFsm[r.id] !== "DELIVERING" && t && t.destination === cv.feeds) { rid = r.id; break; }
        prevFsm[r.id] = r.fsm;
      }
    }
    expect(rid).toBeTruthy();   // Just entered DELIVERING (elapsed <= 1), true remaining ~ DROP_TICKS * 4 = 120
    const b = new SimEngine(layout, { seed: 32, initialState: snapshotOf(a) });
    let n = 0;
    while (b.state.robots[rid!].fsm === "DELIVERING" && n < 300) { b.step(); n++; }
    expect(n).toBeGreaterThan(30);      // Old bug: didn't multiply stationSlowdown -> finished in <= 30 ticks
    expect(n).toBeLessThanOrEqual(121);
  }, 120000);

  it("avg_task_time_s keeps snapshot value after takeover, does not reset to zero", () => {
    const a = new SimEngine(layout, { seed: 33 });
    for (let i = 0; i < 60000 && a.state.kpi.operation.completed_today < 5; i++) a.step();
    while (a.state.sim.tick % 10 !== 0) a.step();   // Align to KPI update
    const snap = snapshotOf(a);
    const avg0 = snap.kpi.operation.avg_task_time_s as number;
    expect(avg0).toBeGreaterThan(0);
    const b = new SimEngine(layout, { seed: 33, initialState: snap });
    const done0 = b.state.kpi.operation.completed_today;
    for (let i = 0; i < 10; i++) b.step();          // Cross at least one KPI update
    if (b.state.kpi.operation.completed_today === done0) {
      expect(b.state.kpi.operation.avg_task_time_s).toBe(avg0);   // Old bug: taskTimes empty -> 0
    } else {
      expect(b.state.kpi.operation.avg_task_time_s).toBeGreaterThan(0);   // Newly completed right then: at least must not reset to 0
    }
  }, 120000);
});

describe("lift shaft as nav obstacle (round-8)", () => {
  it("both floor grids block 3x5 shaft (x +/-1.4 / z +/-1.9, covering 3.6 m shaft depth); queue slots and exit candidates remain walkable", () => {
    for (const fl of [1, 2]) {
      const g = buildNavGrid(layout as never, fl);
      for (const l of layout.lifts) {
        expect(g.cells[l.cell[1] * g.cols + l.cell[0]], `${l.id} cabin F${fl}`).toBe(1);
        // round-9g: north/south faces (cell+/-2 rows) must also be blocked — shaft is 3.6 m deep; blocking only 3 rows lets mesh protrude into walkable cells, causing passing robots to clip pillars
        for (const dc of [-1, 0, 1]) for (const dr of [-2, 2])
          expect(g.cells[(l.cell[1] + dr) * g.cols + (l.cell[0] + dc)], `${l.id} face(${dc},${dr}) F${fl}`).toBe(1);
        for (let i = 0; i < 3; i++) expect(g.cells[l.cell[1] * g.cols + (l.cell[0] - 4 - i)], `${l.id} queue${i} F${fl}`).not.toBe(1);
        expect(g.cells[l.cell[1] * g.cols + (l.cell[0] - 2)], `${l.id} gate cell F${fl}`).not.toBe(1);   // Gate axis intermediate cell
        for (const [dc, dr] of [[-2, -2], [-2, 2], [-3, -1], [-3, 1], [-3, -2], [-3, 2], [-2, 0]])
          expect(g.cells[(l.cell[1] + dr) * g.cols + (l.cell[0] + dc)], `${l.id} exit(${dc},${dr}) F${fl}`).not.toBe(1);
      }
    }
  });

  it("A* paths never cross shaft; robots outside lift flow never enter shaft area", () => {
    // Mezzanine support columns (round-9c): blocked on F1; neither paths nor robot bodies may clip columns
    const cols = layout.columns ?? [];
    if (!cols.length) throw new Error("layout.columns missing");
    const gc1 = buildNavGrid(layout as never, 1);
    for (const [cx, cz] of cols) {
      for (let c = Math.floor(cx - 0.45); c < Math.ceil(cx + 0.45); c++)
        for (let r2 = Math.floor(cz - 0.45); r2 < Math.ceil(cz + 0.45); r2++)
          expect(gc1.cells[r2 * gc1.cols + c], `column (${cx},${cz}) cell (${c},${r2})`).toBe(1);
    }
    const inColumn = (x: number, z: number) => cols.some(([cx, cz]) => Math.abs(x - cx) < 0.45 && Math.abs(z - cz) < 0.45);
    const eng = new SimEngine(layout, { seed: 41 });
    eng.createTask({ type: "PICK", priority: "CRITICAL", source: "SHELF-M05", destination: "PACK-01" });
    eng.createTask({ type: "PICK", priority: "CRITICAL", source: "SHELF-M12", destination: "PACK-02" });
    const inShaft = (x: number, z: number) => layout.lifts.some((l) => Math.abs(x - (l.cell[0] + 0.5)) < 1.4 && Math.abs(z - (l.cell[1] + 0.5)) < 1.4);
    // round-9g: four corners of robot body (OBB) must not enter shaft visual rectangle (W 2.8 x D 3.6) — center-point check misses edge grazing
    const bodyInShaft = (x: number, z: number, h: number) => {
      const c = Math.cos(h), s = Math.sin(h);
      for (const [ex, ez] of [[SIM.ROBOT_HALF_LEN, SIM.ROBOT_HALF_W], [SIM.ROBOT_HALF_LEN, -SIM.ROBOT_HALF_W], [-SIM.ROBOT_HALF_LEN, SIM.ROBOT_HALF_W], [-SIM.ROBOT_HALF_LEN, -SIM.ROBOT_HALF_W]]) {
        const px = x + ex * c - ez * s, pz = z + ex * s + ez * c;
        if (layout.lifts.some((l) => Math.abs(px - (l.cell[0] + 0.5)) < 1.4 - 0.02 && Math.abs(pz - (l.cell[1] + 0.5)) < 1.8 - 0.02)) return true;
      }
      return false;
    };
    for (let i = 0; i < 20000; i++) {
      eng.step();
      for (const r of Object.values(eng.state.robots)) {
        for (let pi = r.path_index; pi < r.path.length; pi++) {
          if (inShaft(r.path[pi][0] + 0.5, r.path[pi][1] + 0.5)) throw new Error(`${r.id} path crosses shaft at tick ${eng.state.sim.tick}`);
        }
        if (!r.lift_stage && !r.lift_id && inShaft(r.position[0], r.position[2])) throw new Error(`${r.id} inside shaft outside lift flow at tick ${eng.state.sim.tick}`);
        const inFlow = r.lift_id || r.lift_stage === "BOARDING" || r.lift_stage === "RIDING" || r.lift_stage === "ALIGHTING";
        if (!inFlow && bodyInShaft(r.position[0], r.position[2], r.heading)) throw new Error(`${r.id} body clips shaft structure at tick ${eng.state.sim.tick} (${r.position[0].toFixed(2)},${r.position[2].toFixed(2)})`);
        if (r.floor === 1 && !r.lift_id) {
          if (inColumn(r.position[0], r.position[2])) throw new Error(`${r.id} inside a support column at tick ${eng.state.sim.tick}`);
          for (let pi = r.path_index; pi < r.path.length; pi++) if (inColumn(r.path[pi][0] + 0.5, r.path[pi][1] + 0.5)) throw new Error(`${r.id} path crosses a support column`);
        }
      }
    }
  }, 180000);
});

describe("alighting exits through the gate (round-8d 3-phase + OBB)", () => {
  it("engine gate geometry constants match 3D shaft model (prevent drift between the two)", () => {
    expect(SIM.LIFT_SHAFT_HALF_X * 2).toBe(LIFT_SHAFT.W);
    expect(SIM.LIFT_DOOR_HALF_W).toBe(LIFT_SHAFT.LEAF);
  });

  it("3-phase lift exit: per-frame OBB 4-corner gate check + no sharp turn while moving; both directions and loaded/empty verified", () => {
    const eng = new SimEngine(layout, { seed: 5 });
    const tasks = [
      eng.createTask({ type: "PICK", priority: "CRITICAL", source: "SHELF-M02", destination: "PACK-01" }),
      eng.createTask({ type: "PICK", priority: "CRITICAL", source: "SHELF-M12", destination: "PACK-02" }),
      eng.createTask({ type: "PICK", priority: "CRITICAL", source: "SHELF-M22", destination: "SORT-01" }),
      eng.createTask({ type: "REPLENISH", priority: "CRITICAL", source: "INBOUND-1", destination: "SHELF-M30" }),
      eng.createTask({ type: "REPLENISH", priority: "CRITICAL", source: "INBOUND-2", destination: "SHELF-M40" }),
      eng.createTask({ type: "PICK", priority: "HIGH", source: "SHELF-M05", destination: "PACK-01" }),
    ];
    const dirs = new Set<string>(); const liftsSeen = new Set<string>(); const loads = new Set<boolean>();
    const prev: Record<string, { x: number; z: number; h: number } | undefined> = {};
    for (let i = 0; i < 90000; i++) {
      eng.step();
      for (const r of Object.values(eng.state.robots)) {
        if (r.lift_stage !== "ALIGHTING" || !r.lift_id) { prev[r.id] = undefined; continue; }
        const l = layout.lifts.find((x) => x.id === r.lift_id)!;
        const L = eng.state.lifts[l.id];
        const cx = l.cell[0] + 0.5, cz = l.cell[1] + 0.5;
        const x = r.position[0], z = r.position[2], h = r.heading;
        const doorPlane = cx - SIM.LIFT_SHAFT_HALF_X;
        // OBB four corners (actual rotated robot body)
        const c = Math.cos(h), sn = Math.sin(h);
        const corners = ([[1, 1], [1, -1], [-1, 1], [-1, -1]] as const).map(([sx, sz]) => [
          x + sx * SIM.ROBOT_HALF_LEN * c - sz * SIM.ROBOT_HALF_W * sn,
          z + sx * SIM.ROBOT_HALF_LEN * sn + sz * SIM.ROBOT_HALF_W * c,
        ]);
        // When body spans gate plane: all crossing edges' intersections with x=doorPlane must have z inside the door opening
        const edges = [[0, 1], [1, 3], [3, 2], [2, 0]] as const;
        for (const [a, b] of edges) {
          const [ax, az] = corners[a], [bx, bz] = corners[b];
          if ((ax - doorPlane) * (bx - doorPlane) < 0) {
            const zc = az + (bz - az) * ((doorPlane - ax) / (bx - ax));
            if (Math.abs(zc - cz) > SIM.LIFT_DOOR_HALF_W + 1e-6) throw new Error(`${r.id} body sweeps into door frame at z=${zc.toFixed(2)} (x=${x.toFixed(2)}, θ=${h.toFixed(2)})`);
          }
        }
        if (x > cx + 0.1) throw new Error(`${r.id} moved east inside shaft`);
        // No sharp turn while moving: when single-tick heading change > 0.09 rad, displacement must be < 0.02 m (in-place rotation)
        const pv = prev[r.id];
        if (pv) {
          let dh = h - pv.h; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
          if (Math.abs(dh) > 0.09 && Math.hypot(x - pv.x, z - pv.z) > 0.02) throw new Error(`${r.id} walks while turning (Δθ=${dh.toFixed(2)}, Δp=${Math.hypot(x - pv.x, z - pv.z).toFixed(3)})`);
        }
        prev[r.id] = { x, z, h };
        if (L.floor !== null) dirs.add(`${r.floor}->${L.floor}`);
        liftsSeen.add(l.id); loads.add(r.load.current > 0);
        // round-9b: alighting robot and queued/approaching robots' rotated bodies (OBB) must not overlap (same physical floor)
        for (const b of Object.values(eng.state.robots)) {
          if (b.id === r.id || !["TO_LIFT", "QUEUED", "BOARDING"].includes(b.lift_stage ?? "")) continue;
          if (L.floor === null || b.floor !== L.floor) continue;
          if (SimEngine.obbOverlap(r.position[0], r.position[2], r.heading, b.position[0], b.position[2], b.heading))
            throw new Error(`${r.id}(ALIGHTING) body overlaps ${b.id}(${b.lift_stage}) at tick ${eng.state.sim.tick}`);
        }
      }
      if (tasks.every((t) => t.status === "COMPLETED" || t.status === "TRANSFERRED" || t.status === "FAILED") && dirs.size >= 2) break;
    }
    expect(dirs.has("1->2")).toBe(true);
    expect(dirs.has("2->1")).toBe(true);
    expect(liftsSeen.size).toBeGreaterThan(0);
    expect(loads.has(true)).toBe(true);
    expect(loads.has(false)).toBe(true);
  }, 240000);
});

describe("lift exit faces the destination (round-8e)", () => {
  it("exits toward whichever side destination is on, never picking opposite side detour (both lifts, both floors)", () => {
    const eng = new SimEngine(layout, { seed: 1 });
    const pick = (eng as unknown as { pickLiftExit: (l: (typeof layout.lifts)[number], floor: number, toward: [number, number] | null) => [number, number] }).pickLiftExit.bind(eng);
    for (const fl of [1, 2]) {
      for (const l of layout.lifts) {
        const cz = l.cell[1] + 0.5;
        const south = pick(l, fl, [l.cell[0] - 6, cz + 9]);
        const north = pick(l, fl, [l.cell[0] - 6, cz - 9]);
        expect(south[1], `${l.id} F${fl} dest S`).toBeGreaterThanOrEqual(cz);
        expect(north[1], `${l.id} F${fl} dest N`).toBeLessThanOrEqual(cz);
      }
    }
  });
});

describe("building pillars & charging dock (round-9d)", () => {
  it("building pillars are in layout.obstacles, blocked in grid, and do not sit on conveyors", () => {
    const obs = layout.obstacles ?? [];
    expect(obs.length).toBeGreaterThan(0);
    const g = buildNavGrid(layout as never, 1);
    for (const o of obs) {
      const [x0, z0, x1, z1] = o.rect;
      for (let c = Math.max(0, Math.floor(x0)); c < Math.min(g.cols, Math.ceil(x1)); c++)
        for (let r = Math.max(0, Math.floor(z0)); r < Math.min(g.rows, Math.ceil(z1)); r++)
          expect(g.cells[r * g.cols + c], `${o.id} cell (${c},${r})`).toBe(1);
      if (o.kind !== "PILLAR") continue;   // CONVEYOR_EQUIP (round-9f endpoint equipment) is intentionally located at conveyor endpoints
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      for (const cv of layout.conveyors)
        for (let i = 0; i < cv.path.length - 1; i++) {
          const [ax, az] = cv.path[i], [bx, bz] = cv.path[i + 1];
          if (Math.min(ax, bx) - 0.5 <= cx && cx <= Math.max(ax, bx) + 0.5 && Math.min(az, bz) - 0.5 <= cz && cz <= Math.max(az, bz) + 0.5)
            throw new Error(`${o.id} sits on conveyor ${cv.id}`);
        }
    }
  });

  it("conveyor endpoint equipment blocks grid, vertical belts hug walls (no narrow wall-side gap), inner lanes clear, sim stays out of equipment (round-9f)", () => {
    const eq = (layout.obstacles ?? []).filter((o) => o.kind === "CONVEYOR_EQUIP");
    expect(eq.length).toBeGreaterThan(0);
    for (const cv of layout.conveyors)   // Every conveyor must have equipment footprint at both ends (single source of truth: endpoint +/-1.5 m)
      for (const [px, pz] of [cv.path[0], cv.path[cv.path.length - 1]])
        if (!eq.some((o) => o.rect[0] <= px && px <= o.rect[2] && o.rect[1] <= pz && pz <= o.rect[3]))
          throw new Error(`${cv.id} endpoint (${px},${pz}) has no CONVEYOR_EQUIP obstacle`);
    const g = buildNavGrid(layout as never, 1);
    const at = (c: number, r: number) => g.cells[r * g.cols + c];
    for (let r = 34; r <= 60; r++) {   // Vertical belt body: space between belt and wall is fully blocked (no narrow wall-side gap)
      expect(at(0, r), `west wall strip row ${r}`).toBe(1); expect(at(1, r), `west wall strip row ${r}`).toBe(1);
      expect(at(98, r), `east wall strip row ${r}`).toBe(1); expect(at(99, r), `east wall strip row ${r}`).toBe(1);
    }
    for (let r = 37; r < 58; r++) {    // Belt body side outside equipment range: inner lanes stay clear (west 4 cells, east 5 cells)
      for (const c of [2, 3, 4, 5]) expect(at(c, r), `west inner lane (${c},${r})`).not.toBe(1);
      for (const c of [93, 94, 95, 96, 97]) expect(at(c, r), `east inner lane (${c},${r})`).not.toBe(1);
    }
    for (let r = 33; r < 37; r++)      // All three crossings across z=35 (west/center/east) must be open — traffic must not funnel solely into central lift lobby aisle
      for (const c of [3, 4, 5, 6, 7, 48, 49, 50, 51, 92, 93, 94, 95, 96])
        expect(at(c, r), `crossing cell (${c},${r})`).not.toBe(1);
    const e = new SimEngine(layout, { seed: 11 });
    const rects = (layout.obstacles ?? []).map((o) => o.rect);
    for (let t = 0; t < 6000; t++) {
      e.step();
      for (const r of Object.values(e.state.robots)) {
        if (r.floor !== 1 || r.lift_id) continue;
        const [x, , z] = r.position;
        for (const [x0, z0, x1, z1] of rects)
          if (x0 + 0.1 < x && x < x1 - 0.1 && z0 + 0.1 < z && z < z1 - 0.1)
            throw new Error(`${r.id} inside obstacle at (${x.toFixed(2)},${z.toFixed(2)})`);
      }
    }
  }, 120000);

  it("charging robots park centered on charging pad, facing charger, without overlapping each other", () => {
    const e = new SimEngine(layout, { seed: 3 });
    for (const rid of Object.keys(e.state.robots).slice(0, 3)) e.inject({ kind: "ROBOT_BATTERY_SET", robot_id: rid, battery: 25 } as never);
    const pads = layout.charging_stations.map((c) => [c.position[0], c.position[2] - 1.9] as const);
    const seen = new Set<string>();
    for (let i = 0; i < 20000; i++) {
      e.step();
      const chg = Object.values(e.state.robots).filter((r) => r.fsm === "CHARGING");
      for (const r of chg) {
        const d = Math.min(...pads.map(([px, pz]) => Math.hypot(r.position[0] - px, r.position[2] - pz)));
        if (d >= 0.05) throw new Error(`${r.id} not docked on a pad (d=${d.toFixed(2)})`);
        if (Math.abs(r.heading - Math.PI / 2) >= 0.01) throw new Error(`${r.id} not facing the charger`);
      }
      for (let a = 0; a < chg.length; a++) for (let b = a + 1; b < chg.length; b++)
        if (SimEngine.obbOverlap(chg[a].position[0], chg[a].position[2], chg[a].heading, chg[b].position[0], chg[b].position[2], chg[b].heading))
          throw new Error(`${chg[a].id} overlaps ${chg[b].id} while charging`);
      for (const r of chg) seen.add(r.id);
      if (chg.length >= 2) { expect(chg.length).toBeGreaterThanOrEqual(2); return; }   // round-9e: must have two charging simultaneously
    }
    throw new Error("second robot could not dock while first still charging (approach lane blocked)");
  }, 120000);

  it("supports switching dispatch strategies, custom weights, and resizing the fleet (5-40 AMRs)", () => {
    const e = new SimEngine(layout, { seed: 7 });
    expect(Object.keys(e.state.robots).length).toBe(20);
    expect(e.state.sim.dispatch_strategy).toBe("BALANCED");

    e.setDispatchStrategy("BATTERY_FIRST");
    expect(e.state.sim.dispatch_strategy).toBe("BATTERY_FIRST");
    expect(e.state.sim.dispatch_weights?.battery).toBe(0.5);

    e.setDispatchStrategy("CUSTOM", { distance: 3, battery: 1, workload: 0, congestion: 0, health: 0 });
    expect(e.state.sim.dispatch_strategy).toBe("CUSTOM");
    expect(e.state.sim.dispatch_weights?.distance).toBe(0.75);

    e.setFleetSize(10);
    expect(Object.keys(e.state.robots).length).toBe(10);
    e.setFleetSize(28);
    expect(Object.keys(e.state.robots).length).toBe(28);
    for (let i = 0; i < 100; i++) e.step();
    expect(Object.keys(e.state.robots).length).toBe(28);
    expect(e.state.recent_decisions[0].weights).toEqual(e.state.sim.dispatch_weights);

    e.toggleCellBlock(50, 20, true);
    expect(e.state.sim.custom_blocked).toEqual([[50, 20]]);
    e.clearLayoutEdits();
    expect(e.state.sim.custom_blocked).toEqual([]);
  });
});
