# REPORT_M1F_PATCH — Global 12-File Audit Fixes (Pre-UI Seal)

**Status:** COMPLETE — READY FOR FINAL M1 SEAL (STOP GATE)
**Milestone:** M1F Patch — All 7 Global Audit Blockers & Rule-Edge Fixes
**Authoritative Spec:** [SPEC_LOCK_V4.md](https://docs.google.com/document/d/1lvgqmcyXyKyfg3fT3QjRGtlEzYkMOzjewSa4lTP99CM/edit) (`6/6 LOCKED`, `ADJ-01` through `ADJ-19`)
**Task Brief:** [TASK_M1F_PATCH](https://docs.google.com/document/d/1ZO06RNdwO2LQKhgLEHF9PurbFDvt2s_WIu98oLjVYu8/edit)
**Code Audit Folder:** [CODE_AUDIT_M1F](https://drive.google.com/drive/folders/1JXO62JgDtzUMNnS2O-WGXxuB6QPPcmKM) (all 13 `src/core/*.js.txt` files updated)
**Verification Summary:** **42 / 42 PASS (0 failed)** across all 7 suites (`m1a` through `m1f_patch_audit`), **0 `node:*` imports** in all 12 runtime core files (only `DataLoader.js` uses `node:*`), **0 DOM/browser references** in `src/core/`, **0 UI files** created.

---

## 1. Summary of All 7 Audit Fixes

| # | Audit Issue | Files Modified / Created | Resolution |
| --- | --- | --- | --- |
| **1** | **Blocker #1: Browser Compatibility (Eliminate `node:fs` from Runtime Core)** | Created `src/core/DataValidator.js`; updated `DataLoader.js`, `GameEngine.js`, `MissionAssembler.js`, `ActionEngine.js`, `CombatEngine.js`, `ZombieEngine.js` | Extracted all pure validators, `EXPECTED_COUNTS`, `buildSearchEquipmentDeck`, and `validateAllGameData()` into browser-safe `DataValidator.js`. Kept `DataLoader.js` strictly as the Node.js CLI wrapper. Removed all `DataLoader` imports from runtime core; `GameEngine` now requires validated `gameData`. |
| **2** | **Blocker #2: Export Read-Only Map Geometry for Dumb UI** | `src/core/MissionAssembler.js`, `src/core/GameEngine.js` | Exported `layout_tiles` (`{ tile_id, col, row, rotation_deg, image_file }`), `zone_geometry` (`logical_zone_id -> { world_center, world_bbox, sub_zones }`), and door `world_pos` midpoints on `assembleMissionMap()` and `GameEngine.getSnapshot().mission_meta`. |
| **3** | **Bug #3: `StateMachine.killSurvivor()` Excluded Discard Cards** | `src/core/StateMachine.js` | Filtered dead survivor discards against `EQUIPMENT_RESHUFFLE_EXCLUDED_IDS` so `pan`, `molotov`, `evil_twins`, `ma_shotgun`, and `wounded` never enter `equipment_discard`. |
| **4** | **Bug #4: Optional Objectives (`required_for_win: false`) & Objective XP Reward** | `src/core/GameState.js`, `src/core/StateMachine.js`, `src/core/ActionEngine.js` | Preserved `required_for_win` and `xp_reward` on `state.mission.objectives`. `StateMachine.checkWinLoss()` checks only `required_for_win !== false`. `ActionEngine.takeObjective()` defaults XP to `obj.xp_reward ?? 5` (supporting 0 XP on M02 Med Cabinet). |
| **5** | **Bug #5: Color-Locked Doors (`edge.color_lock`)** | `src/core/GameState.js`, `src/core/MissionAssembler.js`, `src/core/ActionEngine.js` | Added `unlocked_door_colors: []` to `state.mission` and preserved `unlocks_door_color` on objectives. `ActionEngine.openDoor()` rejects locked color doors until the matching objective is collected via `takeObjective()`. |
| **6** | **Bug #6: Lone Survivor `Is that all you've got?` Prompt** | `src/core/StateMachine.js`, `src/core/ZombieEngine.js`, `src/core/GameEngine.js` | Added `PENDING_INPUT_TYPES.IS_THAT_ALL_NEGATE_CHOICE` (`['SKIP', ...nonWoundSlotKeys]`) in `ZombieEngine._stepAttackZone()` after `Tough` check so even a lone survivor can choose to discard 1 equipment card to negate a wound or choose `'SKIP'`; routed through `GameEngine.resolvePendingInput()`. |
| **7** | **Bug #7: `Aaahh!!` Walker Pool Exhaustion (`ADJ-04`)** | `src/core/ActionEngine.js`, `src/core/ZombieEngine.js`, `src/core/GameEngine.js` | Added `ZombieEngine.triggerExtraActivation()` and wired `ActionEngine.setExtraActivationHandler()` in `GameEngine`. When `Aaahh!!` hits `miniature_pool.walker === 0` (`shortage > 0`), `INT_EXTRA_ACTIVATION` for `walker` (`AAAHH_POOL_EXHAUSTED`) triggers immediately and activates all on-board Walkers. |

---

## 2. Updated Repository File Tree (13 Core Files, Zero UI Confirmed)

```text
zombicide-v4-html5/
├── PROJECT_RULES.md
├── package.json
├── data/
│   ├── equipment_s1.json
│   ├── spawn_s1.json
│   ├── survivors_s1.json
│   ├── zombicide_s1_tiles.json
│   └── missions/
│       └── mission_s1_m00.json .. mission_s1_m10.json (11 missions)
├── docs/
│   └── handoff/
│       ├── REPORT_M1C.md
│       ├── REPORT_M1D.md
│       ├── REPORT_M1E.md
│       ├── REPORT_M1F.md
│       └── REPORT_M1F_PATCH.md
├── src/
│   └── core/
│       ├── ActionEngine.js
│       ├── CombatEngine.js
│       ├── DataLoader.js          (Node.js CLI wrapper ONLY)
│       ├── DataValidator.js       (NEW — 100% browser-safe validator)
│       ├── EventBus.js
│       ├── GameEngine.js
│       ├── GameState.js
│       ├── MissionAssembler.js
│       ├── NoiseEngine.js
│       ├── SkillEngine.js
│       ├── StateMachine.js
│       ├── TopologyEngine.js
│       └── ZombieEngine.js
└── tests/
    ├── m1a_core_loop.test.js
    ├── m1b_hook01.test.js
    ├── m1c_hook02.test.js
    ├── m1d_hook03.test.js
    ├── m1e_hook04.test.js
    ├── m1f_hook05_integration.test.js
    └── m1f_patch_audit.test.js
```

---

## 3. Static Audits (Zero `node:*` in Runtime Core + Zero DOM)

```text
$ rg -n "node:|DataLoader" src/core/
src/core/MissionAssembler.js:147: * @param {object} tilesData Output of `DataLoader.loadTiles()` (containing `.tiles` map)
src/core/MissionAssembler.js:682: * @param {object} options.gameData Validated gameData bundle (from `DataLoader.loadAll()` or `validateAllGameData()`)
src/core/MissionAssembler.js:692:      'MissionAssembler.buildMissionSetupConfig: Validated gameData is required (pass DataLoader.loadAll() in Node or validateAllGameData() in Browser).'
src/core/MissionAssembler.js:822:   * @param {object} gameData Validated gameData bundle (from `DataLoader.loadAll()` or `validateAllGameData()`)
src/core/MissionAssembler.js:827:        'MissionAssembler: Validated gameData is required (pass DataLoader.loadAll() in Node or validateAllGameData() in Browser).'
src/core/DataValidator.js:4: * 100% pure ES6 JavaScript — ZERO `node:*` imports, ZERO DOM/browser imports.
src/core/DataValidator.js:5: * Works identically in Node.js (via DataLoader.js) and in Chrome / iPad Safari
src/core/GameEngine.js:62:   * @param {object} options.gameData Validated gameData bundle (from `DataLoader.loadAll()` in Node or `validateAllGameData()` in Browser)
src/core/GameEngine.js:69:        'GameEngine: Validated gameData is required (pass DataLoader.loadAll() in Node or fetch() + validateAllGameData() in Browser).'
src/core/DataLoader.js:2: * Zombicide V4 — Node.js Filesystem DataLoader Wrapper (CLI / Test Harness Only)
src/core/DataLoader.js:13:import fs from 'node:fs';
src/core/DataLoader.js:14:import path from 'node:path';
src/core/DataLoader.js:15:import { fileURLToPath } from 'node:url';
src/core/DataLoader.js:52:      `DataLoader: Forbidden file "${baseName}". ruleset_s1.json is excluded; SPEC_LOCK_V4.md is the sole rules authority.`
src/core/DataLoader.js:56:    throw new Error(`DataLoader: Required data file not found: "${filePath}".`);
src/core/DataLoader.js:62:    throw new Error(`DataLoader: Invalid JSON in "${filePath}": ${err.message}`);
src/core/DataLoader.js:66:export class DataLoader {
src/core/DataLoader.js:79:      throw new Error(`DataLoader: Data directory does not exist: "${this.dataDir}".`);
src/core/DataLoader.js:85:        `DataLoader: Forbidden legacy file "${forbidden}" found in "${this.dataDir}". Remove it immediately.`
src/core/DataLoader.js:124:        throw new Error(`DataLoader: Duplicate mission_id "${m.mission_id}".`);
src/core/DataLoader.js:131:        `DataLoader: Expected ${EXPECTED_COUNTS.MISSIONS} missions (m00-m10), found ${missions.length}.`
```

```text
$ rg -n "\b(window|document|HTMLElement|HTMLCanvasElement|localStorage|sessionStorage|querySelector|getElementById)\b" src/core/
ZERO DOM/BROWSER REFERENCES IN src/core/ (EXIT 1 = 0 matches)
```

---

## 4. Verbatim Node.js Terminal Output (ALL SEVEN SUITES: 42/42 PASS)

### Suite 7 — TASK_M1F_PATCH 7-Point Audit Verification (7/7 PASS)

```text
$ node tests/m1f_patch_audit.test.js
=== Zombicide V4 TASK_M1F_PATCH: 7-Point Global Audit Fix Verification ===

  [Blocker #1 Browser-Safety Audit]: {
  total_core_files: 13,
  runtime_browser_safe_files: [
    'ActionEngine.js',
    'CombatEngine.js',
    'DataValidator.js',
    'EventBus.js',
    'GameEngine.js',
    'GameState.js',
    'MissionAssembler.js',
    'NoiseEngine.js',
    'SkillEngine.js',
    'StateMachine.js',
    'TopologyEngine.js',
    'ZombieEngine.js'
  ],
  node_import_violations: [],
  dataloader_import_violations: [],
  browser_bundle_counts: {
    equipment_cards: 62,
    equipment_types: 26,
    official_survivors: 6,
    custom_survivor_slots: 4,
    zombie_cards: 42,
    tiles: 18,
    missions: 11
  },
  m00_booted_turn: 1,
  m00_booted_phase: 'STATE_02_PLAYERS_PHASE'
}
[PASS] P1.1 Blocker #1: Zero node:* or DataLoader imports across all runtime src/core/ files + browser-safe validateAllGameData()

  [Blocker #2 M00 Exported Map Geometry]: {
  layout_tiles: [
    {
      tile_id: '2B',
      col: 0,
      row: 0,
      rotation_deg: 180,
      image_file: '2B.jpg'
    },
    {
      tile_id: '1B',
      col: 0,
      row: 1,
      rotation_deg: 0,
      image_file: '1B.jpg'
    }
  ],
  merged_street_sample: {
    zone_id: '1B:street_n+2B:street_n',
    world_center: [ 0.501, 0.998 ],
    world_bbox: [ 0.304, 0.692, 0.7, 1.3 ],
    sub_zones: [ [Object], [Object] ]
  },
  doors_with_world_pos: [
    {
      id: 'door_00_01',
      from: '2B:room_2',
      to: '1B:street_n+2B:street_n',
      direction: 'S',
      is_open: false,
      color_lock: null,
      world_pos: [Array]
    },
    {
      id: 'door_00_02',
      from: '1B:room_3',
      to: '1B:street_se',
      direction: 'E',
      is_open: false,
      color_lock: null,
      world_pos: [Array]
    }
  ]
}
[PASS] P2.1 Blocker #2: MissionAssembler & GameEngine.getSnapshot().mission_meta export layout_tiles, zone_geometry, and door world_pos

  [Bug #3 killSurvivor Discard Filter]: {
  victim_held_before_death: [ 'pan', 'molotov', 'evil_twins', 'ma_shotgun', 'pistol', 'wounded' ],
  equipment_discard_after_death: [ 'pistol' ]
}
[PASS] P3.1 Bug #3: StateMachine.killSurvivor() excludes pan, molotov, evil_twins, ma_shotgun, wounded from equipment_discard

  [Bug #4 Objective required_for_win & xp_reward]: {
  optional_objective_result: {
    xp_gained: 0,
    amy_xp: 0,
    phase_still_active: 'STATE_02_PLAYERS_PHASE',
    game_over: null
  },
  required_objective_result: {
    xp_gained: 5,
    amy_xp: 5,
    game_over: {
      outcome: 'WIN',
      reason: 'ALL_OBJECTIVES_COMPLETED',
      turn_number: 1
    }
  }
}
[PASS] P4.1 Bug #4: Optional objectives (required_for_win=false) do not trigger WIN and takeObjective honors obj.xp_reward (incl. 0 XP)

  [Bug #5 Mission 08 Color-Locked Doors]: {
  blue_door: '2C:room_2<->2C:street_n+7B:street_w (color_lock=blue)',
  blue_blocked_before_key: 'ActionEngine.openDoor: Door between "2C:street_n+7B:street_w" and "2C:room_2" is locked by color "blue" (collect matching objective first).',
  unlocked_colors_after_obj_blue: [ 'blue' ],
  blue_door_opened_after_key: '2C:street_n+7B:street_w->2C:room_2',
  green_still_locked: 'ActionEngine.openDoor: Door between "4B:street_e+7B:street_e" and "7B:room_1" is locked by color "green" (collect matching objective first).'
}
[PASS] P5.1 Bug #5: Mission 08 color-locked Blue/Green doors block openDoor until matching colored objective is taken

  [Bug #6 Lone Survivor Is that all you've got?]: {
  pause1_prompt: 'IS_THAT_ALL_NEGATE_CHOICE',
  pause1_choices: [ 'SKIP', 'hand:0', 'hand:1' ],
  after_negate_wounds: 0,
  pause2_prompt: 'IS_THAT_ALL_NEGATE_CHOICE',
  pause3_after_skip_prompt: 'EQUIPMENT_DISCARD_ON_WOUND',
  final_status: 'RESOLVED',
  ned_final_wounds: 1,
  ned_alive: true,
  equipment_discard: [ 'pistol', 'fire_axe' ]
}
[PASS] P6.1 Bug #6: Lone survivor with "Is that all you've got?" pauses on IS_THAT_ALL_NEGATE_CHOICE (discard item vs SKIP)

  [Bug #7 Aaahh!! Pool Exhaustion -> INT_EXTRA_ACTIVATION]: {
  walker_pool_remaining: 0,
  aaahh_interrupt: {
    interrupt_id: 'int_1',
    spawned_zombie_id: null,
    miniature_shortage: 1,
    extra_activation_status: 'RESOLVED',
    extra_activation_moves: [ [Object], [Object] ]
  },
  extra_activation_events: [
    {
      interrupt_id: 'int_2',
      zombie_type: 'walker',
      reason: 'AAAHH_POOL_EXHAUSTED',
      actions_count: 1
    }
  ],
  walker_1_moved_from: '2B:street_e',
  walker_1_moved_to: '1B:street_nw+2B:street_ne'
}
[PASS] P7.1 Bug #7 (ADJ-04): Aaahh!! with 0 Walkers in miniature_pool triggers INT_EXTRA_ACTIVATION and activates on-board Walkers

=== SUMMARY: 7 passed, 0 failed ===
```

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

  [Q2 Indoor] visibleFrom(ROOM_A, door closed): [ 'ROOM_A(d=0)', 'ROOM_B(d=1)' ]
  [Q2 Indoor] hasLOS(ROOM_A, ROOM_B) = true, hasLOS(ROOM_A, ROOM_C) = false
  [Q2 Street, Door CLOSED] visibleFrom(S0): [ 'S0(d=0,dir=null)', 'S1(d=1,dir=N)', 'S_CORNER(d=1,dir=E)' ]
  [Q2 Street, Door CLOSED] hasLOS(S0, ROOM_A) = false
  [Q2 Street, Door OPEN] visibleFrom(S0): [
  'S0(d=0,dir=null)',
  'S1(d=1,dir=N)',
  'ROOM_A(d=2,dir=N)',
  'S_CORNER(d=1,dir=E)'
]
  [Q2 Street, Door OPEN] hasLOS(S0, ROOM_A) = true (dist=2), hasLOS(S0, ROOM_B) = false
  [Q2 Symmetry] hasLOS(ROOM_A, S0) = true, hasLOS(ROOM_B, S1) = false
  [ADJ-05 Diagonal/Corner] hasLOS(S0, S_EAST)=false, hasLOS(S0, ROOM_DIAG)=false, hasLOS(ROOM_A, ROOM_DIAG)=false, hasLOS(S1, S_CORNER)=false
  [NODE_H1_01 Multi-tile] getZoneTiles(S1): [ '1B', '2B' ] | getZonesOnTile(2B): [ 'S1', 'S_EAST', 'S_CORNER', 'ROOM_DIAG' ]
[PASS] T1.1 Q2 Indoor LOS (Room A -> Room B -> Room C), Street-to-Building (open vs closed door), Building-to-Street symmetry, and Diagonal/Corner rejection

  [Move, Door CLOSED] getAdjacentMovableZones(S1): [ 'S_EAST', 'S0' ]
  [Move, Door CLOSED] canMoveBetween(S1, ROOM_A)=false, canMoveBetween(S0, S_EAST)=false, canMoveBetween(ROOM_A, ROOM_DIAG)=false
  [Move, Door OPEN]   getAdjacentMovableZones(S1): [ 'ROOM_A', 'S_EAST', 'S0' ]
  [Move, Door OPEN]   canMoveBetween(S1, ROOM_A)=true, canMoveBetween(ROOM_A, S1)=true
[PASS] T2.1 Movement Connectivity: closed door blocks movement, opening door enables movement, diagonal zones are unreachable

  [Q4 Shot1 Single] added: 1 | [Q4 Shot2 Dual-Wield] added: 1
  [Q4 Zone A (S0) after Amy moves]: {
  zone_id: 'S0',
  noise_tokens: 2,
  permanent_noise_tokens: 0,
  virtual_noise_tokens: 0,
  alive_survivors: 0,
  silent_ninja_survivors: 0,
  total_noise: 2
}
  [Q4 Zone B (S1) with Amy inside]: {
  zone_id: 'S1',
  noise_tokens: 0,
  permanent_noise_tokens: 0,
  virtual_noise_tokens: 0,
  alive_survivors: 1,
  silent_ninja_survivors: 0,
  total_noise: 1
}
  [Q4 Loudest Zones]: { max_noise: 2, zone_ids: [ 'S0' ] }
  [Weapon Flags] FireAxe(COMBAT)=+0, FireAxe(OPEN_DOOR)=+1, Crowbar(OPEN_DOOR)=+0
[PASS] T3.1 Q4 Noise (dual-wield max 1 token, noise stays in origin zone, survivor self-noise) + separate open_door vs combat weapon noise flags

  [ADJ-06 Initial (2 permanent)]: {
  pool_max: 18,
  normal_on_board: 0,
  permanent_on_board: 2,
  total_physical_on_board: 2,
  pool_remaining: 16
}
  [ADJ-06 After +16 normal on S0]: {
  zone_id: 'S0',
  requested: 16,
  added: 16,
  capped: false,
  zone_noise_tokens: 16,
  zone_total_noise: 17,
  total_physical_on_board: 18,
  remaining_pool: 0,
  pool_max: 18
}
  [ADJ-06 Overflow Attempt (+1 on S1)]: {
  zone_id: 'S1',
  requested: 1,
  added: 0,
  capped: true,
  zone_noise_tokens: 0,
  zone_total_noise: 0,
  total_physical_on_board: 18,
  remaining_pool: 0,
  pool_max: 18
}
  [ADJ-06 Pool Status at Cap]: {
  pool_max: 18,
  normal_on_board: 16,
  permanent_on_board: 2,
  total_physical_on_board: 18,
  pool_remaining: 0
}
  [ADJ-06 Zone S0 (16 normal + Amy self-noise)]: {
  zone_id: 'S0',
  noise_tokens: 16,
  permanent_noise_tokens: 0,
  virtual_noise_tokens: 0,
  alive_survivors: 1,
  silent_ninja_survivors: 0,
  total_noise: 17
}
  [STATE_04_END_PHASE Pool Status]: {
  pool_max: 18,
  normal_on_board: 0,
  permanent_on_board: 2,
  total_physical_on_board: 2,
  pool_remaining: 16
}
  [STATE_04_END_PHASE S_EAST (permanent intact)]: {
  zone_id: 'S_EAST',
  noise_tokens: 0,
  permanent_noise_tokens: 2,
  virtual_noise_tokens: 0,
  alive_survivors: 0,
  silent_ninja_survivors: 0,
  total_noise: 2
}
  [STATE_04_END_PHASE S0 (normal cleared, Amy self-noise intact)]: {
  zone_id: 'S0',
  noise_tokens: 0,
  permanent_noise_tokens: 0,
  virtual_noise_tokens: 0,
  alive_survivors: 1,
  silent_ninja_survivors: 0,
  total_noise: 1
}
[PASS] T3.2 ADJ-06 18-Token Physical Pool Cap (2 permanent + 16 normal), survivor self-noise bypasses pool, and STATE_04_END_PHASE clears normal while preserving permanent

=== SUMMARY: 4 passed, 0 failed ===
```

### Suite 3 — M1C DataLoader + HOOK-02 Players Phase (6/6 PASS)

```text
$ node tests/m1c_hook02.test.js
=== Zombicide V4 Milestone 1C: DataLoader + HOOK-02 Players' Phase Verification ===

  [DataLoader Counts]: {
  equipment_cards: 62,
  equipment_types: 26,
  official_survivors: 6,
  custom_survivor_slots: 4,
  zombie_cards: 42,
  tiles: 18,
  missions: 11
}
  [DataLoader Data Directory Entries]: [
  'equipment_s1.json',
  'missions',
  'spawn_s1.json',
  'survivors_s1.json',
  'zombicide_s1_tiles.json'
]
  [DataLoader ruleset_s1.json present?]: false
  [DataLoader Search Deck Size (in_search_deck=true)]: 55
  [DataLoader Pimpmobile IDs in Catalog]: [ 'evil_twins', 'ma_shotgun' ]
  [ADJ-19 Custom Survivor Slots]: [
  'custom_survivor_01 (SLOT_01)',
  'custom_survivor_02 (SLOT_02)',
  'custom_survivor_03 (SLOT_03)',
  'custom_survivor_04 (SLOT_04)'
]
  [Loaded Mission IDs]: [
  '00:Tutorial',
  '01:City Blocks',
  '02:Y-Zone',
  '03:The 24hrs Race of Zombicity',
  '04:Drive-By Shooting',
  '05:Big W',
  '06:The Escape',
  '07:Grindhouse',
  '08:Zombie Police',
  '09:Might Makes Right',
  '10:Small Town'
]
[PASS] T1.1 DataLoader validates all imported JSON counts (62 equipment, 6 official + 4 custom survivors, 42 spawn, 18 tiles, 11 missions) and confirms ruleset_s1.json is absent

  [Q1 Leave 2 Walkers (Blue 3 AP)]: {
  from: 'STREET_1',
  to: 'STREET_2',
  zombies_in_start: 2,
  ap_cost: 3,
  ap_remaining: 0
}
  [Q1 Leave 3 Walkers (Blue 3 AP) Rejection]: ActionEngine.move: Insufficient AP for "wanda" to leave "STREET_1" with 3 zombie(s) (required: 4, available: 3).
  [ADJ-17 Josh (Slippery) leaves 3 Walkers]: { ap_cost: 1, ap_remaining: 2, to: 'STREET_2' }
  [ADJ-17 Wanda 2-zone move into zombie on STREET_2]: {
  path_traversed: [ 'STREET_2' ],
  to_zone: 'STREET_2',
  stopped_by_zombies: true
}
[PASS] T2.1 Q1 Move Drag Penalty (2 Walkers -> 3 AP succeeds with 0 AP left; 3 Walkers -> rejected required:4 available:3) + ADJ-17 Slippery vs non-Slippery forced stop

  [Q3 1st Search (Ned free search + reserve Flashlight)]: {
  ap_cost: 0,
  ap_remaining: 3,
  searched_this_turn: true,
  drawn: [ 'katana(hand)', 'pistol(reserve)' ]
}
  [Q3 2nd Search Rejection]: ActionEngine.search (ADJ-08): Survivor "ned" has already searched this turn (max 1 search per turn, including car and free searches).
  [Q3 Free Self-Reorganize after Search]: {
  ap_cost: 0,
  ap_remaining: 3,
  hands: [ 'sawed_off_shotgun', 'katana' ],
  reserve: [ 'flashlight', 'pistol' ]
}
  [Q10 Trade unloaded sawed_off_shotgun Ned -> Phil]: {
  ap_cost: 1,
  ned_ap_remaining: 2,
  phil_received: {
    card_id: 'sawed_off_shotgun',
    is_wound: false,
    requires_reload: true,
    is_loaded: false,
    active_in_bag: false
  }
}
  [Q10 Fire Unloaded Sawed-Off Rejection]: ActionEngine.declareCombat (Q10): Weapon "sawed_off_shotgun" is unloaded and must be RELOADed before firing.
  [NODE_H2_07 Dual Sawed-Off Reload (1 AP)]: {
  survivor_id: 'phil',
  reloaded_weapons: [ 'sawed_off_shotgun', 'sawed_off_shotgun' ],
  ap_cost: 1,
  ap_remaining: 2
}
  [NODE_H2_02 Reshuffle Exclusion Draw]: { drawn: [ 'machete' ], remaining_deck: [] }
[PASS] T3.1 Q3 Search 1x/turn limit (even with free search), free self-reorganize, Q10 unloaded sawed_off_shotgun trade persistence, dual reload, and reshuffle exclusions

  [Q9 Craft Molotov]: { ap_cost: 0, equipped_in: 'hand', output: 'molotov', ap_remaining: 3 }
  [Q9 Craft Sniper Rifle]: {
  ap_cost: 0,
  equipped_in: 'hand',
  output: 'sniper_rifle',
  ap_remaining: 3
}
  [Q9 Phil Hand Slots]: [ 'molotov', 'sniper_rifle' ]
[PASS] T4.1 Q9 0-AP Crafting: glass_bottle + gasoline -> molotov (0 AP) and rifle + scope -> sniper_rifle (0 AP) with instant free equip + Wounded lock

  [ADJ-08 Pimpmobile Search]: {
  source: 'PIMPMOBILE',
  searched_this_turn: true,
  drawn: [ 'evil_twins' ],
  remaining_pimpmobile_pool: [ 'ma_shotgun' ],
  car_searched_flag: true
}
  [ADJ-09 In-Car Blocked Actions]: {
  SEARCH: 'ActionEngine.SEARCH (ADJ-09): Action "SEARCH" is FORBIDDEN while inside car "pimp_1". Allowed in-car actions: [GET_OUT, CHANGE_SEATS, DRIVE_A_CAR, MELEE_COMBAT, RANGED_COMBAT, DO_NOTHING].',
  REORGANIZE_AND_TRADE: 'ActionEngine.REORGANIZE_AND_TRADE (ADJ-09): Action "REORGANIZE_AND_TRADE" is FORBIDDEN while inside car "pimp_1". Allowed in-car actions: [GET_OUT, CHANGE_SEATS, DRIVE_A_CAR, MELEE_COMBAT, RANGED_COMBAT, DO_NOTHING].',
  TAKE_OBJECTIVE: 'ActionEngine.TAKE_OBJECTIVE (ADJ-09): Action "TAKE_OBJECTIVE" is FORBIDDEN while inside car "pimp_1". Allowed in-car actions: [GET_OUT, CHANGE_SEATS, DRIVE_A_CAR, MELEE_COMBAT, RANGED_COMBAT, DO_NOTHING].',
  OPEN_DOOR: 'ActionEngine.OPEN_DOOR (ADJ-09): Action "OPEN_DOOR" is FORBIDDEN while inside car "pimp_1". Allowed in-car actions: [GET_OUT, CHANGE_SEATS, DRIVE_A_CAR, MELEE_COMBAT, RANGED_COMBAT, DO_NOTHING].'
}
  [ADJ-09 Drive Car 2 Zones]: {
  from: 'STREET_1',
  to: 'STREET_3',
  zones_step_by_step: [ 'STREET_1', 'STREET_2', 'STREET_3' ],
  emitted_zone_steps: [ '0:STREET_1', '1:STREET_2', '2:STREET_3' ]
}
  [ADJ-09 In-Car Allowed Actions]: {
  change_seats: 'DRIVER -> PASSENGER',
  get_out_in_car_id: null,
  get_out_zone: 'STREET_3'
}
  [Q19 Police Car Search -> Aaahh!! Interrupt]: {
  discarded_non_weapons: [ 'canned_food' ],
  drawn_weapons: [],
  aaahh_interrupt: {
    interrupt_id: 'int_1',
    spawned_zombie_id: 'walker_aaahh_1_1',
    miniature_shortage: 0,
    extra_activation: null
  },
  interrupt_stack_top: 'INT_AAAHH_SPAWN',
  walkers_in_street_1: 1
}
[PASS] T5.1 ADJ-08 & ADJ-09 Car Rules: Pimpmobile search consumes searched_this_turn, Police Car Aaahh!! interrupt, in-car blocks SEARCH/TRADE/OBJECTIVE/DOOR, allows CHANGE_SEATS/DRIVE/GET_OUT

  [M00 Door Open with Pan Rejection]: ActionEngine.openDoor (NODE_H2_03): Survivor "wanda" has no equipped hand weapon with can_open_door=true.
  [M00 Door Open with Fire Axe]: {
  weapon: 'fire_axe',
  noise_added: 1,
  zone_noise_tokens: 1,
  zone_total_noise: 2,
  building_is_revealed: true,
  interrupt_stack_top: 'INT_BUILDING_SPAWN'
}
  [NODE_H2_03 Re-open already revealed building]: {
  building_revealed: null,
  interrupt_pushed: null,
  interrupt_stack_depth: 0
}
  [M00 Door Open with Crowbar]: {
  weapon: 'crowbar',
  noise_added: 0,
  zone_noise_tokens_unchanged: true,
  building_is_revealed: true,
  interrupt_pushed: 'int_2'
}
[PASS] T6.1 Mission 00 Door Open: Pan rejected; Fire Axe succeeds (+1 noise, building.is_revealed=true, INT_BUILDING_SPAWN); Crowbar succeeds (+0 noise); re-open never re-spawns

=== SUMMARY: 6 passed, 0 failed ===
```

### Suite 4 — M1D HOOK-03 Combat, Car Attack & XP (6/6 PASS)

```text
$ node tests/m1d_hook03.test.js
=== Zombicide V4 Milestone 1D: HOOK-03 Combat, Car Attack & XP Verification ===

  [Q6 Ranged 5x dmg-1 hits]: {
  total_dice: 6,
  rolls: [ 5, 5, 6, 5, 6, 1 ],
  hits: 5,
  noise_added_dual_wield: 1,
  ned_alive: false,
  kills: [ 'w1:walker', 'w2:walker' ],
  absorbed_hits: [ { zombie_id: 'f1', zombie_type: 'fatty', damage: 1, required: 2 } ],
  remaining_zombies: [ 'f1:fatty', 'r1:runner' ],
  walker_pool_before_after: [ 38, 40 ],
  phil_xp: 2
}
  [Q6 Melee 2-dmg Free Target (Fatty) with Ned in zone]: {
  rolls: [ 4 ],
  hits: 1,
  kills: [ 'f1:fatty' ],
  ned_alive: true,
  ned_wounds: 0,
  remaining_zombies: [ 'w1:walker', 'r1:runner' ]
}
[PASS] T1.1 Q6 Ranged Priority (5 dmg-1 hits: Ned dies, 2 Walkers die, Fatty absorbs 1 hit, Runner untouched) + Melee 2-dmg kills Fatty freely without harming Ned

  [Q7 3x dmg-1 Pistol Hits vs Fatty]: {
  total_dice: 4,
  hits: 3,
  damage_per_hit: 1,
  kills: 0,
  absorbed_hits_count: 3,
  fatty_still_alive: true
}
  [Q7 1x dmg-2 Fire Axe Hit vs 2 Walkers]: {
  hits: 1,
  damage_per_hit: 2,
  kills: [ 'w1' ],
  remaining_walkers: [ 'w2' ]
}
[PASS] T2.1 Q7 Damage Threshold & Overflow: 3 hits of 1-dmg Pistol cannot kill Fatty (0 kills); 1 hit of 2-dmg Fire Axe kills only 1 Walker (excess damage wasted)

  [ADJ-10 Pause on 2 Survivors]: {
  status: 'PENDING_INPUT',
  prompt_type: 'RANGED_TARGET_PRIORITY_TIE',
  tier: 'SURVIVORS',
  allowed_choices: [ 'ned', 'josh' ]
}
  [ADJ-10 Resumed after choosing josh]: {
  status: 'RESOLVED',
  pending_input_now: null,
  ned_wounds: 0,
  josh_wounds: 1
}
  [ADJ-10 Pause on 2 Walkers]: {
  status: 'PENDING_INPUT',
  tier: 'WALKERS',
  allowed_choices: [ 'w1', 'w2' ]
}
  [ADJ-10 Resumed after choosing w2]: { status: 'RESOLVED', kills: [ 'w2' ], remaining_walkers: [ 'w1' ] }
[PASS] T3.1 ADJ-10 Same-Tier Allocation: 1 ranged hit into 2 friendly survivors AND 1 ranged hit into 2 Walkers both pause on PENDING_INPUT and resume cleanly

  [Q8 Ned crosses 7 XP (5 -> 7)]: {
  ap_before_attack: 3,
  ap_after_attack_with_yellow_bonus: 3,
  ned_xp: 7,
  ned_danger_level: 'YELLOW',
  team_max_danger_level: 'YELLOW',
  levels_crossed: [ 'YELLOW' ]
}
  [NODE_H3_05 Orange Level-Up Prompt (19 XP)]: {
  ned_xp: 19,
  danger_level: 'ORANGE',
  prompt_type: 'LEVEL_UP_SKILL_CHOICE',
  allowed_choices: [ 'plus_1_die_ranged', 'plus_1_free_combat_action' ]
}
  [NODE_H3_05 Orange Skill Selected]: {
  selected: 'plus_1_free_combat_action',
  ned_free_combat_now: 1,
  interrupt_stack_depth: 0
}
  [ADJ-12 Overflow >43 XP (ultrared_enabled=false)]: {
  ned_xp: 53,
  ned_danger_level: 'RED',
  levels_crossed: [],
  team_max_danger_level: 'RED'
}
  [Q8 After Ned Dies]: { ned_alive: false, team_max_danger_level: 'BLUE' }
[PASS] T4.1 Q8 Instant Yellow Level-Up (+1 AP same turn, team_max=YELLOW), Orange 2-choose-1 skill, ADJ-12 >43 XP stays RED, and team_max drops back to BLUE on Ned death

  [ADJ-11 Goalie Mask vs Normal Wound]: {
  negated_by_goalie_mask: true,
  amy_wounds: 0,
  amy_alive: true,
  goalie_mask_in_discard: true
}
  [Q9 & ADJ-11 Molotov Detonation]: {
  dice_rolled: 0,
  kills: [ 'abom_1:abomination(+5xp)' ],
  ned_alive: false,
  phil_xp: 5,
  abomination_pool_restored: 1,
  phil_hand_after_discard: [],
  molotov_in_discard_pile: false
}
[PASS] T5.1 Q9 & ADJ-11 Molotov & Goalie Mask: Goalie Mask blocks 1 normal wound, CANNOT block Molotov; Molotov kills Abomination (+5 XP, pool return) + ally and discards Molotov

  [Q14 Drive Summary]: { ap_cost: 1, zones_step_by_step: [ 'STREET_1', 'STREET_2' ] }
  [Q14 Step 0 Origin (STREET_1) Car Attack]: {
  zone: 'STREET_1',
  dice_rolled: 3,
  rolls: [ 5, 6, 4 ],
  hits: 3,
  phil_wounds_alive: [ 0, true ],
  amy_wounds_alive: [ 0, true ],
  josh_alive: false,
  kills: [ 'w1:walker' ],
  xp_awarded_to_driver_phil: 1
}
  [Q14 Step 1 Next (STREET_2) Car Attack]: {
  zone: 'STREET_2',
  dice_rolled: 3,
  rolls: [ 4, 5, 6 ],
  hits: 3,
  kills: 0,
  absorbed_by_fatty: 3,
  remaining_zombies_street_2: [ 'f1:fatty', 'r1:runner', 'r2:runner' ],
  driver_phil_total_xp: 1
}
[PASS] T6.1 Q14 Car Attack (Step-by-Step ADJ-09): Origin rolls 3 dice (Josh + 2 Walkers; Phil/Amy inside safe), Next rolls 3 dice (Fatty absorbs protecting 2 Runners), Phil gets Walker XP

=== SUMMARY: 6 passed, 0 failed ===
```

### Suite 5 — M1E HOOK-04 Zombie AI, Splitting & Spawning (5/5 PASS)

```text
$ node tests/m1e_hook04.test.js
=== Zombicide V4 Milestone 1E: HOOK-04 Zombie AI, Splitting & Spawning Verification ===

  [ADJ-02 Pause #1 Wound Allocation]: {
  status: 'PENDING_INPUT',
  prompt_type: 'WOUND_ALLOCATION',
  wounds_remaining: 2,
  allowed_choices: [ 'amy', 'phil' ]
}
  [ADJ-13 Pause Equipment Snatch (3 empty reserve slots still forces discard)]: {
  status: 'PENDING_INPUT',
  prompt_type: 'EQUIPMENT_DISCARD_ON_WOUND',
  survivor_id: 'amy',
  cards: [
    {
      slot_key: 'hand:0',
      slot_area: 'hand',
      slot_index: 0,
      card_id: 'pistol'
    },
    {
      slot_key: 'hand:1',
      slot_area: 'hand',
      slot_index: 1,
      card_id: 'fire_axe'
    }
  ],
  empty_reserve_slots: 3
}
  [ADJ-13 After Snatching pistol -> Pause #2 Wound Allocation]: {
  amy_wounds_count: 1,
  amy_hands: [ 'fire_axe' ],
  amy_reserve: [ 'wounded' ],
  equipment_discard: [ 'pistol' ],
  next_prompt: 'WOUND_ALLOCATION'
}
  [Q5 2nd Wound -> INT_SURVIVOR_DEATH]: {
  status: 'RESOLVED',
  amy_alive: false,
  amy_wounds: 2,
  phil_alive_wounds: [ true, 0 ],
  death_interrupt_pushed: 1,
  equipment_discard: [ 'pistol', 'fire_axe' ]
}
[PASS] T1.1 Q5 & ADJ-02/ADJ-13: 2 Walkers attack 2 survivors -> PENDING_INPUT wound allocation, mandatory equipment snatch even with empty slots, 2nd wound triggers INT_SURVIVOR_DEATH

  [Q11 Case A (LOS 3 away vs Corner 4 Noise)]: {
  target_reason: 'LOS',
  target_zones: [ 'S3' ],
  next_step_zones: [ 'S1' ],
  walker_final_zone: 'S1'
}
  [Q11 Case B1 (Longer Open Detour beats Closed Door)]: {
  assumed_doors_open: false,
  distance: 3,
  next_step_zones: [ 'S1' ],
  walker_moved_to: 'S1'
}
  [Q11 Case B2 (All Paths Blocked -> Assumed-Open Shortest Path, Stops at Closed Door)]: {
  assumed_doors_open: true,
  distance: 1,
  next_step_zones: [ 'ROOM_T' ],
  walker_stopped_at: 'S0',
  move_log: {
    from_zone: 'S0',
    to_zone: 'S0',
    intended_next_zone: 'ROOM_T',
    blocked_by_closed_door: true,
    zombie_ids: [ 'w_detour' ],
    target_reason: 'NOISE',
    activation_label: 'ACT_1'
  }
}
[PASS] T2.1 Q11 Pathfinding: Case A (LOS 3 zones away beats corner 4 noise) & Case B (open detour beats closed door; all-closed fallback stops at closed door)

  [Q12 & ADJ-03 Abomination Pause]: {
  status: 'PENDING_INPUT',
  prompt_type: 'ABOMINATION_SPLIT_CHOICE',
  zombie_id: 'abom1',
  allowed_choices: [ 'Z_NORTH', 'Z_SOUTH' ]
}
  [Q12 Split Results]: {
  status: 'RESOLVED',
  Z_NORTH: { walker: 2, fatty: 1, abomination: 0 },
  Z_SOUTH: { walker: 2, fatty: 1, abomination: 1 },
  pool_before: { walker: 37, runner: 16, fatty: 7, abomination: 0 },
  pool_after: { walker: 36, runner: 16, fatty: 6, abomination: 0 }
}
[PASS] T3.1 Q12 Splitting & ADJ-03 Abomination: 3W + 1F split evenly to 2W+1F per path (NO Fatty escorts); Abomination NEVER splits and pauses on ABOMINATION_SPLIT_CHOICE

  [Q13 After STATE_03A_ZOMBIE_ACT_1 (Feeding Frenzy)]: {
  status: 'RESOLVED',
  amy_alive: false,
  zombies_still_in_S1: [ 'w1', 'w2', 'w3', 'f1', 'r1', 'r2' ],
  zombies_in_S2: []
}
  [Q13 After STATE_03B_RUNNER_ACT_2]: {
  status: 'RESOLVED',
  zombies_in_S1: [ 'w1', 'w2', 'w3', 'f1' ],
  runners_moved_to_S2: [ 'r1', 'r2' ]
}
[PASS] T4.1 Q13 Feeding Frenzy & Runner Act 2: All 6 zombies spend Act 1 attacking (remaining 4 do NOT move); in STATE_03B_RUNNER_ACT_2 both Runners move 1 zone

  [Q15 Manhole Spawn (Survivors on multi-tile 1B+2B; tile 3B empty)]: {
  Z_SPAWN_count: 0,
  Z_MH_1B_1manhole: 2,
  Z_MH_2B_2manholes: 4,
  Z_MH_3B_EMPTY_unoccupied_tile: 0,
  card_41_in_discard: true
}
  [NODE_H4_04 Fatty Escorts & 2nd Abomination Replacement]: {
  after_1_fatty: { walker: 2, fatty: 1, abomination: 0 },
  after_1st_and_2nd_abomination: { walker: 4, fatty: 2, abomination: 1 },
  abomination_pool: 0
}
  [ADJ-04 Pool Exhaustion + ADJ-15 Deferred Discard on Reshuffle]: {
  status: 'RESOLVED',
  reshuffles_triggered: 1,
  extra_activations: [
    {
      interrupt_id: 'int_1',
      zombie_type: 'walker',
      reason: 'SPAWN_POOL_EXHAUSTED',
      actions_count: 1
    }
  ],
  walker_pool_now: 0,
  discard_DURING_extra_activation_resolution: [],
  discard_AFTER_resolution_complete: [ 28 ]
}
[PASS] T5.1 ADJ-04 & ADJ-15 Spawning: Fatty+2W, 2nd Abom->1F+2W, Walker pool exhaustion -> INT_EXTRA_ACTIVATION, Manhole occupied-tiles only, and ADJ-15 deferred card discard on reshuffle

=== SUMMARY: 5 passed, 0 failed ===
```

### Suite 6 — M1F HOOK-05 Skills, Mission 00–10 Assembler & GameEngine Facade (7/7 PASS)

```text
$ node tests/m1f_hook05_integration.test.js
=== Zombicide V4 Milestone 1F: HOOK-05 Skills, Mission 00-10 Assembler & GameEngine Facade ===

  [HOOK-05 Skill Registry Audit]: {
  total_registered_skills: 35,
  by_category: {
    ACTION_MOVEMENT: 9,
    COMBAT_REROLL: 15,
    SEARCH_EQUIPMENT: 6,
    DEFENSE_HEALING_NOISE: 5
  },
  validated_official_survivors: 6,
  total_skill_references: 42,
  unregistered: []
}
[PASS] T1.1 Skill Registry Completeness: 35 official S1 skills & 0 unregistered across all 6 official survivors

  [ADJ-16 Born Leader Verification]: {
  rejected_already_activated_amy: 'SkillEngine.useBornLeader (ADJ-16): Recipient "amy" has already activated this turn. Born leader bonus is wasted/rejected and never carries over to next turn.',
  gifted_to_unactivated_wanda_ap: 4,
  wanda_turn2_ap_no_carryover: 3,
  wanda_turn2_bonus_ap: 0
}
[PASS] T2.1 ADJ-16 Born Leader: gifts +1 AP to unactivated teammate, rejects already-activated teammate, no carry-over

  [Tough in STATE_03A_ZOMBIE_ACT_1 (2 Walkers vs Ned)]: {
  status: 'RESOLVED',
  attacks_log: [
    {
      zone_id: 'S1',
      target_survivor_id: 'ned',
      ignored_by_tough: true,
      negated_by_goalie_mask: false,
      killed: false,
      activation_label: 'ACT_1'
    },
    {
      zone_id: 'S1',
      target_survivor_id: 'ned',
      negated_by_goalie_mask: false,
      snatched_card_id: null,
      wounds_count: 1,
      killed: false,
      activation_label: 'ACT_1'
    }
  ],
  ned_wounds_count: 1,
  ned_alive: true,
  tough_used_this_zombie_phase: true
}
  [Medic Free Heal (Amy heals Ned in S1)]: {
  healRes: {
    skill_id: 'medic',
    survivor_id: 'amy',
    target_survivor_id: 'ned',
    wounds_count_after: 0,
    wound_card_removed: true,
    ap_cost: 0
  },
  ned_wounds_after: 0,
  ned_reserve_slots: [],
  amy_ap_remaining: 3
}
[PASS] T2.2 Tough & Medic: Ned ignores 1st zombie wound and takes 2nd; Amy heals 1 wound for 0 AP

  [Loud Skill with 0 Physical Pool Remaining]: {
  pool_remaining_before: 0,
  s1_noise_before: 19,
  loud_result: {
    skill_id: 'loud',
    survivor_id: 'loud_guy',
    zone_id: 'S1',
    virtual_noise_added: 2,
    zone_virtual_noise_tokens: 2,
    physical_pool_remaining: 0,
    ap_cost: 0
  },
  pool_remaining_after: 0,
  total_physical_tokens: 18,
  s1_noise_after: 21
}
  [Ninja Silent Mode Verification]: {
  s2_noise_before_ninja: 1,
  s2_noise_with_ninja_on: 0,
  pistol_shot_noise_added_while_ninja: 0,
  s2_noise_after_pistol_shot: 0
}
[PASS] T2.3 Loud & Ninja: Loud adds virtual noise without consuming 18-token pool; Ninja suppresses self & action noise to 0

  [Hoard + 2 Cocktails + Matching Set! + Trick Shot]: {
  hoard_reserve_cap: 4,
  non_hoard_reserve_cap: 3,
  molotovs_crafted: 2,
  matching_set_hands_after_search: [ 'pistol', 'pistol' ],
  trick_shot_target_zones: [ 'S_N', 'S_S' ],
  trick_shot_ap_cost: 1,
  trick_shot_noise_added: 1,
  trick_shot_kills: [ 'w_north@S_N', 'w_south@S_S' ]
}
[PASS] T2.4 Trick shot, Hoard (4 reserve slots), Matching Set! & 2 cocktails are better than 1

  [All 11 Season 1 Missions Assembled & Validated]:
    {"mission_id":"00","name":"Tutorial","zone_count":14,"edge_count":15,"door_count":2,"spawn_zone_count":1,"diagonals":0}
    {"mission_id":"01","name":"City Blocks","zone_count":47,"edge_count":56,"door_count":10,"spawn_zone_count":4,"diagonals":0}
    {"mission_id":"02","name":"Y-Zone","zone_count":47,"edge_count":66,"door_count":10,"spawn_zone_count":4,"diagonals":0}
    {"mission_id":"03","name":"The 24hrs Race of Zombicity","zone_count":48,"edge_count":68,"door_count":10,"spawn_zone_count":4,"diagonals":0}
    {"mission_id":"04","name":"Drive-By Shooting","zone_count":44,"edge_count":62,"door_count":10,"spawn_zone_count":4,"diagonals":0}
    {"mission_id":"05","name":"Big W","zone_count":49,"edge_count":61,"door_count":11,"spawn_zone_count":4,"diagonals":0}
    {"mission_id":"06","name":"The Escape","zone_count":37,"edge_count":50,"door_count":6,"spawn_zone_count":4,"diagonals":0}
    {"mission_id":"07","name":"Grindhouse","zone_count":24,"edge_count":32,"door_count":4,"spawn_zone_count":2,"diagonals":0}
    {"mission_id":"08","name":"Zombie Police","zone_count":31,"edge_count":38,"door_count":6,"spawn_zone_count":4,"diagonals":0}
    {"mission_id":"09","name":"Might Makes Right","zone_count":24,"edge_count":27,"door_count":4,"spawn_zone_count":3,"diagonals":0}
    {"mission_id":"10","name":"Small Town","zone_count":25,"edge_count":28,"door_count":6,"spawn_zone_count":4,"diagonals":0}
[PASS] T3.1 Mission 00–10 Assembly Check: All 11 missions assemble cleanly with 0 topology errors and 0 diagonal edges

  [M00 Initial Snapshot Verification]: {
  mission_id: '00',
  turn_number: 1,
  current_phase: 'STATE_02_PLAYERS_PHASE',
  player_start_zone: '1B:room_2',
  starting_hands: {
    wanda: [ 'pan' ],
    amy: [ 'pan' ],
    josh: [ 'pan' ],
    phil: [ 'pan', 'pistol' ]
  },
  zombie_deck_count: 5,
  initial_zombies: [ 'init_walker_1@2B:street_e', 'init_walker_2@1B:street_e' ],
  miniature_pool_walker: 38
}
  [M00 Turn 1 Execution & Turn 2 Snapshot Summary]: {
  top_stack_drawn: [ 'pistol', 'fire_axe', 'crowbar' ],
  door_opened: '1B:room_3->1B:street_se (noise+1)',
  phil_ranged_kill: [ 'init_walker_2@1B:street_e (+1xp)' ],
  zombie_phase_steps: [
    'STATE_03A_ZOMBIE_ACT_1->STATE_03B_RUNNER_ACT_2',
    'STATE_03B_RUNNER_ACT_2->STATE_03C_ZOMBIE_SPAWN',
    'STATE_03C_ZOMBIE_SPAWN->STATE_04_END_PHASE'
  ],
  turn2_number: 2,
  turn2_phase: 'STATE_02_PLAYERS_PHASE',
  turn2_noise_pool_remaining: 18,
  turn2_zombie_deck_count: 4,
  turn2_zombies_on_board: [ 'init_walker_1:walker@1B:street_nw+2B:street_ne' ],
  turn2_survivors: [
    { id: 'wanda', zone: '1B:room_3', xp: 0, ap: 3, hands: [Array] },
    { id: 'amy', zone: '1B:room_3', xp: 0, ap: 3, hands: [Array] },
    { id: 'josh', zone: '1B:street_se', xp: 0, ap: 3, hands: [Array] },
    { id: 'phil', zone: '1B:street_se', xp: 1, ap: 3, hands: [Array] }
  ]
}
[PASS] T4.1 End-to-End Mission 00 Full Turn via GameEngine Facade (Turn 1 -> Search -> Open Door -> Move -> Attack -> Zombies -> Turn 2)

=== SUMMARY: 7 passed, 0 failed ===
```
