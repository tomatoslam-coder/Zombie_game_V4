# REPORT_M2A_MAP_INSPECTOR — Visual Map, Zone, Cross-Tile Stitching & LOS Verification Report

**Status:** COMPLETE — READY FOR VISUAL SIGN-OFF (STOP GATE)
**Milestone:** M2A Map Inspector (Pre-M2B Visual Audit)
**Authoritative Spec:** [SPEC_LOCK_V4.md](https://docs.google.com/document/d/1lvgqmcyXyKyfg3fT3QjRGtlEzYkMOzjewSa4lTP99CM/edit) (`6/6 LOCKED`, `HOOK-01`, `ADJ-05`, `HOOK-06`)
**Task Brief:** [TASK_M2A_MAP_INSPECTOR](https://docs.google.com/document/d/100zAKITm_XdJQosGRwyVhA5y1D1BRJY8qc2HG4dTA8k/edit)
**Verification Summary:**
- **Tile Assets Imported (`assets/tiles/`):** **18 / 18 official Season 1 tiles** (`1B.jpg, 1C.jpg, 2B.jpg, 2C.jpg, 3B.jpg, 3C.jpg, 4B.jpg, 4C.jpg, 4D.jpg, 4E.jpg, 5B.jpg, 5C.jpg, 5D.jpg, 5E.jpg, 5F.jpg, 6B.jpg, 6C.jpg, 7B.jpg`), zero expansion tiles.
- **Sealed M1 Core Integrity:** **0 modifications** to `src/core/`; all 7 M1 suites pass **42 / 42 (0 failed)**.
- **11-Mission Headless Chrome Browser Audit (`00`–`10`):** **11 / 11 PASS** — **0 `console.error`**, **0 `pageerror`**, 100% tile `<img>` loaded (`complete === true && naturalWidth > 0`), live door toggle dynamically updates Movable & LOS zones.
- **4 High-Resolution Visual Previews Captured & Uploaded:** `M00_inspector.png`, `M01_inspector.png`, `M06_inspector.png`, `M08_inspector.png` inside `AG_Handoff/MAP_INSPECTOR_PREVIEW`.

---

## 1. Files Created (Strictly Scoped — 2 Diagnostic Files + 18 S1 Tiles)

- `map_inspector.html` (uploaded to `AG_Handoff/CODE_AUDIT_M2A_MAP/map_inspector.html.txt`)
- `src/ui/map_inspector.js` (uploaded to `AG_Handoff/CODE_AUDIT_M2A_MAP/map_inspector.js.txt`)
- `assets/tiles/*.jpg` (18 official Season 1 tile artwork files: `1B.jpg` through `7B.jpg`)

---

## 2. 11-Mission Browser Audit Table (`Mission 00` – `Mission 10`)

| Mission ID | Mission Name | Tiles Loaded | Total Zones | Merged Cross-Tile Streets | Buildings | Doors | Cross-Tile Openings |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `00` | Tutorial | 2/2 | 14 | 3 | 2 | 2 | 0 |
| `01` | City Blocks | 9/9 | 47 | 21 | 7 | 10 | 3 |
| `02` | Y-Zone | 9/9 | 47 | 15 | 4 | 10 | 9 |
| `03` | The 24hrs Race of Zombicity | 9/9 | 48 | 14 | 3 | 10 | 10 |
| `04` | Drive-By Shooting | 8/8 | 44 | 13 | 4 | 10 | 8 |
| `05` | Big W | 9/9 | 49 | 19 | 6 | 11 | 5 |
| `06` | The Escape | 6/6 | 37 | 9 | 3 | 6 | 8 |
| `07` | Grindhouse | 4/4 | 24 | 5 | 2 | 4 | 4 |
| `08` | Zombie Police | 6/6 | 31 | 13 | 5 | 6 | 2 |
| `09` | Might Makes Right | 4/4 | 24 | 9 | 4 | 4 | 0 |
| `10` | Small Town | 4/4 | 25 | 9 | 4 | 6 | 0 |

---

## 3. Visual Screenshot Checklist (`AG_Handoff/MAP_INSPECTOR_PREVIEW`)

| Screenshot | What It Verifies |
| --- | --- |
| `M00_inspector.png` | Mission 00 Tutorial (`2B` 180° + `1B` 0°): 3 merged crosswalk street zones, `1B:street_nw+2B:street_ne` selected showing cardinal `N`/`E` Movable & LOS `d=1`/`d=2` (zero diagonal leakage), closed exterior doors. |
| `M01_inspector.png` | Mission 01 City Blocks (3×3): 9/9 tiles loaded, 21 merged cross-tile street zones (including 4-tile intersections), 7 buildings, 3 `X-OPEN` cross-tile building openings, 10 doors, 4 clockwise spawns. |
| `M06_inspector.png` | Mission 06 The Escape: pre-opened green `O` doors (`7B:room_1`, `5D:room_1`), selecting `2C:street_e+7B:street_w` proves LOS penetrates exactly 1 room deep into `7B:room_1` (`E · d=1`), plus 8 `X-OPEN` cross-tile passages in `bldg_01`. |
| `M08_inspector.png` | Mission 08 Zombie Police: **BLUE** halo door on `bldg_01` (`2C:room_2`) and **GREEN** halo door on `bldg_02` (`7B:room_1`) rendered directly from `door.color_lock` & `door.world_pos`. |

---

## 4. Static Audits

### Zero `node:*` or Node `DataLoader` in `src/ui/`
```text
$ rg -n "node:|DataLoader" src/ui/
src/ui/BrowserDataLoader.js:19:    throw new Error(`BrowserDataLoader: Failed to fetch "${url}" (HTTP ${response.status} ${response.statusText}).`);
src/ui/BrowserDataLoader.js:53:export const BrowserDataLoader = Object.freeze({
src/ui/map_inspector.js:18:import { BrowserDataLoader } from './BrowserDataLoader.js';
src/ui/map_inspector.js:936:    loadedGameData = await BrowserDataLoader.loadAllFromBrowser('./data');
src/ui/app.js:13:import { BrowserDataLoader } from './BrowserDataLoader.js';
src/ui/app.js:74:    const gameData = await BrowserDataLoader.loadAllFromBrowser('./data');
```

### Zero `TODO|FIXME|mock|placeholder` in `src/ui/` and `map_inspector.html`
```text
$ rg -n "TODO|FIXME|mock|placeholder" src/ui/ map_inspector.html
ZERO MATCHES (EXIT 1)
```

---

## 5. Verbatim 11-Mission Headless Chrome Audit Stdout

```text
=== M2A Map Inspector: 11-Mission Headless Chrome Audit (http://127.0.0.1:34631/map_inspector.html) ===

{"mission_id": "00", "name": "Tutorial", "tiles_expected": 2, "tiles_loaded": 2, "total_zones": 14, "merged_cross_tile_streets": 3, "buildings": 2, "doors": 2, "cross_tile_openings": 0, "selected_zone_id": null}
{"mission_id": "01", "name": "City Blocks", "tiles_expected": 9, "tiles_loaded": 9, "total_zones": 47, "merged_cross_tile_streets": 21, "buildings": 7, "doors": 10, "cross_tile_openings": 3, "selected_zone_id": null}
{"mission_id": "02", "name": "Y-Zone", "tiles_expected": 9, "tiles_loaded": 9, "total_zones": 47, "merged_cross_tile_streets": 15, "buildings": 4, "doors": 10, "cross_tile_openings": 9, "selected_zone_id": null}
{"mission_id": "03", "name": "The 24hrs Race of Zombicity", "tiles_expected": 9, "tiles_loaded": 9, "total_zones": 48, "merged_cross_tile_streets": 14, "buildings": 3, "doors": 10, "cross_tile_openings": 10, "selected_zone_id": null}
{"mission_id": "04", "name": "Drive-By Shooting", "tiles_expected": 8, "tiles_loaded": 8, "total_zones": 44, "merged_cross_tile_streets": 13, "buildings": 4, "doors": 10, "cross_tile_openings": 8, "selected_zone_id": null}
{"mission_id": "05", "name": "Big W", "tiles_expected": 9, "tiles_loaded": 9, "total_zones": 49, "merged_cross_tile_streets": 19, "buildings": 6, "doors": 11, "cross_tile_openings": 5, "selected_zone_id": null}
{"mission_id": "06", "name": "The Escape", "tiles_expected": 6, "tiles_loaded": 6, "total_zones": 37, "merged_cross_tile_streets": 9, "buildings": 3, "doors": 6, "cross_tile_openings": 8, "selected_zone_id": null}
{"mission_id": "07", "name": "Grindhouse", "tiles_expected": 4, "tiles_loaded": 4, "total_zones": 24, "merged_cross_tile_streets": 5, "buildings": 2, "doors": 4, "cross_tile_openings": 4, "selected_zone_id": null}
{"mission_id": "08", "name": "Zombie Police", "tiles_expected": 6, "tiles_loaded": 6, "total_zones": 31, "merged_cross_tile_streets": 13, "buildings": 5, "doors": 6, "cross_tile_openings": 2, "selected_zone_id": null}
{"mission_id": "09", "name": "Might Makes Right", "tiles_expected": 4, "tiles_loaded": 4, "total_zones": 24, "merged_cross_tile_streets": 9, "buildings": 4, "doors": 4, "cross_tile_openings": 0, "selected_zone_id": null}
{"mission_id": "10", "name": "Small Town", "tiles_expected": 4, "tiles_loaded": 4, "total_zones": 25, "merged_cross_tile_streets": 9, "buildings": 4, "doors": 6, "cross_tile_openings": 0, "selected_zone_id": null}

[Interactive Door Toggle Check on M00 (1B:street_se <-> 1B:room_3 via door_00_02)]:
  Movable BEFORE open: ['N: 1B:street_e']
  Movable AFTER  open: ['N: 1B:street_e', 'W: 1B:room_3']
  LOS     BEFORE open: ['d=1 (N): 1B:street_e', 'd=2 (N): 1B:street_ne+2B:street_nw']
  LOS     AFTER  open: ['d=1 (W): 1B:room_3', 'd=1 (N): 1B:street_e', 'd=2 (N): 1B:street_ne+2B:street_nw']

[Captured] M00_inspector.png (origin=1B:street_nw+2B:street_ne)
[Captured] M01_inspector.png (Mission 01 full 3x3 overview)
[Captured] M06_inspector.png (origin=2C:street_e+7B:street_w, LOS penetrates pre-opened 7B:room_1: ['d=1 (S): 1B:street_nw+2C:street_se+5D:street_nw+7B:street_sw', 'd=1 (N): 2C:street_ne+7B:street_nw', 'd=1 (E): 7B:room_1', 'd=2 (S): 1B:street_n+5D:street_w', 'd=3 (S): 1B:street_ne+5D:street_sw'])
[Captured] M08_inspector.png (Mission 08 Blue & Green color-locked doors)

CONSOLE_ERRORS=[]
PAGE_ERRORS=[]

=== 11-MISSION MAP INSPECTOR AUDIT: 100% PASS (0 CONSOLE ERRORS, 0 PAGE ERRORS) ===
```

---

## 6. M1 Sealed Core Regression Check (All 7 Suites: 42 / 42 PASS)

### Suite 1 — M1A Core Loop (7/7 PASS)

```text
$ node tests/m1a_core_loop.test.js
=== Zombicide V4 Milestone 1A: Headless Core Loop Verification ===
[PASS] T1.1 STATE_00_SETUP initializes 2-survivor ADJ-07 gear, pools (40/16/8/1, noise 18), and auto-transitions to STATE_01_TURN_START (turn 1)
[PASS] T1.2 STATE_00_SETUP accepts up to 6 survivors and rejects invalid counts (1 or 7), non-zero first_player_index, and diagonal edges (ADJ-05)
[PASS] T2.1 Full closed turn cycle increments turn_number to 2, resets AP/flags, clears non-permanent noise, preserves permanent noise, auto-reloads weapons, and emits EventBus events at every transition
[PASS] T3.1 interrupt_stack pauses on PENDING_INPUT (ADJ-02 & ADJ-03), blocks phase advancement, and resumes LIFO to exact interrupted state
[PASS] T4.1 CHECK_WIN_LOSS halts immediately into STATE_99_GAME_OVER (LOSS) when alive survivors reach 0, and recomputes team_max_danger_level on death
[PASS] T4.2 CHECK_WIN_LOSS halts immediately into STATE_99_GAME_OVER (WIN) when all mission objectives are completed
[PASS] T5.1 Fail-Loudly: Unregistered EventBus events and illegal state skips throw explicit Errors
=== SUMMARY: 7 passed, 0 failed ===
```

### Suite 2 — M1B HOOK-01 Topology, LOS & Noise (4/4 PASS)

```text
$ node tests/m1b_hook01.test.js
=== Zombicide V4 Milestone 1B: HOOK-01 Topology, LOS & Noise Verification ===
[PASS] T1.1 Q2 Indoor LOS (Room A -> Room B -> Room C), Street-to-Building (open vs closed door), Building-to-Street symmetry, and Diagonal/Corner rejection
[PASS] T2.1 Movement Connectivity: closed door blocks movement, opening door enables movement, diagonal zones are unreachable
[PASS] T3.1 Q4 Noise (dual-wield max 1 token, noise stays in origin zone, survivor self-noise) + separate open_door vs combat weapon noise flags
[PASS] T3.2 ADJ-06 18-Token Physical Pool Cap (2 permanent + 16 normal), survivor self-noise bypasses pool, and STATE_04_END_PHASE clears normal while preserving permanent
=== SUMMARY: 4 passed, 0 failed ===
```

### Suite 3 — M1C DataLoader + HOOK-02 Players Phase (6/6 PASS)

```text
$ node tests/m1c_hook02.test.js
=== Zombicide V4 Milestone 1C: DataLoader + HOOK-02 Players' Phase Verification ===
[PASS] T1.1 DataLoader validates all imported JSON counts (62 equipment, 6 official + 4 custom survivors, 42 spawn, 18 tiles, 11 missions) and confirms ruleset_s1.json is absent
[PASS] T2.1 Q1 Move Drag Penalty (2 Walkers -> 3 AP succeeds with 0 AP left; 3 Walkers -> rejected required:4 available:3) + ADJ-17 Slippery vs non-Slippery forced stop
[PASS] T3.1 Q3 Search 1x/turn limit (even with free search), free self-reorganize, Q10 unloaded sawed_off_shotgun trade persistence, dual reload, and reshuffle exclusions
[PASS] T4.1 Q9 0-AP Crafting: glass_bottle + gasoline -> molotov (0 AP) and rifle + scope -> sniper_rifle (0 AP) with instant free equip + Wounded lock
[PASS] T5.1 ADJ-08 & ADJ-09 Car Rules: Pimpmobile search consumes searched_this_turn, Police Car Aaahh!! interrupt, in-car blocks SEARCH/TRADE/OBJECTIVE/DOOR, allows CHANGE_SEATS/DRIVE/GET_OUT
[PASS] T6.1 Mission 00 Door Open: Pan rejected; Fire Axe succeeds (+1 noise, building.is_revealed=true, INT_BUILDING_SPAWN); Crowbar succeeds (+0 noise); re-open never re-spawns
=== SUMMARY: 6 passed, 0 failed ===
```

### Suite 4 — M1D HOOK-03 Combat, Car Attack & XP (6/6 PASS)

```text
$ node tests/m1d_hook03.test.js
=== Zombicide V4 Milestone 1D: HOOK-03 Combat, Car Attack & XP Verification ===
[PASS] T1.1 Q6 Ranged Priority (5 dmg-1 hits: Ned dies, 2 Walkers die, Fatty absorbs 1 hit, Runner untouched) + Melee 2-dmg kills Fatty freely without harming Ned
[PASS] T2.1 Q7 Damage Threshold & Overflow: 3 hits of 1-dmg Pistol cannot kill Fatty (0 kills); 1 hit of 2-dmg Fire Axe kills only 1 Walker (excess damage wasted)
[PASS] T3.1 ADJ-10 Same-Tier Allocation: 1 ranged hit into 2 friendly survivors AND 1 ranged hit into 2 Walkers both pause on PENDING_INPUT and resume cleanly
[PASS] T4.1 Q8 Instant Yellow Level-Up (+1 AP same turn, team_max=YELLOW), Orange 2-choose-1 skill, ADJ-12 >43 XP stays RED, and team_max drops back to BLUE on Ned death
[PASS] T5.1 Q9 & ADJ-11 Molotov & Goalie Mask: Goalie Mask blocks 1 normal wound, CANNOT block Molotov; Molotov kills Abomination (+5 XP, pool return) + ally and discards Molotov
[PASS] T6.1 Q14 Car Attack (Step-by-Step ADJ-09): Origin rolls 3 dice (Josh + 2 Walkers; Phil/Amy inside safe), Next rolls 3 dice (Fatty absorbs protecting 2 Runners), Phil gets Walker XP
=== SUMMARY: 6 passed, 0 failed ===
```

### Suite 5 — M1E HOOK-04 Zombie AI, Splitting & Spawning (5/5 PASS)

```text
$ node tests/m1e_hook04.test.js
=== Zombicide V4 Milestone 1E: HOOK-04 Zombie AI, Splitting & Spawning Verification ===
[PASS] T1.1 Q5 & ADJ-02/ADJ-13: 2 Walkers attack 2 survivors -> PENDING_INPUT wound allocation, mandatory equipment snatch even with empty slots, 2nd wound triggers INT_SURVIVOR_DEATH
[PASS] T2.1 Q11 Pathfinding: Case A (LOS 3 zones away beats corner 4 noise) & Case B (open detour beats closed door; all-closed fallback stops at closed door)
[PASS] T3.1 Q12 Splitting & ADJ-03 Abomination: 3W + 1F split evenly to 2W+1F per path (NO Fatty escorts); Abomination NEVER splits and pauses on ABOMINATION_SPLIT_CHOICE
[PASS] T4.1 Q13 Feeding Frenzy & Runner Act 2: All 6 zombies spend Act 1 attacking (remaining 4 do NOT move); in STATE_03B_RUNNER_ACT_2 both Runners move 1 zone
[PASS] T5.1 ADJ-04 & ADJ-15 Spawning: Fatty+2W, 2nd Abom->1F+2W, Walker pool exhaustion -> INT_EXTRA_ACTIVATION, Manhole occupied-tiles only, and ADJ-15 deferred card discard on reshuffle
=== SUMMARY: 5 passed, 0 failed ===
```

### Suite 6 — M1F HOOK-05 Skills, Mission 00–10 Assembler & GameEngine Facade (7/7 PASS)

```text
$ node tests/m1f_hook05_integration.test.js
=== Zombicide V4 Milestone 1F: HOOK-05 Skills, Mission 00-10 Assembler & GameEngine Facade ===
[PASS] T1.1 Skill Registry Completeness: 35 official S1 skills & 0 unregistered across all 6 official survivors
[PASS] T2.1 ADJ-16 Born Leader: gifts +1 AP to unactivated teammate, rejects already-activated teammate, no carry-over
[PASS] T2.2 Tough & Medic: Ned ignores 1st zombie wound and takes 2nd; Amy heals 1 wound for 0 AP
[PASS] T2.3 Loud & Ninja: Loud adds virtual noise without consuming 18-token pool; Ninja suppresses self & action noise to 0
[PASS] T2.4 Trick shot, Hoard (4 reserve slots), Matching Set! & 2 cocktails are better than 1
[PASS] T3.1 Mission 00–10 Assembly Check: All 11 missions assemble cleanly with 0 topology errors and 0 diagonal edges
[PASS] T4.1 End-to-End Mission 00 Full Turn via GameEngine Facade (Turn 1 -> Search -> Open Door -> Move -> Attack -> Zombies -> Turn 2)
=== SUMMARY: 7 passed, 0 failed ===
```

### Suite 7 — M1F Patch Global Audit Verification (7/7 PASS)

```text
$ node tests/m1f_patch_audit.test.js
=== Zombicide V4 TASK_M1F_PATCH: 7-Point Global Audit Fix Verification ===
[PASS] P1.1 Blocker #1: Zero node:* or DataLoader imports across all runtime src/core/ files + browser-safe validateAllGameData()
[PASS] P2.1 Blocker #2: MissionAssembler & GameEngine.getSnapshot().mission_meta export layout_tiles, zone_geometry, and door world_pos
[PASS] P3.1 Bug #3: StateMachine.killSurvivor() excludes pan, molotov, evil_twins, ma_shotgun, wounded from equipment_discard
[PASS] P4.1 Bug #4: Optional objectives (required_for_win=false) do not trigger WIN and takeObjective honors obj.xp_reward (incl. 0 XP)
[PASS] P5.1 Bug #5: Mission 08 color-locked Blue/Green doors block openDoor until matching colored objective is taken
[PASS] P6.1 Bug #6: Lone survivor with "Is that all you've got?" pauses on IS_THAT_ALL_NEGATE_CHOICE (discard item vs SKIP)
[PASS] P7.1 Bug #7 (ADJ-04): Aaahh!! with 0 Walkers in miniature_pool triggers INT_EXTRA_ACTIVATION and activates on-board Walkers
=== SUMMARY: 7 passed, 0 failed ===
```
