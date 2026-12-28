# REPORT_M1D — Milestone 1D Verification Report

**Status:** COMPLETE — READY FOR AUDIT (STOP GATE)
**Milestone:** M1D — `HOOK-03` (Combat System, Target Priority, Car Attack, XP & Level-Up)
**Authoritative Spec:** [SPEC_LOCK_V4.md](https://docs.google.com/document/d/1lvgqmcyXyKyfg3fT3QjRGtlEzYkMOzjewSa4lTP99CM/edit) (`6/6 LOCKED`, `HOOK-03`, `ADJ-09`, `ADJ-10`, `ADJ-11`, `ADJ-12`)
**Task Brief:** [TASK_M1D](https://docs.google.com/document/d/1Cov75hRd6ZcY1JZMw2gL_-4AF7GKQWKHKBaSFXoMXT4/edit)
**Architecture Compliance:** 100% pure headless ES6 JavaScript in `src/core/` (`0` DOM/browser references, `0` UI files, `1:1` physical `miniature_pool` conservation enforced on initial board zombies and kills).

---

## 1. Updated File Tree & Newly Registered EventBus Events

Implemented `src/core/CombatEngine.js` covering deterministic/injectable dice rolling, Melee free target assignment (no friendly fire), Ranged strict target priority (`Survivors -> Walkers -> Fatties/Abominations meat-shield -> Runners`) with `ADJ-10` `PENDING_INPUT` same-tier tie pausing, `Sniper` free-target override, Molotov (`ADJ-11`) & Goalie Mask rules, step-by-step Car Attack (`ADJ-09` wired directly to `action:car_zone_entered` with mid-drive `PENDING_INPUT` queueing), and XP/Level-Up (`7/19/43`, `INT_XP_LEVEL_UP`, `ADJ-12` `>43` overflow, dynamic `team_max_danger_level` drop on death).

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
├── docs/
│   └── handoff/
│       ├── REPORT_M1C.md
│       └── REPORT_M1D.md
├── src/
│   └── core/
│       ├── ActionEngine.js
│       ├── CombatEngine.js
│       ├── DataLoader.js
│       ├── EventBus.js
│       ├── GameState.js
│       ├── NoiseEngine.js
│       ├── StateMachine.js
│       └── TopologyEngine.js
└── tests/
    ├── m1a_core_loop.test.js
    ├── m1b_hook01.test.js
    ├── m1c_hook02.test.js
    └── m1d_hook03.test.js
```

### Newly Registered `EventBus` Events (7 Added in M1D; 54 Total)

All 7 new `HOOK-03` events are registered in `src/core/EventBus.js`:

| Registry Key | Event Name | Emitted By |
| --- | --- | --- |
| `COMBAT_DICE_ROLLED` | `combat:dice_rolled` | `CombatEngine.meleeAttack` / `rangedAttack` / `resolveCarAttackForZone` |
| `COMBAT_RESOLVED` | `combat:resolved` | `CombatEngine.meleeAttack` / `rangedAttack` / `_resolveMolotov` / `_continuePriorityResolution` |
| `ZOMBIE_KILLED` | `combat:zombie_killed` | `CombatEngine._killZombie` |
| `MOLOTOV_DETONATED` | `combat:molotov_detonated` | `CombatEngine._resolveMolotov` |
| `CAR_ATTACK_RESOLVED` | `combat:car_attack_resolved` | `CombatEngine._continuePriorityResolution` (wired to `action:car_zone_entered`) |
| `GOALIE_MASK_USED` | `combat:goalie_mask_used` | `CombatEngine.applyWoundToSurvivor` |
| `LEVEL_UP_SKILL_SELECTED` | `survivor:level_up_skill_selected` | `CombatEngine.resolveLevelUpSkillChoice` |

All 7 events are strictly validated alongside the 47 events registered in M1A–M1C.

---

## 2. Raw Node.js Terminal Stdout (All 4 Suites — 23/23 PASS)

### 2.1 `node tests/m1a_core_loop.test.js` (7/7 PASS)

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

### 2.2 `node tests/m1b_hook01.test.js` (4/4 PASS)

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

### 2.3 `node tests/m1c_hook02.test.js` (6/6 PASS)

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

### 2.4 `node tests/m1d_hook03.test.js` (6/6 PASS)

```text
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

---

## 3. STOP GATE

Milestone 1D is complete and verified (`23/23` total passing checks across M1A, M1B, M1C, and M1D). Execution is halted here awaiting audit approval before proceeding to **Milestone 1E (`HOOK-04`: Zombie AI & Spawning)**.
