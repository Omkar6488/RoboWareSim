/**
 * Data source switching (Phase 3)
 *  - First try connecting to the backend via WebSocket; once connected, store.twin is driven entirely by FULL/PATCH and the local engine stops.
 *  - If unable to connect (or disconnected) -> automatically fall back to the local TypeScript engine (Phase 2 rAF loop), UI shows LOCAL.
 *  Control commands (play/pause/speed/reset/inject/createTask) are sent to the current data source via simControl().
 */
import { useEffect } from "react";
import { SimEngine, SIM } from "./engine";
import { layout, useStore } from "../state/store";
import { wsConnect, wsDisconnect, wsSend } from "../services/ws";
import type { DispatchStrategy, DispatchWeights, ScenarioInjection, TaskPriority, TaskType } from "../schema/twin_state";

let engine: SimEngine | null = null;
export function getEngine(): SimEngine {
  if (!engine) engine = new SimEngine(layout, { seed: useStore.getState().seed });
  return engine;
}
export function resetEngine(seed?: number) {
  const prevSim = engine?.state.sim;
  engine = new SimEngine(layout, {
    seed: seed ?? useStore.getState().seed,
    fleetSize: prevSim?.fleet_size ?? 20,
    dispatchStrategy: prevSim?.dispatch_strategy ?? "BALANCED",
    dispatchWeights: prevSim?.dispatch_weights,
  });
  useStore.getState().setTwin(engine.snapshot());
  return engine;
}

/** Unified control entry point: use WebSocket when online, otherwise control the local engine */
export const simControl = {
  play(speed?: 1 | 2 | 5 | 10) {
    const st = useStore.getState();
    st.setPaused(false); if (speed) st.setSpeed(speed); else if (st.speed === 0) st.setSpeed(1);
    if (st.source === "online") wsSend({ type: "SIM_CONTROL", action: "PLAY", speed: speed ?? (st.speed === 0 ? 1 : st.speed) });
  },
  pause() {
    useStore.getState().setPaused(true);
    if (useStore.getState().source === "online") wsSend({ type: "SIM_CONTROL", action: "PAUSE" });
  },
  reset() {
    const st = useStore.getState();
    if (st.source === "online") wsSend({ type: "SIM_CONTROL", action: "RESET" }); else resetEngine();
  },
  inject(injection: ScenarioInjection) {
    const st = useStore.getState();
    if (st.source === "online") wsSend({ type: "INJECT", injection }); else getEngine().inject(injection);
  },
  createTask(task: { type: TaskType; priority: TaskPriority; source: string; destination: string; load_units?: number }) {
    const st = useStore.getState();
    if (st.source === "online") { wsSend({ type: "CREATE_TASK", task: { load_units: 1, ...task } }); return; }
    try { getEngine().createTask(task); } catch (e) { st.setNotice(`Task rejected: ${(e as Error).message}`); }
  },
  clearInjection(kind: ScenarioInjection["kind"], target_id: string) {
    const st = useStore.getState();
    if (st.source === "online") wsSend({ type: "CLEAR_INJECTION", kind, target_id }); else getEngine().clearInjection(kind, target_id);
  },
  ackAlert(alert_id: string) {
    const st = useStore.getState();
    if (st.source === "online") wsSend({ type: "ACK_ALERT", alert_id }); else getEngine().ackAlert(alert_id);
  },
  setDispatch(strategy: DispatchStrategy, weights?: DispatchWeights) {
    const st = useStore.getState();
    if (st.source === "online") wsSend({ type: "SET_DISPATCH", strategy, weights });
    else { const eng = getEngine(); eng.setDispatchStrategy(strategy, weights); st.setTwin(eng.snapshot()); }
  },
  setFleetSize(fleet_size: number) {
    const st = useStore.getState();
    if (st.source === "online") wsSend({ type: "SET_FLEET_SIZE", fleet_size });
    else { const eng = getEngine(); eng.setFleetSize(fleet_size); st.setTwin(eng.snapshot()); }
  },
  toggleCellBlock(col: number, row: number, blocked?: boolean) {
    const st = useStore.getState();
    if (st.source === "online") wsSend({ type: "TOGGLE_CELL_BLOCK", col, row, blocked });
    else { const eng = getEngine(); eng.toggleCellBlock(col, row, blocked); st.setTwin(eng.snapshot()); }
  },
  clearLayoutEdits() {
    const st = useStore.getState();
    if (st.source === "online") wsSend({ type: "CLEAR_LAYOUT_EDITS" });
    else { const eng = getEngine(); eng.clearLayoutEdits(); st.setTwin(eng.snapshot()); }
  },
};

export function useSimulationRunner() {
  useEffect(() => {
    const st = useStore.getState();
    let raf = 0, last = performance.now(), acc = 0;
    const MAX_TICKS_PER_FRAME = 40;

    // Local engine loop; only advances when source !== "online"
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.25, (now - last) / 1000); last = now;
      const s = useStore.getState();
      if (s.source === "online") { acc = 0; return; }
      if (s.paused || s.speed === 0) return;
      const eng = getEngine();
      acc += dt * s.speed;
      let n = 0;
      while (acc >= SIM.TICK_S && n < MAX_TICKS_PER_FRAME) { eng.step(); acc -= SIM.TICK_S; n++; }
      if (n > 0) { eng.state.sim.speed = s.speed; eng.state.sim.mode = "LIVE"; s.setTwin(eng.snapshot()); }
    };

    // Show the local engine's initial state first to avoid a blank screen while connecting
    st.setTwin(getEngine().snapshot());
    raf = requestAnimationFrame(loop);

    wsConnect((conn) => {
      const s = useStore.getState();
      if (conn === "online") {
        s.setSource("online"); s.setHeat(null);
      } else if (conn === "offline") {
        // Disconnected: local engine takes over from current screen state (keeps continuity) to avoid jumping back to tick 0
        if (s.source === "online") { engine = new SimEngine(layout, { seed: s.seed, initialState: s.twin }); s.setHeat(null); }
        s.setSource("local");
      } else {
        if (s.source !== "online") s.setSource("connecting");
      }
    });
    // Clean up both WebSocket and listener on StrictMode (mount -> cleanup -> mount) or normal unmount to avoid duplicate connections
    return () => { cancelAnimationFrame(raf); wsDisconnect(); };
  }, []);
}
