# RoboWareSim — Backend (Phase 3–5)

```
Simulation (asyncio) → Twin State → WebSocket FULL / PATCH → Browser → 3D Scene
```

FastAPI + Pydantic v2 + WebSocket + SQLite. The simulation engine is a Python port of `frontend/src/simulation/engine.ts` (method names, tick order, FSM, weights, and parameters match 1:1).

## Startup

```bash
cd backend
python -m venv .venv && .venv\Scripts\activate     # Windows; macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Then run `npm run dev` in another terminal for the frontend. On startup, the frontend connects to `ws://localhost:8000/ws`; a blue **BACKEND** badge in the TopBar indicates it is using the backend. If unreachable, it falls back to the local frontend engine and shows an orange **LOCAL** badge, automatically reconnecting within 3 seconds once the backend is up.

Environment variables: `TWIN_SEED` (default 42), `TWIN_DB` (default `twin.db`); for public deployment guards (`TWIN_CORS_ORIGINS`, `TWIN_CORS_REGEX`, `TWIN_TRUSTED_PROXIES`, `TWIN_RATE_LIMIT`, `TWIN_HEALTH_STALL_S`), see `.env.example` and the root README "Running it in public". The frontend can override the backend URL via `VITE_WS_URL`.

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest -q          # 32 tests: bit-exact PRNG parity with JS, A*, 20-minute stress test, determinism, low battery, human intrusion, perception, REST + WebSocket protocol, AI, What-if, and guards (rate limit / Origin / body limit / task locations)
```

## AI (Phase 5)

`cp .env.example .env` and fill in `OPENAI_API_KEY` (the backend reads `.env` automatically; the frontend never touches the key). `GET /api/ai/status` shows whether LLM or fallback mode is active.

- **Copilot** `app/ai/copilot.py`: `summarize_state()` condenses TwinState into a ~3k-token operational summary (KPI, fleet, zones, conveyors, alerts, last 5 decisions, last 30 non-LOW events) → Chat Completions with enforced JSON schema `{text, citations, confidence}` → citation filtering (keeps only IDs present in the snapshot). On call failure or missing key → `rule_based_answer()`: rule-based analysis for six question categories (throughput / assignment / failure prediction / congestion / improvement suggestions), also returning citations.
- **VLM** `app/ai/vlm.py`: frontend sends Live Camera JPEG → vision model with enforced JSON `{event, severity, blocked, confidence, bbox, description}`; telemetry hints only include robot count, not person positions (no answer leakage). Without a key → `simulated_observation()` uses ground truth. Results are written to `cameras[id].last_observation` and emit a `VLM_OBSERVATION` event; when `TWIN_VLM_ACTS=1`, `human_detected >= 0.7` actually blocks the Zone (`engine.block_zone`), disabled by default.
- LLM calls run in `asyncio.to_thread` so they do not block the simulation loop.

## API

| Path | Description |
|---|---|
| `WS /ws` | Receives `FULL` on connect, then `PATCH` every tick, and two-layer `HEATMAP` every 30 ticks (`TRAFFIC` short-term / `CONGESTION` long-term). Accepts `SIM_CONTROL`, `INJECT`, `CLEAR_INJECTION`, `CREATE_TASK`, `ACK_ALERT`, `RESYNC`, `COPILOT_ASK` (replies `COPILOT_REPLY`); `WHATIF_RUN` (replies `WHATIF_RESULT`; only one runs at a time, 4/min per IP) |
| `GET /api/health` | tick, speed, connection count, actual tick rate; returns `503` if the simulation task dies or stalls for 10s (used by Render for restarts) |
| `GET /api/state` | Full TwinState |
| `GET /api/state/validate` | Validates current state against the Pydantic contract |
| `GET /api/events?limit&type&severity&robot_id&zone_id&since_tick` | Query events from SQLite (for Audit Log) |
| `GET /api/decisions` | Recent Fleet Manager decisions (including candidate scores and rejection reasons) |
| `GET /api/kpi` `GET /api/layout` | |
| `POST /api/inject` | body = ScenarioInjection, e.g. `{"kind":"HUMAN_INTRUSION","zone_id":"B","duration_ticks":600}` |
| `POST /api/inject/clear` | `{"kind":"CONVEYOR_FAILURE","target_id":"CV03"}` clears an injection |
| `POST /api/tasks` | body = NewTask |
| `POST /api/copilot` | `{"question": "..."}` → `{text, citations, confidence, model}` |
| `POST /api/vlm/observe` | `{"camera_id": "CAM-B01", "image_b64": "data:image/jpeg;base64,..."}` → VlmObservation (`image_b64` omitted = simulated) |
| `GET /api/ai/status` | Whether LLM is enabled, model names, `vlm_acts` |
| `POST /api/sim` | `{"action":"PLAY"|"PAUSE"|"RESET","speed":1|2|5|10}` |

## PATCH Protocol

One message per tick: `{"type":"PATCH","base_tick","tick","patch","events"}`:

- `patch.sim` is always included; `patch.robots[id]` only contains changed fields (`path` appears only when the path changes), and the frontend merges with `{...prev, ...patch}`;
- `tasks / zones / conveyors / cameras / sensors / people / alerts` are keyed by id and only send changed items, with `null` indicating deletion;
- `kpi` is sent every 10 ticks, `subsystems` when changed, and `recent_decisions` when new decisions arrive;
- `events` is the array of new events produced in this tick; the frontend prepends them to its ring buffer (500).
- If the frontend detects `base_tick != local tick` (e.g. tab sleep), it sends `RESYNC` to request `FULL`.

Measured bandwidth: ~12 KB/s at 1×, ~120 KB/s at 10× (single connection).

## Performance

Python engine takes 0.3 ms/tick (20 robots, 7,000-cell A*). 10× speed requires 100 ticks/sec ≈ 30 ms CPU, leaving plenty of headroom. The simulation loop caps at 40 ticks per frame so tab throttling or machine stalls do not cause a burst.

## Consistency with the TypeScript Engine

`tests/test_engine.py::test_prng_matches_js` ensures the PRNG stream is bit-level identical, so task generation sequences, assignments, and FSM transitions match completely for the first 1,500 ticks. Afterwards positions gradually diverge (final KPI difference < 5%) because A* tie-breaking on **equal-cost paths** differs (heap implementation differences), though both produce valid shortest paths. What-if therefore runs entirely on the backend (cloning the same engine) without relying on frontend-backend bit-level parity; unifying heap tie-breaking rules is on the Roadmap.

## Directory Structure

```
app/main.py          FastAPI, WebSocket, simulation loop, diff
app/db.py            SQLite (events / kpi_snapshots / decisions)
app/schema.py        Pydantic contract (= docs/schema/twin_state.py)
app/sim/astar.py     A*
app/sim/navgrid.py   layout → navigation grid
app/sim/engine.py    Simulation engine
app/warehouse_layout.json   Shared with frontend
tests/
```
