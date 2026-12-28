# REPORT_M1C — Milestone 1C Verification Report

**Status:** COMPLETE — READY FOR AUDIT (STOP GATE)
**Milestone:** M1C — Real JSON Data Import + `HOOK-02` (Players' Phase 12 Actions, Inventory, 0-AP Crafting, Reload & Car Whitelist)
**Authoritative Spec:** [SPEC_LOCK_V4.md](https://docs.google.com/document/d/1lvgqmcyXyKyfg3fT3QjRGtlEzYkMOzjewSa4lTP99CM/edit) (`6/6 LOCKED`, `HOOK-02`, `HOOK-06`, `ADJ-07`, `ADJ-08`, `ADJ-09`, `ADJ-17`, `ADJ-19`)
**Task Brief:** [TASK_M1C](https://docs.google.com/document/d/1ucnRdwEbDKJEMbcInuDBUUyNEc4dcp0a8xlup0qyyD0/edit)
**Architecture Compliance:** 100% pure headless ES6 JavaScript in `src/core/` (`0` DOM/browser references, `0` UI files, `ruleset_s1.json` excluded, Pimpmobile shotgun standardized to `ma_shotgun`).

---

## 1. Updated Project File Tree & Newly Registered EventBus Events

All 15 verified JSON data files were imported into `data/` and `data/missions/` while strictly excluding `DO_NOT_USE_ruleset_s1.json`. The survivor catalog `data/survivors_s1.json` was extended per `ADJ-19` with the 4 custom template slots (`custom_survivor_01` through `custom_survivor_04`) and custom fields (`is_custom`, `custom_slot_id`, `portrait_asset`, `sprite_asset`, `starting_equipment_override`, `bio_notes`).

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
│       ├── mission_s1_m00.json
│       ├── mission_s1_m01.json
│       ├── mission_s1_m02.json
│       ├── mission_s1_m03.json
│       ├── mission_s1_m04.json
│       ├── mission_s1_m05.json
│       ├── mission_s1_m06.json
│       ├── mission_s1_m07.json
│       ├── mission_s1_m08.json
│       ├── mission_s1_m09.json
│       └── mission_s1_m10.json
├── src/
│   └── core/
│       ├── ActionEngine.js
│       ├── DataLoader.js
│       ├── EventBus.js
│       ├── GameState.js
│       ├── NoiseEngine.js
│       ├── StateMachine.js
│       └── TopologyEngine.js
└── tests/
    ├── m1a_core_loop.test.js
    ├── m1b_hook01.test.js
    └── m1c_hook02.test.js
```

### Newly Registered `EventBus` Events (16 Added in M1C; 47 Total)

The table below lists all 16 `HOOK-02` events newly registered in `src/core/EventBus.js` so future UI and `HOOK-03` modules can bind strictly without guessing event strings.

| Registry Key | Event Name | Emitted By |
| --- | --- | --- |
| `SURVIVOR_MOVED` | `action:survivor_moved` | `ActionEngine.move` |
| `SURVIVOR_SEARCHED` | `action:survivor_searched` | `ActionEngine.search` |
| `DOOR_OPENED` | `action:door_opened` | `ActionEngine.openDoor` |
| `INVENTORY_REORGANIZED` | `action:inventory_reorganized` | `ActionEngine.reorganizeAndTrade` / `freeReorganizeAfterSearch` |
| `ITEMS_TRADED` | `action:items_traded` | `ActionEngine.reorganizeAndTrade` |
| `ITEM_DISCARDED` | `action:item_discarded` | `ActionEngine.discardCard` |
| `ITEM_CRAFTED` | `action:item_crafted` | `ActionEngine.craftItem` |
| `WEAPON_RELOADED` | `action:weapon_reloaded` | `ActionEngine.reload` |
| `CAR_ENTERED` | `action:car_entered` | `ActionEngine.getInCar` |
| `CAR_EXITED` | `action:car_exited` | `ActionEngine.getOutOfCar` |
| `CAR_SEAT_CHANGED` | `action:car_seat_changed` | `ActionEngine.changeSeats` |
| `CAR_DRIVEN` | `action:car_driven` | `ActionEngine.driveCar` |
| `CAR_ZONE_ENTERED` | `action:car_zone_entered` | `ActionEngine.driveCar` (step-by-step `ADJ-09` Car Attack hook) |
| `NOISE_MADE` | `action:noise_made` | `ActionEngine.makeNoise` |
| `COMBAT_DECLARED` | `action:combat_declared` | `ActionEngine.declareCombat` (M1D `HOOK-03` handoff) |
| `EQUIPMENT_DECK_RESHUFFLED` | `pool:equipment_deck_reshuffled` | `ActionEngine._drawEquipmentCardId` |

All 16 events are validated by the strict `EventBus` registry alongside the 31 events from M1A and M1B.

---

## 2. Raw Node.js Terminal Stdout (Proof of Work)

All three headless verification suites (`m1a_core_loop.test.js`, `m1b_hook01.test.js`, and `m1c_hook02.test.js`) executed cleanly under Node.js with zero failures and zero DOM/browser references in `src/core/`.

### 2.1 `node tests/m1a_core_loop.test.js` (Regression Check — 7/7 PASS)

```text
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

### 2.2 `node tests/m1b_hook01.test.js` (Regression Check — 4/4 PASS)

```text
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
  alive_survivors: 0,
  total_noise: 2
}
  [Q4 Zone B (S1) with Amy inside]: {
  zone_id: 'S1',
  noise_tokens: 0,
  permanent_noise_tokens: 0,
  alive_survivors: 1,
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
  alive_survivors: 1,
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
  alive_survivors: 0,
  total_noise: 2
}
  [STATE_04_END_PHASE S0 (normal cleared, Amy self-noise intact)]: {
  zone_id: 'S0',
  noise_tokens: 0,
  permanent_noise_tokens: 0,
  alive_survivors: 1,
  total_noise: 1
}
[PASS] T3.2 ADJ-06 18-Token Physical Pool Cap (2 permanent + 16 normal), survivor self-noise bypasses pool, and STATE_04_END_PHASE clears normal while preserving permanent

=== SUMMARY: 4 passed, 0 failed ===
```

### 2.3 `node tests/m1c_hook02.test.js` (M1C DataLoader + HOOK-02 — 6/6 PASS)

```text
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
    miniature_shortage: 0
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

---

## 3. STOP GATE

Milestone 1C is complete and verified (`17/17` total passing checks across M1A, M1B, and M1C). Execution is halted here awaiting audit approval before proceeding to **Milestone 1D (`HOOK-03`: Combat & XP)**.
