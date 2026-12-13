/**
 * RoboWareSim — Twin State Data Contract (TypeScript)
 *
 * Rules:
 *  1. This file is the single source of truth between frontend and backend, matching twin_state.py field by field.
 *  2. All types are pure data: no Three.js objects, functions, or class instances.
 *     This is a prerequisite for What-if Simulation to clone via JSON.parse(JSON.stringify(state)).
 *  3. Coordinate system: right-handed, in meters. x = warehouse length (0..100), z = warehouse width (0..70), y = height.
 *     Matches warehouse_layout.json.
 *  4. Time: tick is the simulation time unit (fixed 100 ms simulation time), sim_time_ms = tick * 100.
 *     wall_time is for UI display only and never participates in logic.
 *  5. All enum values use uppercase strings for log readability and Pydantic alignment.
 */

// ─────────────────────────────────────────────────────────────
// Base Types
// ─────────────────────────────────────────────────────────────

/** [x, y, z], meters */
export type Vec3 = [number, number, number];
/** [x, z], meters, used for 2D navigation / paths */
export type Vec2 = [number, number];
/** Navigation grid cell coordinates [col, row], integers */
export type GridCell = [number, number];

export type RobotId = string;      // "R01" .. "R20"
export type TaskId = string;       // "A3812"
export type ZoneId = string;       // "A" | "B" | "C" | "D"
export type ConveyorId = string;   // "CV01"
export type CameraId = string;     // "CAM-B03"
export type SensorId = string;     // "S-A01"
export type EventId = string;      // ULID / uuid
export type AlertId = string;
export type LocationId = string;   // "SHELF-A12" | "PACK-01" | "CHG-03" | "INBOUND-1"

// ─────────────────────────────────────────────────────────────
// Enum
// ─────────────────────────────────────────────────────────────

/** Spec 3: Robot Status — summary status for UI */
export type RobotStatus =
  | "ACTIVE"
  | "CHARGING"
  | "IDLE"
  | "WARNING"
  | "ERROR"
  | "OFFLINE";

/** Spec 4: State Machine — granular state for simulation engine; UI primarily uses RobotStatus */
export type RobotFsmState =
  | "IDLE"
  | "TASK_ASSIGNED"
  | "NAVIGATING"
  | "PICKING"
  | "TRANSPORTING"
  | "DELIVERING"
  | "COMPLETED"
  | "OBSTACLE_DETECTED"
  | "REPLANNING"
  | "LOW_BATTERY"
  | "TASK_TRANSFER"
  | "GOING_TO_CHARGE"
  | "CHARGING"
  | "OFFLINE"
  | "ERROR";

export type TaskType = "PICK" | "TRANSPORT" | "REPLENISH" | "RETURN";
export type TaskPriority = "LOW" | "NORMAL" | "HIGH" | "CRITICAL";
export type TaskStatus =
  | "WAITING"        // Not yet assigned
  | "ASSIGNED"       // Assigned, robot has not departed yet
  | "IN_PROGRESS"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "TRANSFERRED";   // Transferred to another robot due to low battery, etc. (original archived, new task inherits parent_task_id)

export type ConveyorStatus = "RUNNING" | "WARNING" | "STOPPED" | "MAINTENANCE" | "ERROR";
export type DeviceStatus = "ONLINE" | "DEGRADED" | "OFFLINE";
export type ZoneStatus = "NORMAL" | "CONGESTED" | "BLOCKED" | "RESTRICTED";
export type SubsystemStatus = "NORMAL" | "WARNING" | "ERROR";
export type Severity = "INFO" | "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type EventSource =
  | "ROBOT" | "SENSOR" | "CAMERA" | "VLM" | "CONVEYOR"
  | "SIMULATION" | "FLEET_MANAGER" | "PLANNER" | "USER" | "AI_AGENT" | "LIFT";

