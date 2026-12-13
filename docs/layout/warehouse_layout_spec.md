# warehouse_layout.json Format Specification

## Purpose

This file is the "single source of truth" for the warehouse. The 3D scene (Three.js), navigation grid (A*), Map View, Heatmap, Camera list, and task sources/destinations are all generated from the same layout — no subsystem is allowed to hardcode coordinates. The benefit is that editing one file keeps all four views in sync, and What-if scenarios or tests can load different layouts for comparison.

Companion files: `gen_layout.py` (script that generates the example; adjust parameters and re-run), `warehouse_layout.json` (example: 100×70 m, 4 Zones, 160 racks, 3 conveyors, 6 charging stations, 14 cameras, 20 robot spawn points), `layout_preview.png` (top-down preview).

## Coordinate System

Right-handed, in meters. `x` is the warehouse long side (0 → 100), `z` is the short side (0 → 70), and `y` is height. `z = 0` is the dock side (Inbound / Outbound), and `z = 70` is the charging and Packing side. 2D fields are always `[x, z]`, and 3D fields are always `[x, y, z]`. `rotation` / `heading` is in radians around the y-axis, with 0 pointing toward +x. Rectangles `rect` are `[x0, z0, x1, z1]`, and polygons `polygon` are `[[x, z], ...]` (clockwise or counter-clockwise).

## Top-Level Structure

```jsonc
{
  "schema_version": "1.0",
  "id": "wh-main-v1",              // Matches TwinState.layout_id
  "name": "Main Warehouse (100x70m)",
  "units": "m",
  "size":  { "width": 100, "depth": 70, "height": 12 },
  "grid":  { "cell_size": 1.0, "cols": 100, "rows": 70 },   // Navigation grid resolution
  "zones": [...], "docks": [...], "racks": [...], "conveyors": [...],
  "stations": [...], "charging_stations": [...], "parking": [...],
  "restricted_areas": [...], "walkways": [...],
  "cameras": [...], "sensors": [...],
  "locations": [...],             // All reachable locations that tasks can reference
  "obstacles": [...],             // Static obstacles (pillars, temporary stacks)
  "spawn": { "robots": [...] }
}
```

## Section Fields

**zones** — One entry per Zone: `id` ("A".."D", matching keys in `TwinState.zones`), `name`, `color` (hex shared by UI and 3D borders), `polygon`. Central aisles (`x` 46–54) and a conveyor corridor (`z` 32–38) are intentionally left between Zones; robots can travel outside Zones, as Zones are logical units for statistics and blocking.

**docks** — `id`, `kind` (`INBOUND` | `OUTBOUND`), `zone`, `rect`, `door` (2D position of the door for 3D rendering). Each dock automatically generates a reachable location with the same `id` in `locations`.

**racks** — The largest section, rendered in 3D in a single pass with `InstancedMesh`. `id`, `zone`, `position` (front-left corner, `y=0`), `size` (`[length, height, depth]`), `rotation`, `levels` (number of tiers, for rendering boxes), `model` (GLB name), `blocks_grid` (`true` means occupied cells are obstacles in the navigation grid).

