# REPORT_M2A — Milestone 2A Browser Smoke Wiring Report (Ugly Whitebox, Dumb UI Only)

**Status:** COMPLETE — READY FOR FULL SOURCE AUDIT (STOP GATE)
**Milestone:** M2A — Browser ES6 Modules + `fetch()` + Dumb UI Smoke Wiring
**Authoritative Spec:** [SPEC_LOCK_V4.md](https://docs.google.com/document/d/1lvgqmcyXyKyfg3fT3QjRGtlEzYkMOzjewSa4lTP99CM/edit) (`6/6 LOCKED`) & `PROJECT_RULES.md` (DUMB UI LAW)
**Task Brief:** [TASK_M2A](https://docs.google.com/document/d/1xiOO6Ih1p8i91RWbTyJYMD0HYftR_TLlL2ljgusFGjI/edit)
**Verification Summary:**
- **Browser Smoke Test (Headless Chrome via Playwright):** **100% PASS** — **0 `console.error`**, **0 `pageerror`**, live `fetch()` + `validateAllGameData()` + `GameEngine` boot, 3x `Make Noise` AP/noise updates, 4th-click Fail-Loudly core exception banner, and full closed-loop `End Turn` -> Turn 2 with complete `EventBus` trace.
- **M1 Regression Check (All 7 Suites):** **42 / 42 PASS (0 failed)**.
- **Dumb UI Compliance:** **0 game state variables** in `src/ui/`, **0 `node:*` references**, **0 `TODO|FIXME|mock|placeholder`**.

---

## 1. M2A Files Created (Strictly Scoped — Only 3 Files)

| File | Role | Dumb UI Law Compliance |
| --- | --- | --- |
| `src/ui/BrowserDataLoader.js` | Fetches all 15 Season 1 JSONs over HTTP via browser `fetch()` and validates via `validateAllGameData()` from `../core/DataValidator.js`. | Zero `node:*` imports; zero game state; fail-loudly on HTTP errors. |
| `index.html` | Minimal dark-mode (`#121212`) whitebox with `#status-readout`, `#btn-make-noise`, `#btn-next-turn`, `#error-banner`, and `#event-log`. | Zero external CDN frameworks; zero hardcoded game state; inline favicon prevents 404 console error. |
| `src/ui/app.js` | Boots `BrowserDataLoader` -> `new GameEngine({ gameData })`, starts Mission `00` with `['wanda','amy','josh','phil']`, activates `wanda`, subscribes reactively to all 68 `EventBus` events, and renders purely from `engine.getSnapshot()`. | Zero UI game state variables; mutates ONLY via `GameEngine` intents; catches and renders raw core errors in `#error-banner`. |

---

## 2. Static Audits

### Audit A: Zero `node:*` or Node `DataLoader` in `src/ui/`
```text
$ rg -n "node:|DataLoader" src/ui/
src/ui/app.js:13:import { BrowserDataLoader } from './BrowserDataLoader.js';
src/ui/app.js:74:    const gameData = await BrowserDataLoader.loadAllFromBrowser('./data');
src/ui/BrowserDataLoader.js:19:    throw new Error(`BrowserDataLoader: Failed to fetch "${url}" (HTTP ${response.status} ${response.statusText}).`);
src/ui/BrowserDataLoader.js:53:export const BrowserDataLoader = Object.freeze({
```
*(Matches ONLY the browser-safe `BrowserDataLoader` symbol — zero `node:*` or Node `DataLoader` references.)*

### Audit B: Zero `TODO|FIXME|mock|placeholder` in `src/ui/` and `index.html`
```text
$ rg -n "TODO|FIXME|mock|placeholder" src/ui/ index.html
ZERO MATCHES (EXIT 1)
```

---

## 3. Verbatim Headless Chrome Browser Smoke Test Output

```text
=== M2A Live Headless Browser Smoke Test (http://127.0.0.1:36017/index.html) ===

[1] INITIAL DOM READOUT:
Mission: 00 (Tutorial)
Turn: 1
Phase: STATE_02_PLAYERS_PHASE
Active Survivor: wanda
AP Remaining: 3
Current Zone: 1B:room_2
Zone Total Noise: 4
Noise Pool Remaining: 18/18
Alive Survivors: 4/4
Zombies on Board: 2
Exported Tiles Count: 2
[1] INITIAL ERROR BANNER: ''
[1] INITIAL EVENT COUNT: 6

[2] AFTER 3x CLICK #btn-make-noise:
Mission: 00 (Tutorial)
Turn: 1
Phase: STATE_02_PLAYERS_PHASE
Active Survivor: wanda
AP Remaining: 0
Current Zone: 1B:room_2
Zone Total Noise: 7
Noise Pool Remaining: 15/18
Alive Survivors: 4/4
Zombies on Board: 2
Exported Tiles Count: 2
[2] NEW EVENTBUS ENTRIES:
   [2026-12-27T11:58:41.146Z] survivor:ap_updated
   [2026-12-27T11:58:41.148Z] pool:noise_updated
   [2026-12-27T11:58:41.149Z] action:noise_made
   [2026-12-27T11:58:41.190Z] survivor:ap_updated
   [2026-12-27T11:58:41.191Z] pool:noise_updated
   [2026-12-27T11:58:41.192Z] action:noise_made
   [2026-12-27T11:58:41.239Z] survivor:ap_updated
   [2026-12-27T11:58:41.240Z] pool:noise_updated
   [2026-12-27T11:58:41.241Z] action:noise_made

[3] AFTER 4th CLICK #btn-make-noise (FAIL-LOUDLY AT 0 AP):
ERROR BANNER: StateMachine.spendSurvivorAp: Survivor "wanda" has insufficient AP (0 < 1).

[4] AFTER CLICK #btn-next-turn (TURN 2 FULL LOOP):
Mission: 00 (Tutorial)
Turn: 2
Phase: STATE_02_PLAYERS_PHASE
Active Survivor: wanda
AP Remaining: 3
Current Zone: 1B:room_2
Zone Total Noise: 4
Noise Pool Remaining: 18/18
Alive Survivors: 4/4
Zombies on Board: 2
Exported Tiles Count: 2
[4] TURN 2 ERROR BANNER: ''
[4] FULL PHASE TRANSITION EVENTBUS TRACE:
   [2026-12-27T11:58:41.340Z] survivor:activation_ended
   [2026-12-27T11:58:41.341Z] state:win_loss_checked
   [2026-12-27T11:58:41.342Z] survivor:activation_started
   [2026-12-27T11:58:41.343Z] survivor:activation_ended
   [2026-12-27T11:58:41.344Z] state:win_loss_checked
   [2026-12-27T11:58:41.344Z] survivor:activation_started
   [2026-12-27T11:58:41.345Z] survivor:activation_ended
   [2026-12-27T11:58:41.346Z] state:win_loss_checked
   [2026-12-27T11:58:41.347Z] survivor:activation_started
   [2026-12-27T11:58:41.348Z] survivor:activation_ended
   [2026-12-27T11:58:41.348Z] state:win_loss_checked
   [2026-12-27T11:58:41.350Z] state:win_loss_checked
   [2026-12-27T11:58:41.351Z] state:phase_changed
   [2026-12-27T11:58:41.352Z] zombie:act_1_started
   [2026-12-27T11:58:41.355Z] zombie:moved
   [2026-12-27T11:58:41.357Z] zombie:moved
   [2026-12-27T11:58:41.358Z] zombie:act_1_completed
   [2026-12-27T11:58:41.359Z] state:win_loss_checked
   [2026-12-27T11:58:41.359Z] state:phase_changed
   [2026-12-27T11:58:41.360Z] zombie:runner_act_2_started
   [2026-12-27T11:58:41.361Z] zombie:runner_act_2_completed
   [2026-12-27T11:58:41.362Z] state:win_loss_checked
   [2026-12-27T11:58:41.363Z] state:phase_changed
   [2026-12-27T11:58:41.364Z] zombie:spawn_started
   [2026-12-27T11:58:41.365Z] zombie:card_drawn
   [2026-12-27T11:58:41.366Z] zombie:spawn_completed
   [2026-12-27T11:58:41.367Z] state:win_loss_checked
   [2026-12-27T11:58:41.368Z] state:phase_changed
   [2026-12-27T11:58:41.369Z] end_phase:noise_cleared
   [2026-12-27T11:58:41.370Z] pool:noise_updated
   [2026-12-27T11:58:41.371Z] end_phase:weapons_auto_reloaded
   [2026-12-27T11:58:41.372Z] turn:ended
   [2026-12-27T11:58:41.373Z] state:win_loss_checked
   [2026-12-27T11:58:41.374Z] state:phase_changed
   [2026-12-27T11:58:41.375Z] turn:started
   [2026-12-27T11:58:41.376Z] state:phase_changed
   [2026-12-27T11:58:41.378Z] survivor:activation_started

[5] BROWSER CONSOLE ERRORS: []
[5] BROWSER PAGE ERRORS: []

=== M2A BROWSER SMOKE TEST: ALL CHECKS PASSED (0 CONSOLE ERRORS, 0 PAGE ERRORS) ===
```

---

## 4. M1 Regression Check (All 7 Core Suites: 42 / 42 PASS)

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
