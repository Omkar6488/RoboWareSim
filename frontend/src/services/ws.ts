/**
 * WebSocket client（Phase 3）
 *
 *  Backend → FULL / PATCH / HEATMAP / ERROR   →  store.twin / store.heat
 *  UI      → SIM_CONTROL / INJECT / CREATE_TASK / ACK_ALERT / RESYNC
 *
 * PATCH merge rules (matching backend/app/main.py make_patch):
 *  - sim / kpi / subsystems / recent_decisions: replace whole section
 *  - robots: per-robot {...prev, ...patch} (path only appears when changed)
 *  - tasks / zones / conveyors / cameras / sensors / people / alerts: merge by id; null value means delete
 *  - events: prepend to recent_events (ring 500)
 * If patch.base_tick mismatches local tick -> send RESYNC to request FULL.
 */
import type { ServerMessage, ClientMessage, TwinState, HeatmapLayer, RobotState } from "../schema/twin_state";
import { THRESHOLDS } from "../schema/twin_state";
import { useStore } from "../state/store";

export type ConnState = "connecting" | "online" | "offline";

const WS_URL = (import.meta as unknown as { env: Record<string, string | undefined> }).env?.VITE_WS_URL ?? `ws://${location.hostname}:8000/ws`;
/** REST base (derived from WS_URL): ws://host:8000/ws -> http://host:8000 */
export const API_URL = WS_URL.replace(/^ws/, "http").replace(/\/ws$/, "");
const COLLECTIONS = ["tasks", "lifts", "zones", "conveyors", "cameras", "sensors", "people", "alerts"] as const;

let socket: WebSocket | null = null;
let reconnectTimer = 0;
let stopped = false;
let localTick = -1;
let onStateChange: ((s: ConnState) => void) | null = null;
type CopilotReply = { request_id: string; text: string; citations: Array<{ robot_id?: string; task_id?: string; event_id?: string }>; model?: string };
const copilotListeners = new Set<(r: CopilotReply) => void>();
/** Subscribe to COPILOT_REPLY; returns unsubscribe function */
export function onCopilotReply(fn: (r: CopilotReply) => void): () => void { copilotListeners.add(fn); return () => copilotListeners.delete(fn); }
const whatifListeners = new Set<(r: unknown) => void>();
export function onWhatIfResult(fn: (r: unknown) => void): () => void { whatifListeners.add(fn); return () => whatifListeners.delete(fn); }
const whatifErrorListeners = new Set<(message: string, request_id: string | null) => void>();
/** Notify when backend returns ERROR (RATE_LIMITED / BUSY / BAD_MESSAGE...) for WHATIF_RUN so drawer exits Simulating state */
export function onWhatIfError(fn: (message: string, request_id: string | null) => void): () => void { whatifErrorListeners.add(fn); return () => whatifErrorListeners.delete(fn); }
const whatifProgressListeners = new Set<(done: number, total: number, request_id: string | null) => void>();
/** round-10: multi-seed What-if receives WHATIF_PROGRESS after each pair completes */
export function onWhatIfProgress(fn: (done: number, total: number, request_id: string | null) => void): () => void { whatifProgressListeners.add(fn); return () => whatifProgressListeners.delete(fn); }
/** Pending What-if request_id (null = none); ERROR / WHATIF_RESULT must carry the same id to be treated as its response */
let whatifPending: string | null = null;
export function markWhatIfPending(id: string | null) { whatifPending = id; }

export function wsSend(msg: ClientMessage): boolean {
  if (socket && socket.readyState === WebSocket.OPEN) { socket.send(JSON.stringify(msg)); return true; }
  return false;
}

// Tab returned from background: accumulated PATCHes may have been throttled by browser, so request a FULL snapshot (named listener so it can be removed on disconnect)
const onVisible = () => { if (document.visibilityState === "visible") { localTick = -1; wsSend({ type: "RESYNC" }); } };

export function wsConnect(onChange: (s: ConnState) => void) {
  wsDisconnect();                       // Close previous connection first on duplicate calls (e.g., StrictMode double-mount)
  stopped = false; onStateChange = onChange;
  open();
  document.addEventListener("visibilitychange", onVisible);
}
export function wsDisconnect() {
  stopped = true; clearTimeout(reconnectTimer);
  document.removeEventListener("visibilitychange", onVisible);
  if (socket) { const s = socket; socket = null; s.onclose = null; s.onmessage = null; s.close(); }
  onStateChange = null; localTick = -1;
}

