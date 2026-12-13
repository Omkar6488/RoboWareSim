import { useEffect, useMemo, useRef } from "react";
import { useFocusTrap } from "../ui/useFocusTrap";
import { layout, useStore } from "../../state/store";
import { buildNavGrid } from "../../layout/navgrid";
import { simControl } from "../../simulation/runner";

export function LayoutDrawer() {
  const open = useStore((s) => s.drawer === "layout");
  const setDrawer = useStore((s) => s.setDrawer);
  const customBlocked = useStore((s) => s.twin.sim.custom_blocked ?? []);
  const trap = useFocusTrap<HTMLElement>(open);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const grid = useMemo(() => buildNavGrid(layout, 1), []);

  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(null);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, setDrawer]);

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    const cvs = canvasRef.current;
    const ctx = cvs.getContext("2d");
    if (!ctx) return;
    const scale = 4; // 100x70 -> 400x280
    ctx.clearRect(0, 0, grid.cols * scale, grid.rows * scale);
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const cell = grid.cells[r * grid.cols + c];
        ctx.fillStyle = cell === 1 ? "#334155" : cell === 2 ? "#1e293b" : "#0f172a";
        ctx.fillRect(c * scale, r * scale, scale, scale);
      }
    }
    ctx.fillStyle = "#f59e0b";
    for (const [c, r] of customBlocked) {
      ctx.fillRect(c * scale, r * scale, scale, scale);
    }
    ctx.strokeStyle = "rgba(148,163,184,0.12)";
    ctx.lineWidth = 0.5;
    for (let c = 0; c <= grid.cols; c += 10) {
      ctx.beginPath(); ctx.moveTo(c * scale, 0); ctx.lineTo(c * scale, grid.rows * scale); ctx.stroke();
    }
    for (let r = 0; r <= grid.rows; r += 10) {
      ctx.beginPath(); ctx.moveTo(0, r * scale); ctx.lineTo(grid.cols * scale, r * scale); ctx.stroke();
    }
  }, [open, grid, customBlocked]);

  if (!open) return null;

  const handleCanvasClick = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const cvs = canvasRef.current;
    if (!cvs) return;
    const rect = cvs.getBoundingClientRect();
    const c = Math.floor(((ev.clientX - rect.left) / rect.width) * grid.cols);
    const r = Math.floor(((ev.clientY - rect.top) / rect.height) * grid.rows);
    if (c < 0 || c >= grid.cols || r < 0 || r >= grid.rows) return;
    if (grid.cells[r * grid.cols + c] === 1) return; // static obstacle
    simControl.toggleCellBlock(c, r);
  };

  return (
    <aside className="drawer wide" role="dialog" aria-label="Layout Editor" ref={trap} tabIndex={-1}>
      <header className="drawer-h"><span>Layout Editor (Floor 1)</span><button className="icon-btn" aria-label="Close" onClick={() => setDrawer(null)}>✕</button></header>
      <div className="drawer-b" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <p className="hint" style={{ margin: 0 }}>
          Click any walkable cell below to place or remove a live barrier block (amber). Robots immediately re-plan around new obstacles in 3D and 2D.
        </p>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12 }}>
          <span>Custom blocked cells: <b>{customBlocked.length}</b></span>
          <button
            className="btn-sm"
            disabled={customBlocked.length === 0}
            onClick={() => simControl.clearLayoutEdits()}
            style={{ padding: "4px 10px", fontSize: 11, borderRadius: 4, border: "1px solid #334155", background: "#1e293b", color: "#e2e8f0", cursor: customBlocked.length ? "pointer" : "not-allowed", opacity: customBlocked.length ? 1 : 0.5 }}
          >
            Clear All Barriers
          </button>
        </div>
        <canvas
          ref={canvasRef}
          width={grid.cols * 4}
          height={grid.rows * 4}
          onClick={handleCanvasClick}
          style={{ width: "100%", height: "auto", borderRadius: 6, border: "1px solid #334155", cursor: "crosshair" }}
        />
        <div style={{ display: "flex", gap: 12, fontSize: 11, color: "#94a3b8" }}>
          <span><span style={{ display: "inline-block", width: 10, height: 10, background: "#0f172a", border: "1px solid #475569", marginRight: 4 }} />Walkable</span>
          <span><span style={{ display: "inline-block", width: 10, height: 10, background: "#334155", marginRight: 4 }} />Static Rack/Wall</span>
          <span><span style={{ display: "inline-block", width: 10, height: 10, background: "#f59e0b", marginRight: 4 }} />Custom Barrier</span>
        </div>
      </div>
    </aside>
  );
}
