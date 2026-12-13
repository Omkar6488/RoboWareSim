import { create } from "zustand";
import layoutJson from "../layout/warehouse_layout.json";
import type { WarehouseLayout, LayoutLocation } from "../layout/types";
import type { TwinState, RobotId, HeatmapLayer } from "../schema/twin_state";

export type ViewTab = "3D" | "MAP" | "TRAFFIC" | "HEATMAP";
export type Quality = "low" | "medium" | "high";
export type SceneTool = "select" | "pan" | "paths" | "labels" | "measure";

export const layout = layoutJson as unknown as WarehouseLayout;

interface Store {
  twin: TwinState;
  /** layout.locations indexed by id */
  locations: Record<string, LayoutLocation>;
  selectedRobot: RobotId | null;
  viewTab: ViewTab;
  quality: Quality;
  showPaths: boolean;
  showLabels: boolean;
  tool: SceneTool;
  focusTarget: [number, number, number] | null;
  activeCamera: string;
  select: (id: RobotId | null) => void;
  setViewTab: (t: ViewTab) => void;
  setQuality: (q: Quality) => void;
  setTool: (t: SceneTool) => void;
  togglePaths: () => void;
  toggleLabels: () => void;
  focus: (p: [number, number, number] | null) => void;
  setActiveCamera: (id: string) => void;
  /** Simulation control (Phase 2 local; Phase 3 sends SIM_CONTROL) */
  speed: 0 | 1 | 2 | 5 | 10;
  paused: boolean;
  seed: number;
  setSpeed: (v: 0 | 1 | 2 | 5 | 10) => void;
  setPaused: (p: boolean) => void;
  /** Called every tick by runner (local) or WebSocket (online) */
  setTwin: (t: TwinState) => void;
  /** Data source: online = backend WebSocket; local = frontend engine fallback */
  source: "connecting" | "online" | "local";
  setSource: (s: "connecting" | "online" | "local") => void;
  /** Heatmap layer sent by backend (when online); read from local engine when local */
  /** Remote heatmap layers, key = `${kind}:${floor}` (per floor) */
  heat: Record<string, HeatmapLayer> | null;
  setHeat: (l: HeatmapLayer | null) => void;
  /** Phase 4 UI: Modal / Drawer */
  modal: null | "audit" | "tasks" | "robot" | "fleet";
  setModal: (m: null | "audit" | "tasks" | "robot" | "fleet") => void;
  /** Transient toast (e.g., backend returned RATE_LIMITED); null = hidden */
  notice: { text: string; kind: "warn" | "info"; until: number } | null;
  setNotice: (text: string | null, kind?: "warn" | "info") => void;
  /** Floor displayed in 3D / Map: "all" = stack and show all floors */
  /** "exploded" = visually raise 2nd floor by 5 m (render transform only, simulation coordinates unchanged) */
  activeFloor: "all" | "exploded" | number;
  setActiveFloor: (f: "all" | "exploded" | number) => void;
  /** Selected lift (right panel shows Lift panel; mutually exclusive with selectedRobot) */
  selectedLift: string | null;
  selectLift: (id: string | null) => void;
  drawer: null | "scenarios" | "ops" | "whatif" | "layout";
  setDrawer: (d: null | "scenarios" | "ops" | "whatif" | "layout") => void;
  /** Latest What-if result (returned by backend, includes extra window comparison data outside schema) */
  whatif: unknown | null;
  setWhatIf: (r: unknown | null) => void;
  kpiHistory: Array<{ tick: number; throughput: number; congestionPct: number; waitS: number; batteryPct: number }>;
  replayBuffer: TwinState[];
  replayIndex: number | null;
  liveTwin: TwinState | null;
  setReplayIndex: (idx: number | null) => void;
}

/** Empty initial TwinState (replaced by engine snapshot immediately after runner mounts) */
const EMPTY: TwinState = {
  schema_version: "1.0", layout_id: layout.id,
  sim: { tick: 0, tick_ms: 100, speed: 1, mode: "PAUSED", seed: 42, baseline_snapshot_id: null },
  robots: {}, tasks: {}, lifts: {}, zones: {}, conveyors: {}, cameras: {}, sensors: {}, people: {}, alerts: {}, recent_events: [], recent_decisions: [],
  kpi: { tick: 0, fleet: { total: 0, active: 0, charging: 0, idle: 0, warning: 0, error: 0, offline: 0 }, operation: { throughput_per_min: 0, completed_today: 0, completed_target: 150, pending: 0, ongoing: 0, avg_task_time_s: 0, on_time_rate: 1, avg_utilization: 0 }, efficiency: { avg_travel_distance_m: 0, avg_wait_time_s: 0, congestion_index: 0, energy_kwh: 0 }, throughput_series: [], lifts: { trips: 0, utilization: 0, avg_wait_s: 0, faults: 0 } },
  subsystems: { WAREHOUSE: "NORMAL", CONVEYORS: "NORMAL", CHARGING: "NORMAL", CCTV: "NORMAL", NETWORK: "NORMAL" },
};

