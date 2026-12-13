/**
 * AI Operations drawer (Phase 4: explainable decisions + KPIs; Phase 5 adds Copilot chat above)
 * Spec 25: don't just say "picked R04" — list ✓ reasons and why other candidates were rejected.
 */
import { useEffect, useState } from "react";
import { useFocusTrap } from "../ui/useFocusTrap";
import { useStore, tickToClock } from "../../state/store";
import { DISPATCH_PRESETS } from "../../simulation/engine";
import { simControl } from "../../simulation/runner";
import type { DispatchStrategy, DispatchWeights } from "../../schema/twin_state";
import { Copilot } from "./Copilot";

const STRATEGY_LABELS: { id: DispatchStrategy; label: string }[] = [
  { id: "BALANCED", label: "Balanced" },
  { id: "NEAREST", label: "Nearest" },
  { id: "BATTERY_FIRST", label: "Battery 1st" },
  { id: "LOW_CONGESTION", label: "Low Cong." },
  { id: "CUSTOM", label: "Custom" },
];
const WEIGHT_LABELS: { key: keyof DispatchWeights; label: string }[] = [
  { key: "distance", label: "Distance" },
  { key: "battery", label: "Battery" },
  { key: "workload", label: "Workload" },
  { key: "congestion", label: "Congestion" },
  { key: "health", label: "Health" },
];