export type EventType =
  // Robot
  | "ROBOT_STATE_CHANGED"
  | "ROBOT_BATTERY_LOW"
  | "ROBOT_BATTERY_CRITICAL"
  | "ROBOT_OFFLINE"
  | "ROBOT_ONLINE"
  | "ROBOT_COLLISION_AVOIDED"
  // Task
  | "TASK_CREATED"
  | "TASK_ASSIGNED"
  | "TASK_STARTED"
  | "TASK_COMPLETED"
  | "TASK_FAILED"
  | "TASK_TRANSFERRED"
  // Planning
  | "ROUTE_PLANNED"
  | "ROUTE_REPLANNED"
  | "OBSTACLE_DETECTED"
  // Zone / environment
  | "ZONE_BLOCKED"
  | "ZONE_UNBLOCKED"
  | "ZONE_CONGESTION_HIGH"
  | "HUMAN_DETECTED"
  | "HUMAN_CLEARED"
  // Lift (Spec §19, full event chain)
  | "LIFT_REQUESTED"
  | "ROBOT_BOARDING_STARTED"
  | "LIFT_LEVELING"
  | "ROBOT_ALIGHTING_STARTED"
  | "LIFT_COOLDOWN_STARTED"
  | "LIFT_RESERVED"
  | "LIFT_QUEUE_ENTERED"
  | "LIFT_ARRIVED"
  | "LIFT_GATE_OPENED"
  | "ROBOT_BOARDED"
  | "LIFT_DEPARTED"
  | "ROBOT_EXITED"
  | "LIFT_FAULT"
  | "LIFT_RESERVATION_RELEASED"
  // Devices
  | "CONVEYOR_STATUS_CHANGED"
  | "CAMERA_STATUS_CHANGED"
  | "SENSOR_STATUS_CHANGED"
  // AI
  | "AI_DECISION"
  | "VLM_OBSERVATION"
  // Simulation control
  | "SIM_STARTED" | "SIM_PAUSED" | "SIM_RESUMED" | "SIM_RESET"
  | "SCENARIO_INJECTED";

// ─────────────────────────────────────────────────────────────
// Robot
// ─────────────────────────────────────────────────────────────

export interface PerceivedObstacle {
  kind: "ROBOT" | "HUMAN" | "RACK";
  id: string | null;
  distance_m: number;
  /** Relative bearing (degrees), positive left, negative right */
  bearing_deg: number;
}
export interface Perception {
  state: "CLEAR" | "SLOWING" | "STOPPED" | "OFF";
  /** Forward clearance distance (m), including racks */
  ahead_m: number;
  nearest_m: number | null;
  obstacles: PerceivedObstacle[];
}

export interface RobotState {
  id: RobotId;
  model: string;                 // "AMR-L", etc., matching GLB model name
  /** Current floor (1 = ground); position.y is always 0, floor elevation is added at render time */
  floor: number;
  /** Currently riding lift id; null = not on a lift */
  lift_id: string | null;
  /** Lift sub-stage (Spec §10); null = not in lift flow */
  lift_stage: "TO_LIFT" | "QUEUED" | "BOARDING" | "RIDING" | "ALIGHTING" | null;
  position: Vec3;
  /** Heading angle (radians), around y-axis, 0 = +x direction */
  heading: number;
  velocity: number;              // m/s, scalar; direction determined by heading
  max_speed: number;             // m/s
  battery: number;               // 0..100
  status: RobotStatus;
  fsm: RobotFsmState;
  health: number;                // 0..100
  current_task_id: TaskId | null;
  destination: LocationId | null;
  /** Current path (grid cells), index 0 = next cell */
  path: GridCell[];
  /** Current index reached along path, for frontend interpolation */
  path_index: number;
  load: { current: number; capacity: number };
  zone: ZoneId | null;
  eta_s: number | null;          // Estimated seconds to destination (simulation time)
  /** Tick when robot entered current fsm state, used for dwell time calculation and UI */
  fsm_since_tick: number;
  /** Cumulative stats (for KPIs) */
  stats: {
    distance_m: number;
    tasks_completed: number;
    energy_wh: number;
    busy_ticks: number;
    wait_ticks: number;
  };
  /** Phase 7: Virtual LiDAR (270° / 4 m) perception and local obstacle avoidance state */
  perception: Perception;
}

