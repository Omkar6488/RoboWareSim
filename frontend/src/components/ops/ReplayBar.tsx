import { tickToClock, useStore } from "../../state/store";

export function ReplayBar() {
  const replayBuffer = useStore((s) => s.replayBuffer);
  const replayIndex = useStore((s) => s.replayIndex);
  const setReplayIndex = useStore((s) => s.setReplayIndex);
  const tick = useStore((s) => s.twin.sim.tick);

  if (replayIndex === null || replayBuffer.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Timeline Replay Scrubber"
      style={{
        position: "fixed",
        bottom: 14,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 60,
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "8px 14px",
        borderRadius: 10,
        background: "rgba(15, 23, 42, 0.95)",
        border: "1px solid #f59e0b",
        boxShadow: "0 10px 30px rgba(0,0,0,0.45)",
        minWidth: 420,
        color: "#e2e8f0",
        fontSize: 12,
      }}
    >
      <span style={{ padding: "2px 6px", borderRadius: 4, background: "#f59e0b", color: "#0f172a", fontWeight: 700, fontSize: 10 }}>REPLAY</span>
      <span style={{ fontFamily: "JetBrains Mono, monospace", minWidth: 92 }}>
        {tickToClock(tick, 100, true)} · T{tick}
      </span>
      <button
        onClick={() => setReplayIndex(Math.max(0, replayIndex - 1))}
        disabled={replayIndex <= 0}
        style={{ padding: "2px 7px", borderRadius: 4, border: "1px solid #334155", background: "#1e293b", color: "#e2e8f0", cursor: "pointer" }}
      >
        -1s
      </button>
      <input
        type="range"
        min={0}
        max={replayBuffer.length - 1}
        value={replayIndex}
        onChange={(e) => setReplayIndex(Number(e.target.value))}
        aria-label="Replay timeline"
        style={{ flex: 1, accentColor: "#f59e0b" }}
      />
      <button
        onClick={() => setReplayIndex(Math.min(replayBuffer.length - 1, replayIndex + 1))}
        disabled={replayIndex >= replayBuffer.length - 1}
        style={{ padding: "2px 7px", borderRadius: 4, border: "1px solid #334155", background: "#1e293b", color: "#e2e8f0", cursor: "pointer" }}
      >
        +1s
      </button>
      <button
        onClick={() => setReplayIndex(null)}
        style={{ padding: "3px 9px", borderRadius: 4, border: "none", background: "#2563eb", color: "#fff", fontWeight: 600, cursor: "pointer" }}
      >
        Back to Live
      </button>
    </div>
  );
}