**conveyors** — `id` ("CV01", matching keys in `TwinState.conveyors`), `name` (displayed in UI as "Conveyor #03"), `zone`, `path` (polyline of 2D points), `width`, `speed_mps`, `direction` (`FORWARD` | `REVERSE`), `blocks_grid`, `feeds` (the station `id` fed by this conveyor; when the conveyor faults, that station's unloading dwell time is multiplied by 4 — this is the source of the Demo 04 bottleneck). Conveyors are obstacles that robots cannot cross; if a crossing point is needed, split `path` into two separate conveyors.

**stations** — Packing / Sorting workstations: `id`, `kind`, `zone`, `rect`, `access_point` (2D docking point for robots; must be outside `rect` and on a walkable cell). Also automatically generates a corresponding entry in `locations`.

**charging_stations** — `id` ("CHG-01"), `zone`, `position`, `heading` (docking orientation), `power_kw` (charge rate for battery model), `access_point`.

**parking** — `id`, `zone`, `rect`, `slots`. Standby area for idle robots; Fleet Manager sends `IDLE` robots back here.

**restricted_areas** — `rect` + `robots_allowed: false`; marked directly as obstacles in the navigation grid.

**walkways** — Pedestrian walkways: `polygon`, `robots_allowed`, `speed_limit_mps`. Robots can traverse them at reduced speed; during Human Intrusion injection, workers preferentially spawn along walkways.

**cameras** — `id` ("CAM-B03"), `zone`, `position` (including height), `look_at`, `fov_deg`, `range_m`. Virtual CCTV in the 3D scene creates a `PerspectiveCamera` with these parameters and renders to a `RenderTarget`; Phase 5 sends snapshots from that `RenderTarget` to the VLM.

**sensors** — `id`, `kind` (`LIDAR` | `IR` | `WEIGHT` | `TEMP` | `PRESENCE`), `zone`, `position`. In v1, these are scene props and status displays only and do not affect simulation.

**locations** — The only "location" dictionary recognized by the task system. Each entry has `id`, `kind` (`SHELF` | `PACKING` | `SORTING` | `INBOUND` | `OUTBOUND` | `CHARGING`), `zone`, `rack_id` (only for `SHELF`), `level_range`, `access_point`. **`TaskState.source` / `destination` may only use `id`s from here**; the simulation engine uses `access_point` as the A* target cell. In the example, each rack bay has one `SHELF` location on each side (`SHELF-A01` … `SHELF-A80`), giving 320 accessible shelf locations across 4 Zones, plus docks, stations, and charging for 333 entries total.

**obstacles** — Temporary obstacles: `id`, `rect` or `polygon`, `blocks_grid`. Empty in the base example; can be added dynamically during fault injection (e.g., dropped cargo), though dynamic obstacles should preferably use `TwinState.people` / `events` rather than mutating the layout.

**spawn.robots** — Initial `id`, `position`, `heading`, `battery` for 20 robots. Rebuilt from here on simulation `RESET`.

## Navigation Grid Generation Rules

The grid is determined by `size` and `grid.cell_size` (100×70 = 7,000 cells in the example). A cell is marked as an obstacle if and only if it intersects any `blocks_grid: true` rack/conveyor, any `restricted_areas`, or the warehouse outer walls. Walkways are not obstacles, but cells carry a `speed_factor` (0.8 m/s cap). This rule is implemented as a pure function `buildNavGrid(layout) → Uint8Array` in both frontend and backend, unit-tested against the same layout to ensure walls drawn in Map View match walls recognized by backend A*.

## Validation Rules (Must Check on Load)

All `id`s must be unique across the file; `locations[].access_point` must fall on walkable cells; `spawn.robots[].position` must fall on walkable cells and not overlap; every `zone` reference must exist in `zones`; `conveyors[].path` must have at least 2 points; racks must not exceed warehouse bounds. Recommended to implement as `validate_layout(layout)` returning an error list and run in CI on every layout file.

## Design Intent of the Example

The example intentionally mirrors the target UI layout: docks at the top, Zones A/B in the upper half, Zones C/D in the lower half, conveyors running across the center and turning toward Packing on the right (Conveyor #03), charging stations at bottom-left, and parking at bottom-center. Conveyor #03 is placed at the end of Zone D leading to `PACK-01` so that Demo 04 ("Conveyor #03 stopped") creates a real bottleneck at Packing rather than just changing a color.

To change dimensions or density, edit the parameters at the top of `gen_layout.py` (`W, D`, rows per Zone `n_rows`, bays per row) and regenerate.


## floors / lifts (Phase 8)

- `floors`: `[{id, name, elevation, footprint?}]` — Floor list; `elevation` is the top surface height of the slab (m), `footprint` is the polygon of the floor slab for Floor 2+ (outside of which no slab exists = obstacle).
- `lifts`: `[{id, cell:[c,r], floors:[…], ride_ticks}]` — Freight lifts; `cell` must be walkable on all floors it connects. Carries one robot at a time; `ride_ticks` is the transit duration.
- `columns`: `[[x, z], …]` — Mezzanine support column positions (standing on F1 floor, supporting F2 slab). F1 navgrid blocks a 0.9×0.9 m baseplate around each column as an obstacle; must not be placed on pickup/dropoff points, charging stations, parking slots, or lift queue/exit lines.
- `obstacles`: `[{id, kind:"PILLAR"|"CONVEYOR_EQUIP", rect:[x0,z0,x1,z1]}]` — Physical obstacles, blocked as a solid rectangle in F1 navgrid.
  - `PILLAR`: Structural building columns. Rendered in 3D (`WarehouseShell`) from this list rather than procedurally. Must not be placed on conveyors, aisles, or pickup/dropoff points.
  - `CONVEYOR_EQUIP` (round-9f): Footprint of conveyor endpoint equipment (infeed hoppers / receiving machines), ±1.5 m around each endpoint. 3D places `Fixtures` `endEquip` at conveyor path endpoints (visual), while this provides the matching grid block — both share a single source of truth from conveyor path endpoints (auto-derived and deduplicated by `gen_layout.py`). Robot paths thus maintain body clearance from machines and no longer clip.
- Conveyor layout (round-9f): Vertical belts (`CV03`/`CV04`) sit against the walls (`x=1.4` / `98.6`), blocking cells right up to the wall so narrow 1–2 cell wall-side alleys disappear and robots always use the inner 4–6 m lanes; horizontal belts (`CV01`/`CV02`) are shortened to `x` 10–46 / 54–90, leaving ~5 m crossings outside both end machines so cross-`z=35` traffic distributes across west (cols 3–7), center (central aisle cols 48–51), and east (cols 92–96) instead of funneling everything into the central aisle in front of the lift lobby.
- `racks` / `locations` / `zones` / `cameras` / `spawn.robots` may all carry `floor` (default `1`). Each floor has an independent navigation grid (see `navgrid`'s `floor` parameter).