// ─────────────────────────────────────────────────────────────
// Task
// ─────────────────────────────────────────────────────────────

export interface TaskState {
  id: TaskId;
  type: TaskType;
  priority: TaskPriority;
  status: TaskStatus;
  source: LocationId;
  destination: LocationId;
  assigned_robot: RobotId | null;
  /** Set if transferred from another task */
  parent_task_id: TaskId | null;
  created_tick: number;
  assigned_tick: number | null;
  started_tick: number | null;
  completed_tick: number | null;
  /** Required deadline tick, nullable; used to compute On-time Rate */
  deadline_tick: number | null;
  eta_s: number | null;
  /** Cargo units required by this task, corresponding to RobotState.load */
  load_units: number;
}

// ─────────────────────────────────────────────────────────────
// Environment: Zone / Conveyor / Camera / Sensor / People
// ─────────────────────────────────────────────────────────────

export interface ZoneState {
  id: ZoneId;
  status: ZoneStatus;
  robot_count: number;
  /** 0..1, used by Fleet Manager and Heatmap */
  congestion: number;
  blocked_reason: string | null;
  blocked_since_tick: number | null;
}

export interface ConveyorState {
  id: ConveyorId;
  status: ConveyorStatus;
  speed_mps: number;
  /** Current number of parcels on belt (for visual rendering) */
  items_on_belt: number;
  throughput_per_min: number;
}

export interface CameraState {
  id: CameraId;
  zone: ZoneId;
  status: DeviceStatus;
  /** Latest VLM observation result, populated in Phase 5 */
  last_observation: VlmObservation | null;
}

export interface SensorState {
  id: SensorId;
  kind: "LIDAR" | "IR" | "WEIGHT" | "TEMP" | "PRESENCE";
  zone: ZoneId;
  status: DeviceStatus;
  value: number | null;
  unit: string | null;
}

/** Human / forklift NPCs. In v1, only appear during fault injection. */
export type LiftFsmState =
  | "IDLE" | "MOVING_UP" | "MOVING_DOWN" | "LEVELING"
  | "DOOR_OPENING" | "BOARDING" | "DOOR_CLOSING"
  | "DOOR_OPENING_AT_DESTINATION" | "ALIGHTING" | "DOOR_CLOSING_AFTER_EXIT"
  | "COOLDOWN";

/** Freight lift state — backend is single authority; frontend only interpolates door/platform animations (Spec §2.1/§9.2) */
export interface LiftState {
  id: string;
  state: LiftFsmState;
  /** Current floor; null while moving (Spec: must not belong to any floor during travel) */
  floor: number | null;
  target_floor: number | null;
  /** Platform height (m), interpolated by engine with smoothstep during MOVING */
  y: number;
  door_f1: "OPEN" | "CLOSED";
  door_f2: "OPEN" | "CLOSED";
  occupant: RobotId | null;
  reserved_by: RobotId | null;
  /** Per-floor FIFO queue, key = "1" | "2" */
  queue: Record<string, RobotId[]>;
  until_tick: number;
  fault: boolean;
  /** Remaining timer ticks frozen at FAULT; on clear, until_tick = now + fault_remaining so platform resumes from frozen position (no teleport) */
  fault_remaining: number;
  trips: number;
  busy_ticks: number;
  wait_total_ticks: number;
  wait_n: number;
}

export interface PersonState {
  id: string;
  kind: "WORKER" | "FORKLIFT";
  position: Vec3;
  heading: number;
  zone: ZoneId | null;
  floor?: number;
  /** Auto-expires at this tick; null = permanent (must be cleared manually) */
  expires_tick: number | null;
}

// ─────────────────────────────────────────────────────────────
// Event / Alert / AI Decision
// ─────────────────────────────────────────────────────────────