export const useStore = create<Store>((set) => ({
  twin: EMPTY,
  speed: 1, paused: false, seed: 42,
  source: "connecting",
  setSource: (source) => set({ source }),
  modal: null,
  setModal: (modal) => set({ modal }),
  notice: null,
  setNotice: (text, kind = "warn") => set({ notice: text ? { text, kind, until: Date.now() + 4000 } : null }),
  activeFloor: "all",
  setActiveFloor: (activeFloor) => set({ activeFloor }),
  selectedLift: null,
  selectLift: (selectedLift) => set(selectedLift ? { selectedLift, selectedRobot: null } : { selectedLift }),
  whatif: null,
  setWhatIf: (whatif) => set({ whatif }),
  drawer: null,
  setDrawer: (drawer) => set((st) => ({ drawer: st.drawer === drawer ? null : drawer })),
  heat: null,
  setHeat: (l) => set((st) => (l === null ? { heat: null } : { heat: { ...(st.heat ?? {}), [`${l.kind}:${l.floor ?? 1}`]: l } })),
  setSpeed: (speed) => set({ speed, paused: speed === 0 }),
  setPaused: (paused) => set({ paused }),
  locations: Object.fromEntries(layout.locations.map((l) => [l.id, l])),
  selectedRobot: null,
  viewTab: "3D",
  quality: "medium",
  showPaths: true,
  showLabels: true,
  tool: "select",
  focusTarget: null,
  activeCamera: "CAM-B01",
  select: (id) => set(id ? { selectedRobot: id, selectedLift: null } : { selectedRobot: id }),
  setViewTab: (viewTab) => set({ viewTab }),
  setQuality: (quality) => set({ quality }),
  setTool: (tool) => set({ tool }),
  togglePaths: () => set((s) => ({ showPaths: !s.showPaths })),
  toggleLabels: () => set((s) => ({ showLabels: !s.showLabels })),
  focus: (focusTarget) => set({ focusTarget }),
  setActiveCamera: (activeCamera) => set({ activeCamera }),
  kpiHistory: [],
  replayBuffer: [],
  replayIndex: null,
  liveTwin: null,
  setReplayIndex: (idx) => set((st) => {
    if (idx === null) {
      return { replayIndex: null, twin: st.liveTwin ?? st.twin, liveTwin: null };
    }
    const clamped = Math.max(0, Math.min(st.replayBuffer.length - 1, idx));
    if (!st.replayBuffer.length) return { replayIndex: null };
    return {
      replayIndex: clamped,
      liveTwin: st.liveTwin ?? st.twin,
      twin: st.replayBuffer[clamped],
    };
  }),
  setTwin: (twin) => set((st) => {
    const t = twin.sim.tick;
    const prev = st.kpiHistory;
    const last = prev.length ? prev[prev.length - 1].tick : -1;
    let nextHist = prev;
    if (t === 0 || t < last || prev.length === 0 || t - last >= 20) {
      const robots = Object.values(twin.robots);
      const batteryPct = robots.length ? Math.round((robots.reduce((a, r) => a + r.battery, 0) / robots.length) * 10) / 10 : 0;
      const sample = {
        tick: t,
        throughput: twin.kpi.operation.throughput_per_min,
        congestionPct: Math.round(twin.kpi.efficiency.congestion_index * 1000) / 10,
        waitS: twin.kpi.efficiency.avg_wait_time_s,
        batteryPct,
      };
      nextHist = (t === 0 || t < last) ? [sample] : [...prev.slice(-59), sample];
    }

    const rPrev = st.replayBuffer;
    const rLast = rPrev.length ? rPrev[rPrev.length - 1].sim.tick : -1;
    let nextReplay = rPrev;
    if (t === 0 || t < rLast || rPrev.length === 0 || t - rLast >= 10) {
      nextReplay = (t === 0 || t < rLast) ? [twin] : [...rPrev.slice(-59), twin];
    }

    if (st.replayIndex !== null) {
      return { liveTwin: twin, kpiHistory: nextHist, replayBuffer: nextReplay };
    }
    return { twin, kpiHistory: nextHist, replayBuffer: nextReplay };
  }),
}));

/** Status -> color, shared across the whole app */
export const STATUS_COLOR: Record<string, string> = {
  ACTIVE: "#22c55e", CHARGING: "#3b82f6", IDLE: "#eab308", WARNING: "#f97316", ERROR: "#ef4444", OFFLINE: "#6b7280",
};
export const SEVERITY_COLOR: Record<string, string> = {
  INFO: "#3b82f6", LOW: "#3b82f6", MEDIUM: "#3b82f6", HIGH: "#eab308", CRITICAL: "#ef4444",
};
export const ZONE_COLOR = Object.fromEntries(layout.zones.map((z) => [z.id, z.color]));

/** Simulation clock: tick 0 = 08:00:00 */
export const SIM_START_S = 8 * 3600;
export function tickToClock(tick: number, tickMs = 100, withSeconds = false): string {
  const s = Math.max(0, Math.floor(SIM_START_S + (tick * tickMs) / 1000));
  const hh = Math.floor(s / 3600) % 24, mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return withSeconds ? `${p(hh)}:${p(mm)}:${p(ss)}` : `${p(hh)}:${p(mm)}`;
}