function open() {
  if (stopped) return;
  onStateChange?.("connecting");
  let ws: WebSocket;
  try {
    // Opening ws:// on an https page synchronously throws SecurityError (when VITE_WS_URL is unset); catch it or the whole app crashes
    ws = new WebSocket(WS_URL);
  } catch (e) {
    console.warn("[ws] cannot open", WS_URL, e, "— falling back to local engine");
    onStateChange?.("offline");
    return;
  }
  socket = ws;
  const timeout = window.setTimeout(() => { if (ws.readyState !== WebSocket.OPEN) ws.close(); }, 2500);
  ws.onopen = () => { clearTimeout(timeout); onStateChange?.("online"); };
  ws.onmessage = (ev) => handle(JSON.parse(ev.data) as ServerMessage);
  ws.onerror = () => { /* handled by onclose */ };
  ws.onclose = () => {
    clearTimeout(timeout);
    if (socket === ws) socket = null;
    if (whatifPending) { const id = whatifPending; whatifPending = null; whatifErrorListeners.forEach((fn) => fn("connection lost — please run again", id)); }
    onStateChange?.("offline");
    if (!stopped) reconnectTimer = window.setTimeout(open, 3000);
  };
}

function handle(msg: ServerMessage) {
  const st = useStore.getState();
  switch (msg.type) {
    case "FULL": {
      localTick = msg.state.sim.tick;
      st.setTwin(msg.state); syncControls(msg.state);
      break;
    }
    case "PATCH": {
      if (localTick >= 0 && msg.base_tick !== localTick && msg.base_tick !== msg.tick) {
        // Missed ticks (e.g., tab slept), request full resync
        localTick = -1; wsSend({ type: "RESYNC" }); return;
      }
      localTick = msg.tick;
      const next = applyPatch(st.twin, msg);
      st.setTwin(next); if (msg.patch.sim) syncControls(next);
      break;
    }
    case "HEATMAP": st.setHeat(msg.layer); break;
    case "COPILOT_REPLY": copilotListeners.forEach((fn) => fn(msg as unknown as CopilotReply)); break;
    case "WHATIF_RESULT": if (!msg.request_id || msg.request_id === whatifPending) whatifPending = null; whatifListeners.forEach((fn) => fn(msg.result)); break;
    case "WHATIF_PROGRESS": whatifProgressListeners.forEach((fn) => fn(msg.done, msg.total, msg.request_id ?? null)); break;
    case "ERROR": {
      console.warn("[ws] server error", msg.code, msg.message);
      if (msg.code === "RATE_LIMITED" || msg.code === "TOO_LARGE" || msg.code === "BAD_TASK" || msg.code === "BAD_MESSAGE" || msg.code === "BUSY") {
        st.setNotice(`${msg.code === "RATE_LIMITED" ? "Rate limit" : msg.code === "TOO_LARGE" ? "Request too large" : msg.code === "BAD_TASK" ? "Task rejected" : msg.code === "BUSY" ? "Busy" : "Rejected"}: ${msg.message}`);
        // Also clear pending Copilot bubble
        const rid = (msg as unknown as { request_id?: string }).request_id;
        if (rid) copilotListeners.forEach((fn) => fn({ request_id: rid, text: `⏳ ${msg.message}`, citations: [] }));
        // Only treat as What-if error if request_id matches the pending one (other errors like BAD_TASK won't wrongly close Simulating)
        if (whatifPending && rid === whatifPending) { const id = whatifPending; whatifPending = null; whatifErrorListeners.forEach((fn) => fn(msg.message, id)); }
      }
      break;
    }
    default: break;
  }
}

/** Backend is authoritative: play/pause/speed follow the sim field (e.g., another tab clicked pause) */
function syncControls(t: TwinState) {
  const st = useStore.getState();
  if (st.speed !== t.sim.speed) st.setSpeed(t.sim.speed);
  const paused = t.sim.mode === "PAUSED";
  if (st.paused !== paused) st.setPaused(paused);
}

type Patch = Extract<ServerMessage, { type: "PATCH" }>;

function applyPatch(prev: TwinState, msg: Patch): TwinState {
  const p = msg.patch as Record<string, unknown>;
  const next: TwinState = { ...prev };
  if (p.sim) next.sim = { ...prev.sim, ...(p.sim as TwinState["sim"]) };
  if (p.kpi) next.kpi = p.kpi as TwinState["kpi"];
  if (p.subsystems) next.subsystems = p.subsystems as TwinState["subsystems"];
  if (p.recent_decisions) next.recent_decisions = p.recent_decisions as TwinState["recent_decisions"];
  if (p.robots) {
    const robots = { ...prev.robots };
    for (const [id, d] of Object.entries(p.robots as Record<string, Partial<RobotState> | null>)) {
      if (d === null) delete robots[id];
      else robots[id] = { ...robots[id], ...d } as RobotState;
    }
    next.robots = robots;
  }
  for (const key of COLLECTIONS) {
    const d = p[key] as Record<string, unknown> | undefined;
    if (!d) continue;
    const col = { ...(prev[key] as Record<string, unknown>) };
    for (const [id, v] of Object.entries(d)) { if (v === null) delete col[id]; else col[id] = v; }
    (next as unknown as Record<string, unknown>)[key] = col;
  }
  if (msg.events.length) next.recent_events = [...msg.events.slice().reverse(), ...prev.recent_events].slice(0, THRESHOLDS.EVENT_RING_SIZE);
  return next;
}

export type { HeatmapLayer };