export interface TwinEvent {
  id: EventId;
  tick: number;
  type: EventType;
  source: EventSource;
  severity: Severity;
  /** Human-readable single-line message, displayed directly in Event Log */
  message: string;
  /** Related entities, used by UI for click-to-jump */
  robot_id?: RobotId;
  task_id?: TaskId;
  zone_id?: ZoneId;
  conveyor_id?: ConveyorId;
  camera_id?: CameraId;
  /** Event-specific extra data, untyped (must be JSON-serializable) */
  payload?: Record<string, unknown>;
  /** Event that triggered this one (causal chain, e.g. HUMAN_DETECTED -> ZONE_BLOCKED -> ROUTE_REPLANNED) */
  caused_by?: EventId;
}

export interface AlertState {
  id: AlertId;
  created_tick: number;
  severity: Severity;
  title: string;               // "R07 Battery Low"
  detail: string;              // "8% remaining"
  zone_id?: ZoneId;
  robot_id?: RobotId;
  conveyor_id?: ConveyorId;
  source_event_id: EventId;
  acknowledged: boolean;
  resolved_tick: number | null;
}

/** Spec 25: AI Decision Explainability; generated by rule engine in Phase 4, optionally enriched with LLM narrative in Phase 5 */
export interface DecisionCandidate {
  robot_id: RobotId;
  score: number;
  distance_m: number;
  battery: number;
  workload: "LOW" | "MEDIUM" | "HIGH";
  congestion: number;
  health: number;
  reasons: string[];           // "✓ 34m from task"
  rejected_reason: string | null;
}

export interface AiDecision {
  id: string;
  tick: number;
  kind: "TASK_ASSIGNMENT" | "TASK_TRANSFER" | "REROUTE" | "CHARGE_SCHEDULING";
  task_id: TaskId | null;
  selected_robot: RobotId | null;
  candidates: DecisionCandidate[];
  /** Rule engine weight snapshot to ensure reproducibility */
  weights: Record<string, number>;
  /** Optional: natural-language explanation generated by LLM */
  narrative: string | null;
}

export interface VlmObservation {
  tick: number;
  camera_id: CameraId;
  event: "human_detected" | "obstacle" | "spill" | "none";
  zone: ZoneId;
  severity: Severity;
  blocked: boolean;
  confidence: number;          // 0..1
  raw: string | null;          // Raw model response, for debugging
  bbox?: number[] | null;      // normalized [x, y, w, h]
  description?: string | null;
}

// ─────────────────────────────────────────────────────────────
// KPI
// ─────────────────────────────────────────────────────────────

export interface KpiSnapshot {
  tick: number;
  fleet: {
    total: number;
    active: number;
    charging: number;
    idle: number;
    warning: number;
    error: number;
    offline: number;
  };
  operation: {
    throughput_per_min: number;       // Tasks completed in last N minutes / N
    completed_today: number;
    completed_target: number;
    pending: number;
    ongoing: number;
    avg_task_time_s: number;
    on_time_rate: number;             // 0..1
    avg_utilization: number;          // 0..1
  };
  efficiency: {
    avg_travel_distance_m: number;
    avg_wait_time_s: number;
    congestion_index: number;         // 0..1, weighted across zones
    energy_kwh: number;
  };
  /** For frontend Throughput line chart; fixed length (e.g. 120 points), backend ring buffer */
  throughput_series: Array<{ tick: number; completed: number; target: number }>;
  /** Lift KPIs (Spec §21) */
  lifts: { trips: number; utilization: number; avg_wait_s: number; faults: number };
}

// ─────────────────────────────────────────────────────────────
// Heatmap
// ─────────────────────────────────────────────────────────────

export interface HeatmapLayer {
  kind: "TRAFFIC" | "WAIT" | "CONGESTION";
  /** Floor this data belongs to (per-floor stats) */
  floor: number;
  cols: number;
  rows: number;
  /** row-major, length = cols*rows, normalized 0..1 */
  values: number[];
  window_ticks: number;               // Statistics window
}

// ─────────────────────────────────────────────────────────────
// Simulation Control & Scenario
// ─────────────────────────────────────────────────────────────

export type SimMode = "LIVE" | "PAUSED" | "WHATIF";
export type DispatchStrategy = "BALANCED" | "NEAREST" | "BATTERY_FIRST" | "LOW_CONGESTION" | "CUSTOM";
export interface DispatchWeights {
  distance: number;
  battery: number;
  workload: number;
  congestion: number;
  health: number;
}