export function OpsDrawer() {
  const open = useStore((s) => s.drawer === "ops");
  const setDrawer = useStore((s) => s.setDrawer);
  const decisions = useStore((s) => s.twin.recent_decisions);
  const kpi = useStore((s) => s.twin.kpi);
  const kpiHistory = useStore((s) => s.kpiHistory);
  const sim = useStore((s) => s.twin.sim);
  const robotCount = useStore((s) => Object.keys(s.twin.robots).length);
  const select = useStore((s) => s.select);
  const strategy: DispatchStrategy = sim.dispatch_strategy ?? "BALANCED";
  const weights: DispatchWeights = sim.dispatch_weights ?? DISPATCH_PRESETS.BALANCED;
  const fleetSize = sim.fleet_size ?? robotCount;
  const [draftFleet, setDraftFleet] = useState(fleetSize);
  const [draftWeights, setDraftWeights] = useState<DispatchWeights>(weights);
  useEffect(() => { setDraftFleet(fleetSize); }, [fleetSize]);
  useEffect(() => { setDraftWeights(weights); }, [weights.distance, weights.battery, weights.workload, weights.congestion, weights.health]);
  const trap = useFocusTrap<HTMLElement>(open);
  useEffect(() => { if (!open) return; const h = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(null); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [open, setDrawer]);
  if (!open) return null;
  const e = kpi.efficiency, o = kpi.operation;
  return (
    <aside className="drawer wide" role="dialog" aria-label="AI Operations" ref={trap} tabIndex={-1}>
      <header className="drawer-h"><span>AI Operations</span><button className="icon-btn" aria-label="Close" onClick={() => setDrawer(null)}>✕</button></header>
      <div className="drawer-b">
        <h4 className="drawer-sub" style={{ marginTop: 0 }}>KPI</h4>
        <div className="kpi-grid">
          <Tile k="Throughput" v={`${o.throughput_per_min}`} u="tasks/min" />
          <Tile k="Utilization" v={`${Math.round(o.avg_utilization * 100)}%`} />
          <Tile k="On-time" v={`${Math.round(o.on_time_rate * 100)}%`} />
          <Tile k="Avg task" v={`${Math.round(o.avg_task_time_s)}`} u="s" />
          <Tile k="Avg travel" v={`${e.avg_travel_distance_m}`} u="m/task" />
          <Tile k="Avg wait" v={`${e.avg_wait_time_s}`} u="s/robot" />
          <Tile k="Congestion" v={`${Math.round(e.congestion_index * 100)}%`} />
          <Tile k="Energy" v={`${e.energy_kwh.toFixed(2)}`} u="kWh" />
          <Tile k="Lift trips" v={`${kpi.lifts?.trips ?? 0}`} />
          <Tile k="Lift wait" v={`${kpi.lifts?.avg_wait_s ?? 0}`} u="s avg" />
          <Tile k="Lift util" v={`${Math.round((kpi.lifts?.utilization ?? 0) * 100)}%`} />
        </div>
        <h4 className="drawer-sub">Live Analytics Trends</h4>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
          <SparkCard
            title="Throughput"
            unit="tasks/min"
            color="#38bdf8"
            values={kpiHistory.map((h) => h.throughput)}
            latest={`${o.throughput_per_min}`}
          />
          <SparkCard
            title="Congestion"
            unit="%"
            color="#f59e0b"
            values={kpiHistory.map((h) => h.congestionPct)}
            latest={`${Math.round(e.congestion_index * 100)}%`}
            fixedMax={100}
          />
          <SparkCard
            title="Fleet Battery"
            unit="%"
            color="#22c55e"
            values={kpiHistory.map((h) => h.batteryPct)}
            latest={`${kpiHistory.length ? Math.round(kpiHistory[kpiHistory.length - 1].batteryPct) : 100}%`}
            fixedMax={100}
          />
        </div>
        <h4 className="drawer-sub">Fleet &amp; Dispatch Controls</h4>
        <div className="decision" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>Fleet Size: <b>{draftFleet} AMRs</b></span>
            <div style={{ display: "flex", gap: 4 }}>
              {[10, 20, 30, 40].map((n) => (
                <button key={n} className={"btn-sm" + (fleetSize === n ? " on" : "")} style={{ padding: "2px 7px", fontSize: 11, borderRadius: 4, border: "1px solid #334155", background: fleetSize === n ? "#2563eb" : "transparent", color: "#e2e8f0", cursor: "pointer" }} onClick={() => { setDraftFleet(n); simControl.setFleetSize(n); }}>{n}</button>
              ))}
            </div>
          </div>
          <input
            type="range" min={5} max={40} step={1} value={draftFleet}
            onChange={(ev) => setDraftFleet(Number(ev.target.value))}
            onMouseUp={() => simControl.setFleetSize(draftFleet)}
            onTouchEnd={() => simControl.setFleetSize(draftFleet)}
            aria-label="Fleet size"
            style={{ width: "100%", accentColor: "#3b82f6" }}
          />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>Dispatch Strategy</span>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {STRATEGY_LABELS.map((s) => (
                <button
                  key={s.id}
                  onClick={() => simControl.setDispatch(s.id, s.id === "CUSTOM" ? draftWeights : undefined)}
                  style={{ padding: "3px 8px", fontSize: 11, borderRadius: 4, border: "1px solid #334155", background: strategy === s.id ? "#2563eb" : "transparent", color: "#e2e8f0", cursor: "pointer" }}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "82px 1fr 40px", gap: "4px 8px", alignItems: "center", fontSize: 11 }}>
            {WEIGHT_LABELS.map(({ key, label }) => (
              <div key={key} style={{ display: "contents" }}>
                <span style={{ color: "#94a3b8" }}>{label}</span>
                <input
                  type="range" min={0} max={1} step={0.05} value={draftWeights[key]}
                  onChange={(ev) => setDraftWeights((prev) => ({ ...prev, [key]: Number(ev.target.value) }))}
                  onMouseUp={() => simControl.setDispatch("CUSTOM", draftWeights)}
                  onTouchEnd={() => simControl.setDispatch("CUSTOM", draftWeights)}
                  aria-label={`${label} weight`}
                  style={{ width: "100%", accentColor: "#3b82f6" }}
                />
                <span style={{ textAlign: "right", fontFamily: "JetBrains Mono, monospace" }}>{weights[key].toFixed(2)}</span>
              </div>
            ))}
          </div>
        </div>
        <h4 className="drawer-sub">Operations Copilot</h4>
        <Copilot />
        <h4 className="drawer-sub">Fleet Manager Decisions ({decisions.length})</h4>
        {decisions.length === 0 && <div className="hint">No decisions yet.</div>}
        {decisions.slice(0, 12).map((d) => {
          const sel = d.candidates.find((c) => c.robot_id === d.selected_robot);
          return (
            <div key={d.id} className="decision">
              <div className="dec-h">
                <span className="t">{tickToClock(d.tick, 100, true)}</span>
                <span>{d.kind.replace("_", " ")} · Task #{d.task_id}</span>
                <button className="link" onClick={() => d.selected_robot && select(d.selected_robot)}>Selected {d.selected_robot}</button>
              </div>
              {sel && <ul className="reasons">{sel.reasons.map((r) => <li key={r}>✓ {r}</li>)}<li className="score">score {sel.score.toFixed(2)}</li></ul>}
              {d.candidates.filter((c) => c.robot_id !== d.selected_robot).length > 0 && (
                <div className="rejected">Rejected: {d.candidates.filter((c) => c.robot_id !== d.selected_robot).map((c) => `${c.robot_id} — ${c.rejected_reason} (${c.score.toFixed(2)})`).join(" · ")}</div>
              )}
              <div className="weights">weights: {Object.entries(d.weights).map(([k, v]) => `${k} ${v}`).join(" · ")}</div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}

function Tile({ k, v, u }: { k: string; v: string; u?: string }) {
  return <div className="tile"><div className="k">{k}</div><div className="v">{v}{u && <span className="u"> {u}</span>}</div></div>;
}

function SparkCard({ title, unit, color, values, latest, fixedMax }: {
  title: string; unit: string; color: string; values: number[]; latest: string; fixedMax?: number;
}) {
  const w = 150, h = 42, pad = 3;
  const pts = values.length ? values : [0];
  const mx = fixedMax ?? Math.max(1, ...pts);
  const mn = fixedMax !== undefined ? 0 : Math.min(0, ...pts);
  const span = Math.max(1e-6, mx - mn);
  const coords = pts.map((v, i) => {
    const x = pts.length === 1 ? w - pad : pad + (i / (pts.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - mn) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const poly = coords.join(" ");
  const area = `${pad},${h - pad} ${poly} ${pts.length === 1 ? w - pad : w - pad},${h - pad}`;
  return (
    <div className="tile" style={{ padding: "8px 10px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 4 }}>
        <span className="k">{title}</span>
        <span style={{ fontSize: 12, fontWeight: 700, color }}>{latest} <span className="u">{unit}</span></span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: 42, display: "block" }}>
        <polygon points={area} fill={color} fillOpacity={0.14} />
        <polyline points={poly} fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    </div>
  );
}
