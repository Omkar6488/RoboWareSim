<div align="center">

<img src="docs/logo.svg" width="96" alt="RoboWareSim logo" />

# RoboWareSim

**3D Autonomous Mobile Robot Warehouse & AI Ops Simulator**

*A browser-native digital twin for simulating autonomous robot fleets, operational events, AI-driven decisions and what-if scenarios — before real-world deployment.*

[![CI](https://img.shields.io/github/actions/workflow/status/Omkar6488/RoboWareSim/ci.yml?branch=main&label=CI&logo=github)](../../actions)
[![React](https://img.shields.io/badge/React-18-61dafb?logo=react&logoColor=white)](https://react.dev)
[![Three.js](https://img.shields.io/badge/Three.js-R3F-000?logo=three.js&logoColor=white)](https://docs.pmnd.rs/react-three-fiber)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com)
[![Python](https://img.shields.io/badge/Python-3.11-3776ab?logo=python&logoColor=white)](https://python.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white)](https://typescriptlang.org)

[Architecture](#-architecture)

<img src="docs/demo.gif" width="880" alt="RoboWareSim demo: 20 AMRs running, compound failure injected, VLM detects a human, Copilot explains the throughput drop" />

</div>

---

## ✨ What it does

RoboWareSim is a real-time **3D warehouse simulation** of a 100 × 70 m warehouse with **5–40 configurable autonomous mobile robots** (20 by default), four zones, conveyors, packing stations, chargers and virtual CCTV. A deterministic simulation engine drives every robot through a full state machine (pick → transport → deliver, low-battery hand-off, obstacle re-planning); a Fleet Manager assigns tasks with **tunable, explainable scoring**; an AI layer watches the same state to **explain**, **perceive** and **predict**.

It runs on a laptop with an integrated GPU — no RTX, no ROS, no cloud required.

| | |
|---|---|
| 🏭 **3D Digital Twin** | React Three Fiber scene from a single `warehouse_layout.json`: instanced racks, AMRs with live A* paths, zone overlays, virtual CCTV, map / traffic / heatmap views. Quality tiers for integrated GPUs. |
| 🤖 **Robot fleet simulation** | Deterministic 100 ms tick engine: FSM, 8-direction A* on a traffic-weighted grid, cell reservation with deadlock breakers, battery model with charger scheduling, conveyors that actually bottleneck stations. |
| 🧠 **Explainable & Tunable Fleet Manager** | Switch between **Balanced**, **Nearest**, **Battery 1st**, **Low Congestion**, or **Custom** weight sliders (`distance`, `battery`, `workload`, `congestion`, `health`), and see why the selected robot won and why candidates lost. |
| 🎛 **Dynamic Fleet Scaling** | Resize the active fleet live between **5 and 40 AMRs** to study throughput saturation vs. aisle congestion. |
| 🗺 **Interactive Layout Editor** | Click any walkable Floor 1 cell in the 2D Layout drawer to place or clear live barrier blocks—rendered in 3D with immediate A* replanning. |
| ⏪ **Timeline Replay Scrubber** | Scrub backward/forward through up to 60 seconds of rolling simulation history (`-1s` / `+1s` / slider) to inspect how bottlenecks formed, then return to Live. |
| 📈 **Live Analytics Trends** | Real-time sparkline charts in AI Ops tracking Throughput (`tasks/min`), Congestion (`%`), and Fleet Avg Battery (`%`). |
| ⚡ **Scenario injection** | Robot failure, low battery, conveyor stop, human intrusion (zone block + re-route), traffic congestion, camera outage, demand burst — one click each, all reversible. |
| 🔮 **What-if simulation** | Clone the live twin, inject, run 1–10 min, compare 12 metrics against a baseline with the same random seed. Optionally replay across up to 5 seeds for a multi-seed range (min/median/max per KPI — the model's internal variability, not a statistical prediction interval), and diff the two event streams tick by tick to pinpoint the first divergence. The live system is never touched. |
| 💬 **AI Operations Copilot** | Ask "Why is throughput dropping?" — the answer is grounded in the live state and cites robots / tasks / events you can click. LLM optional (see [AI modes](#-ai-modes)). |
| 🏢 **Multi-floor & freight lifts** | A steel-framed mezzanine (thick slab, beams, columns, railings) with its own racks, zone, cameras and nav grid. Two freight lifts run a full backend-authoritative state machine — reservation, FIFO queues, sliding gates with safety interlocks (never moves with a gate open), smoothstep platform motion the robot rides on, cooldown, faults with automatic re-routing to the other lift. Robots go Queue → Board → Ride → Alight → Re-plan; floors change only inside that flow. |
| 📡 **On-robot perception** | Each AMR carries a virtual 270° / 4 m LiDAR: it sees other robots and people (with line-of-sight occlusion by racks), slows down and holds distance instead of relying on grid reservations alone, and reports `CLEAR / SLOWING / STOPPED` plus the obstacles it sees — visualised as a sensor fan in 3D. |
| 👁️ **VLM perception** | Send a virtual CCTV frame to a vision model → `{event, severity, bbox, confidence}` drawn on the feed. |
| 🔌 **Real-time sync** | FastAPI + WebSocket: one `FULL` state, then per-tick `PATCH` diffs (~12 KB/s). If the backend is unreachable the browser falls back to a built-in TypeScript engine and keeps running. |
| 📜 **Audit log & KPI** | Every event persisted to SQLite with filters and CSV/JSON export; throughput, utilization, on-time rate, wait time, congestion, energy. |

## 🚀 Quick start

**Prerequisites:** Node 18+, Python 3.11 (conda or venv).

```bash
git clone https://github.com/Omkar6488/RoboWareSim.git && cd RoboWareSim

# backend
cd backend
conda create -n robowaresim python=3.11 -y && conda activate robowaresim   # or: python -m venv .venv
pip install -r requirements-dev.txt   # runtime + pytest/httpx (requirements.lock = fully pinned, used by Render/Docker)
uvicorn app.main:app --reload --port 8000

# frontend (new terminal)
cd frontend
npm install
npm run dev          # → http://localhost:5173
```

The top bar shows a blue **BACKEND** badge when the browser is connected to the Python engine, or an orange **LOCAL** badge when it is running the built-in fallback engine. On Windows, `dev.ps1` starts both.

Try injecting scenarios from the ⚡ panel — from normal operation to a compound failure handled end-to-end.

## 🧩 AI modes

The AI layer never needs a key to run. Set `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, or `OLLAMA_BASE_URL` (with `AI_PROVIDER=auto|openai|gemini|groq|ollama|demo`) in `backend/.env` (see `.env.example`) to switch from demo mode to live models:

| | Demo mode (default, no key) | LLM mode |
|---|---|---|
| Copilot | Rule-based analysis of the live state (throughput, congestion, assignment, failure risk, improvement), with citations | `gpt-4o-mini`, JSON-schema output, citations restricted to ids present in the snapshot |
| VLM | Simulated perception from ground truth (`sim` tag) | Vision model on the actual CCTV frame |
| What-if recommendation | Templated two-liner from the deltas | LLM two-liner |

The public demo runs in demo mode on purpose: it is fully functional and cannot run up an API bill.

## 🏗 Architecture

<img src="docs/architecture.svg" width="100%" alt="Architecture: browser (R3F twin, UI, store, local fallback engine) ↔ WebSocket ↔ FastAPI (SimEngine, What-if, AI, Twin State, SQLite)" />

The **Twin State** is the single contract — `frontend/src/schema/twin_state.ts` ≡ `backend/app/schema.py` (Pydantic). Both engines share the same PRNG bit-for-bit, so the task stream and assignments are identical; What-if runs on the backend by deep-cloning the engine (state + FSM runtime + RNG).

```
RoboWareSim/
├── frontend/        React 18 · TypeScript · Vite · React Three Fiber · zustand
│   └── src/simulation/   TypeScript engine (local fallback)
├── backend/         FastAPI · Pydantic v2 · asyncio · SQLite
│   └── app/sim/          Python engine · A* · What-if
│   └── app/ai/           Copilot · VLM
├── docs/            schema · layout generator
└── dev.ps1
```

## 🧪 Tests

```bash
cd backend && python -m pytest -q      # 54 tests: PRNG parity, A*, 20-min stress (no collisions < 0.5 m), determinism, lifts,
                                        #           low battery, intrusion, gridlock-free compound failure, WS/REST, AI, What-if,
                                        #           dispatch strategies, dynamic fleet sizing, custom layout blocks
cd frontend && npm test                 # 33 tests: same engine contract in TypeScript
```

## ☁️ Deployment (Render + Vercel)

The frontend is a static Vite/React app (**Vercel**), and the backend is a long-running FastAPI WebSocket service (**Render** — not serverless). [`backend/render.yaml`](backend/render.yaml) and [`frontend/vercel.json`](frontend/vercel.json) are preconfigured:

1. **Backend → Render:** Create a **New → Blueprint** pointing to this repo (`backend/render.yaml` sets `rootDir: backend`, `pip install -r requirements.lock`, and `uvicorn app.main:app --host 0.0.0.0 --port $PORT`). Note your backend URL (`https://<your-service>.onrender.com`).
2. **Frontend → Vercel:** Import this repo, set **Root Directory** to `frontend`, and add the environment variable `VITE_WS_URL=wss://<your-service>.onrender.com/ws` (must use `wss://`).
3. **Link CORS on Render:** In Render → **Environment**, set `TWIN_CORS_ORIGINS=https://<your-app>.vercel.app` (and optionally `OPENAI_API_KEY` for live LLM/VLM mode), then redeploy.

> On Render's free tier, the backend sleeps after 15 min of inactivity (~30s cold start). While waking, the frontend runs its built-in TypeScript fallback engine (`LOCAL`) and reconnects automatically (`BACKEND`) once ready. Details in [`frontend/README.md`](frontend/README.md#deployment).

## 🔒 Running it in public

The hosted demo is deliberately a **single shared simulation** — every visitor sees the same warehouse and can inject the same failures, which is the point of the demo. To keep that safe the backend ships with a small guard layer (`backend/app/guard.py`):

| Guard | Default |
|---|---|
| Input limits | `TASK_BURST.count ≤ 30`, injections ≤ 10 min, What-if ≤ 8 injections / 10 min, Copilot question ≤ 500 chars, VLM frame ≤ 400 KB; task locations must exist, match the task type and never be a charger (`sim/rules.py`, mirrored in TS) |
| Rate limit (per client IP, in-memory, GC'd) | mutations 20/min · Copilot & VLM 10/min · What-if 4/min · WebSocket messages 120/min → `429` / `RATE_LIMITED`. What-if runs one at a time — a second request gets `503` / `BUSY` immediately instead of queueing; multi-seed runs are capped at seeds × duration ≤ 9,000 ticks and report per-pair progress. Client IP is the last hop of `X-Forwarded-For` (`TWIN_TRUSTED_PROXIES`), so it cannot be spoofed |
| Origin check | when `TWIN_CORS_ORIGINS` is set, WebSocket and POST must carry an allowed `Origin`. Production allows only `https://robowaresim.vercel.app`; Vercel previews are off unless you add a `TWIN_CORS_REGEX` pinned to your own scope slug (`TWIN_ALLOW_NO_ORIGIN=1` re-enables curl) |
| Body size | REST 512 KB counted on the ASGI stream (chunked / forged `Content-Length` included), WebSocket message 64 KB (UTF-8 bytes) |
| Health | `/api/health` returns `503` when the simulation task died or has not advanced for `TWIN_HEALTH_STALL_S` seconds, so Render restarts it |

Reads (`/api/state`, `/api/health`, …) are never limited. `TWIN_RATE_LIMIT=0` switches the limiter off for local development. The UI is built for desktop (best ≥ 1280 px, usable from 1024 px); narrower screens get a notice instead of an unreadable 0.25× layout, and the simulation is not started behind it. Audit history lives in SQLite on the instance and resets when the free-tier instance is replaced.

## 📚 Data, attribution & license

- **Upstream Attribution:** RoboWareSim is built upon [**WareTwin**](https://github.com/WayneChou-bot/WareTwin) by **Wayne Chou** (MIT License, © 2026 Wayne Chou). Extended in this repository with tunable dispatch strategies & weight sliders, dynamic fleet sizing (5–40 AMRs), live analytics trend charts, multi-provider AI (`OpenAI / Gemini / Groq / Ollama`), an interactive Floor 1 layout editor, and a timeline replay scrubber.
- The warehouse layout is **synthetic**, generated by `docs/layout/gen_layout.py`; no third-party map or open dataset is used.
- Fonts: [Inter](https://rsms.me/inter/) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) via Google Fonts (SIL OFL 1.1).
- Built with [Three.js](https://threejs.org) · [React Three Fiber](https://docs.pmnd.rs/react-three-fiber) · [drei](https://github.com/pmndrs/drei) · [zustand](https://github.com/pmndrs/zustand) · [FastAPI](https://fastapi.tiangolo.com) · [Pydantic](https://docs.pydantic.dev) · [OpenAI Python SDK](https://github.com/openai/openai-python) — all MIT/BSD/Apache licensed.
- The reference imagery used during design (NVIDIA Isaac Sim screenshots, AMR product photos) is not included in this repository.