export interface SimulationState {
  tick: number;
  tick_ms: number;                    // Fixed 100
  speed: 0 | 1 | 2 | 5 | 10;          // Speed multiplier; 0 = paused
  mode: SimMode;
  seed: number;                       // Random seed for deterministic simulation
  /** Corresponding baseline snapshot id during What-if */
  baseline_snapshot_id: string | null;
  dispatch_strategy?: DispatchStrategy;
  dispatch_weights?: DispatchWeights;
  fleet_size?: number;
  custom_blocked?: [number, number][];
}

export type ScenarioInjection =
  | { kind: "ROBOT_FAILURE"; robot_id: RobotId; at_tick?: number }
  | { kind: "ROBOT_BATTERY_SET"; robot_id: RobotId; battery: number; at_tick?: number }
  | { kind: "CONVEYOR_FAILURE"; conveyor_id: ConveyorId; at_tick?: number }
  | { kind: "CAMERA_OFFLINE"; camera_id: CameraId; at_tick?: number }
  | { kind: "HUMAN_INTRUSION"; zone_id: ZoneId; duration_ticks: number; at_tick?: number }
  | { kind: "TRAFFIC_CONGESTION"; zone_id: ZoneId; level: number; duration_ticks: number; at_tick?: number }
  | { kind: "TASK_BURST"; count: number; priority: TaskPriority; at_tick?: number }
  | { kind: "LIFT_FAULT"; lift_id: string; at_tick?: number };

export interface WhatIfRequest {
  scenario_name: string;
  injections: ScenarioInjection[];
  duration_ticks: number;             // Spec: 60 s = 600 ticks
  /** Whether to also run an un-injected baseline for comparison (recommended true) */
  run_baseline: boolean;
  /** round-10 A1: 1–5. When >1, runs N-1 additional pairs from the same initial state with derived seeds,
   *  reporting min/median/max of Δ per KPI (model internal stochastic variance range); duration is clamped to 3000 ticks */
  ensemble_seeds?: number;
}

export interface WhatIfMetric { key: string; label: string; higher_is_better: boolean }
/** Window KPIs (12 items) for comparison table; keys defined in backend sim/whatif.py METRICS */
export interface WhatIfWindow { baseline: Record<string, number> | null; scenario: Record<string, number>; metrics: WhatIfMetric[] }
export interface Range3 { min: number; median: number; max: number }
/** round-10 A1: Empirical range across multi-seed replays — model internal stochastic variance, not statistical prediction/confidence intervals */
export interface WhatIfEnsemble { seeds_run: number; scenario_range: Record<string, Range3>; delta_range?: Record<string, Range3> | null }
export interface WhatIfDivEvent { tick: number; type: string; message: string }
/** round-10 A3: Event streams of the same seed pair grouped by tick; first_divergence lists events occurring only on that side (empty = none on that side) */
export interface WhatIfEventDiff {
  first_divergence: { tick: number; scenario: WhatIfDivEvent[]; baseline: WhatIfDivEvent[] } | null;
  event_count_delta: Array<{ type: string; delta: number }>;
  compared_until_tick: number;
  /** false = signature truncated with no divergence before truncation -> cannot claim streams are identical */
  complete: boolean;
}

export interface WhatIfResult {
  request: WhatIfRequest;
  baseline_kpi: KpiSnapshot;
  scenario_kpi: KpiSnapshot;
  /** Difference (scenario - baseline), frontend displays ±% directly */
  delta: Record<string, number>;
  key_events: TwinEvent[];
  ai_recommendation: string | null;   // Phase 6
  window: WhatIfWindow;
  start_tick: number;
  compute_ms: number;
  ensemble?: WhatIfEnsemble | null;     // When ensemble_seeds > 1
  event_diff?: WhatIfEventDiff | null;  // When run_baseline is true
}

// ─────────────────────────────────────────────────────────────
// Twin State (Root)
// ─────────────────────────────────────────────────────────────

export interface TwinState {
  schema_version: "1.0";
  layout_id: string;                  // Matches warehouse_layout.json id
  sim: SimulationState;
  /** Dictionary keyed by id: diff/patch friendly, O(1) lookup */
  robots: Record<RobotId, RobotState>;
  tasks: Record<TaskId, TaskState>;
  lifts: Record<string, LiftState>;
  zones: Record<ZoneId, ZoneState>;
  conveyors: Record<ConveyorId, ConveyorState>;
  cameras: Record<CameraId, CameraState>;
  sensors: Record<SensorId, SensorState>;
  people: Record<string, PersonState>;
  /** Holds only unresolved alerts; history is in events */
  alerts: Record<AlertId, AlertState>;
  /** Last N events (ring buffer, e.g. 500); full history is in backend DB */
  recent_events: TwinEvent[];
  recent_decisions: AiDecision[];
  kpi: KpiSnapshot;
  subsystems: Record<"WAREHOUSE" | "CONVEYORS" | "CHARGING" | "CCTV" | "NETWORK", SubsystemStatus>;
}

// ─────────────────────────────────────────────────────────────
// WebSocket Message Protocol
// ─────────────────────────────────────────────────────────────

/**
 * Strategy: send FULL once on connect, then PATCH every tick (changed fields only).
 * If frontend detects patch.base_tick !== local tick, send RESYNC to request FULL.
 * High-frequency fields (robots.*.position / heading / velocity / battery) update every tick;
 * other fields enter patch only when changed.
 */
export type ServerMessage =
  | { type: "FULL"; state: TwinState }
  | { type: "PATCH"; base_tick: number; tick: number; patch: DeepPartial<TwinState>; events: TwinEvent[] }
  | { type: "HEATMAP"; layer: HeatmapLayer }
  | { type: "WHATIF_RESULT"; request_id?: string | null; result: WhatIfResult }
  | { type: "WHATIF_PROGRESS"; request_id?: string | null; done: number; total: number }   // round-10: reported once per completed pair in multi-seed runs
  | { type: "COPILOT_REPLY"; request_id: string; text: string; citations: Array<{ event_id?: EventId; robot_id?: RobotId; task_id?: TaskId }>; model?: string }
  | { type: "ERROR"; code: string; message: string; request_id?: string | null };

export type ClientMessage =
  | { type: "RESYNC" }
  | { type: "SIM_CONTROL"; action: "PLAY" | "PAUSE" | "RESET"; speed?: SimulationState["speed"] }
  | { type: "INJECT"; injection: ScenarioInjection }
  | { type: "CLEAR_INJECTION"; kind: ScenarioInjection["kind"]; target_id: string }
  | { type: "CREATE_TASK"; task: Pick<TaskState, "type" | "priority" | "source" | "destination" | "load_units"> & { deadline_s?: number } }
  | { type: "ACK_ALERT"; alert_id: AlertId }
  | { type: "SELECT_ROBOT"; robot_id: RobotId | null }           // Lets backend increase update frequency for this robot (optional)
  | { type: "WHATIF_RUN"; request: WhatIfRequest; request_id?: string }
  | { type: "COPILOT_ASK"; request_id: string; question: string }
  | { type: "SET_DISPATCH"; strategy: DispatchStrategy; weights?: DispatchWeights }
  | { type: "SET_FLEET_SIZE"; fleet_size: number }
  | { type: "TOGGLE_CELL_BLOCK"; col: number; row: number; blocked?: boolean }
  | { type: "CLEAR_LAYOUT_EDITS" };

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

// ─────────────────────────────────────────────────────────────
// Threshold Constants (shared between frontend and backend; changing here does not change logic)
// ─────────────────────────────────────────────────────────────

export const THRESHOLDS = {
  BATTERY_WARNING: 20,
  BATTERY_CRITICAL: 10,
  BATTERY_CHARGE_TO: 95,
  CONGESTION_WARNING: 0.6,
  CONGESTION_BLOCK: 0.85,
  TICK_MS: 100,
  EVENT_RING_SIZE: 500,
  THROUGHPUT_SERIES_SIZE: 120,
} as const;
