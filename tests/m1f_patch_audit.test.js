/**
 * Zombicide V4 — TASK_M1F_PATCH Global Audit Fixes Verification Suite
 *
 * Proves ALL 7 audit fixes with actual printed computed values:
 * 1. Blocker #1: Zero `node:*` or `DataLoader` imports in runtime `src/core/` files (except DataLoader.js);
 *    browser-safe `validateAllGameData()` boots `GameEngine` cleanly without `DataLoader`.
 * 2. Blocker #2: Read-only map geometry (`layout_tiles`, `zone_geometry`, door `world_pos`) exported
 *    by `MissionAssembler` and `GameEngine.getSnapshot().mission_meta`.
 * 3. Bug #3: `StateMachine.killSurvivor()` excludes `EQUIPMENT_RESHUFFLE_EXCLUDED_IDS`
 *    (`pan`, `molotov`, `evil_twins`, `ma_shotgun`, `wounded`) from `equipment_discard`.
 * 4. Bug #4: Optional objectives (`required_for_win: false`) do not prematurely trigger WIN,
 *    and `takeObjective()` honors each objective's `xp_reward` (including `0` XP on M02 Med Cabinet).
 * 5. Bug #5: Color-locked doors (`edge.color_lock`, e.g., Mission 08 Blue/Green doors) block opening
 *    until the matching colored objective (`unlocks_door_color`) is collected.
 * 6. Bug #6: Lone survivor with `Is that all you've got?` pauses on `IS_THAT_ALL_NEGATE_CHOICE`
 *    allowing equipment discard negation OR `'SKIP'`.
 * 7. Bug #7: `Aaahh!!` with 0 Walkers remaining in `miniature_pool` triggers `INT_EXTRA_ACTIVATION`
 *    for Walkers (`ADJ-04`) and activates on-board Walkers immediately.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ActionEngine } from '../src/core/ActionEngine.js';
import { DataLoader } from '../src/core/DataLoader.js';
import { validateAllGameData } from '../src/core/DataValidator.js';
import { EVENTS, EventBus } from '../src/core/EventBus.js';
import { ENGINE_ACTIONS, GameEngine } from '../src/core/GameEngine.js';
import {
  EDGE_TYPES,
  GameState,
  PHASES,
  ZONE_TYPES,
} from '../src/core/GameState.js';
import { PENDING_INPUT_TYPES, StateMachine } from '../src/core/StateMachine.js';
import { ZombieEngine } from '../src/core/ZombieEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CORE_DIR = path.resolve(__dirname, '../src/core');
const DATA_DIR = path.resolve(__dirname, '../data');

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`[PASS] ${name}\n`);
  } catch (err) {
    failed += 1;
    console.error(`[FAIL] ${name}`);
    console.error(`  -> ${err.stack || err.message}\n`);
  }
}

console.log('=== Zombicide V4 TASK_M1F_PATCH: 7-Point Global Audit Fix Verification ===\n');

const nodeGameData = new DataLoader().loadAll();

// =========================================================================
// P1: BLOCKER #1 — BROWSER COMPATIBILITY (ZERO node:* IN RUNTIME CORE)
// =========================================================================

runTest('P1.1 Blocker #1: Zero node:* or DataLoader imports across all runtime src/core/ files + browser-safe validateAllGameData()', () => {
  const coreFiles = fs.readdirSync(CORE_DIR).filter((f) => f.endsWith('.js')).sort();
  const runtimeFiles = coreFiles.filter((f) => f !== 'DataLoader.js');

  const nodeImportHits = [];
  const dataLoaderImportHits = [];

  for (const file of runtimeFiles) {
    const content = fs.readFileSync(path.join(CORE_DIR, file), 'utf8');
    if (/from\s+['"]node:/.test(content)) {
      nodeImportHits.push(file);
    }
    if (/from\s+['"]\.\/DataLoader\.js['"]/.test(content)) {
      dataLoaderImportHits.push(file);
    }
  }

  // Simulate Browser fetch() JSON bundle passed directly into validateAllGameData() (zero DataLoader usage!)
  const rawBundle = {
    equipment: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'equipment_s1.json'), 'utf8')),
    survivors: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'survivors_s1.json'), 'utf8')),
    spawn: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'spawn_s1.json'), 'utf8')),
    tiles: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'zombicide_s1_tiles.json'), 'utf8')),
    missions: Array.from({ length: 11 }, (_, i) =>
      JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'missions', `mission_s1_m${String(i).padStart(2, '0')}.json`), 'utf8'))
    ),
  };
  const browserGameData = validateAllGameData(rawBundle);

  // Assert GameEngine fails loudly if gameData is omitted
  let missingDataError = null;
  try {
    new GameEngine();
  } catch (err) {
    missingDataError = err.message;
  }
  assert.ok(missingDataError && missingDataError.includes('Validated gameData is required'));

  // Boot GameEngine cleanly from browserGameData
  const engine = new GameEngine({ gameData: browserGameData, rng: () => 0.1, rollFn: () => 5 });
  const { snapshot } = engine.startMission('00', ['wanda', 'amy', 'josh', 'phil']);
  engine.destroy();

  console.log('  [Blocker #1 Browser-Safety Audit]:', {
    total_core_files: coreFiles.length,
    runtime_browser_safe_files: runtimeFiles,
    node_import_violations: nodeImportHits,
    dataloader_import_violations: dataLoaderImportHits,
    browser_bundle_counts: browserGameData.counts,
    m00_booted_turn: snapshot.turn_number,
    m00_booted_phase: snapshot.current_phase,
  });

  assert.deepEqual(nodeImportHits, []);
  assert.deepEqual(dataLoaderImportHits, []);
  assert.equal(browserGameData.counts.missions, 11);
  assert.equal(snapshot.turn_number, 1);
  assert.equal(snapshot.current_phase, PHASES.STATE_02_PLAYERS_PHASE);
});

// =========================================================================
// P2: BLOCKER #2 — EXPORT READ-ONLY MAP GEOMETRY FOR DUMB UI
// =========================================================================

runTest('P2.1 Blocker #2: MissionAssembler & GameEngine.getSnapshot().mission_meta export layout_tiles, zone_geometry, and door world_pos', () => {
  const engine = new GameEngine({ gameData: nodeGameData, rng: () => 0.2, rollFn: () => 4 });
  const { snapshot } = engine.startMission('00', ['wanda', 'amy', 'josh', 'phil']);
  const meta = snapshot.mission_meta;

  assert.ok(Array.isArray(meta.layout_tiles) && meta.layout_tiles.length === 2);
  assert.ok(meta.zone_geometry && typeof meta.zone_geometry === 'object');
  assert.ok(Array.isArray(meta.doors) && meta.doors.length === 2);

  // Every logical zone must have geometry entry
  for (const z of snapshot.zones) {
    const geom = meta.zone_geometry[z.zone_id];
    assert.ok(geom, `Missing zone_geometry for ${z.zone_id}`);
    assert.equal(geom.world_center.length, 2);
    assert.equal(geom.world_bbox.length, 4);
    assert.ok(Array.isArray(geom.sub_zones) && geom.sub_zones.length >= 1);
  }

  // Merged multi-tile street zone should contain 2 sub_zones
  const mergedStreetGeom = meta.zone_geometry['1B:street_n+2B:street_n'];
  assert.equal(mergedStreetGeom.sub_zones.length, 2);

  // Every door must have world_pos [x, y]
  for (const d of meta.doors) {
    assert.ok(Array.isArray(d.world_pos) && d.world_pos.length === 2);
    assert.equal(typeof d.world_pos[0], 'number');
    assert.equal(typeof d.world_pos[1], 'number');
  }

  console.log('  [Blocker #2 M00 Exported Map Geometry]:', {
    layout_tiles: meta.layout_tiles,
    merged_street_sample: {
      zone_id: '1B:street_n+2B:street_n',
      ...mergedStreetGeom,
    },
    doors_with_world_pos: meta.doors,
  });

  engine.destroy();
});

// =========================================================================
// P3: BUG #3 — StateMachine.killSurvivor() EXCLUDED DISCARD CARDS
// =========================================================================

runTest('P3.1 Bug #3: StateMachine.killSurvivor() excludes pan, molotov, evil_twins, ma_shotgun, wounded from equipment_discard', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);

  sm.setupGame({
    survivors: [
      {
        id: 'victim',
        name: 'Victim',
        zone_id: 'S1',
        unlocked_skills: ['hoard'],
        hand_slots: ['pan', 'molotov'],
        reserve_slots: ['evil_twins', 'ma_shotgun', 'pistol', 'wounded'],
      },
      { id: 'ally', name: 'Ally', zone_id: 'S1' },
    ],
    zones: [{ zone_id: 'S1', zone_type: ZONE_TYPES.STREET }],
    edges: [],
    deal_starting_equipment: false,
  });

  sm.beginPlayersPhase();
  sm.killSurvivor('victim', 'ZOMBIE_ATTACK');

  console.log('  [Bug #3 killSurvivor Discard Filter]:', {
    victim_held_before_death: ['pan', 'molotov', 'evil_twins', 'ma_shotgun', 'pistol', 'wounded'],
    equipment_discard_after_death: state.equipment_discard,
  });

  assert.deepEqual(state.equipment_discard, ['pistol']);
});

// =========================================================================
// P4: BUG #4 — OPTIONAL OBJECTIVES & OBJECTIVE XP REWARD
// =========================================================================

runTest('P4.1 Bug #4: Optional objectives (required_for_win=false) do not trigger WIN and takeObjective honors obj.xp_reward (incl. 0 XP)', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const actions = new ActionEngine(state, sm, bus, nodeGameData);

  sm.setupGame({
    survivors: [
      { id: 'amy', name: 'Amy', zone_id: 'R1' },
      { id: 'phil', name: 'Phil', zone_id: 'R1' },
    ],
    zones: [{ zone_id: 'R1', zone_type: ZONE_TYPES.BUILDING }],
    edges: [],
    mission: {
      mission_id: 'TEST_OBJ',
      objectives: [
        { id: 'obj_med_cabinet', zone_id: 'R1', required_for_win: false, xp_reward: 0 },
        { id: 'obj_main', zone_id: 'R1', required_for_win: true, xp_reward: 5 },
      ],
    },
    deal_starting_equipment: false,
  });

  sm.beginPlayersPhase();
  sm.selectActiveSurvivor('amy');

  // 1. Take optional 0-XP objective -> NO WIN, 0 XP awarded!
  const optRes = actions.takeObjective('amy', 'obj_med_cabinet');
  const afterOptPhase = state.current_phase;
  const amyXpAfterOpt = state.getSurvivor('amy').xp;

  assert.equal(optRes.xp_gained, 0);
  assert.equal(amyXpAfterOpt, 0);
  assert.equal(optRes.game_over, null);
  assert.equal(afterOptPhase, PHASES.STATE_02_PLAYERS_PHASE);

  // 2. Take required 5-XP objective -> WIN triggered, +5 XP awarded!
  const reqRes = actions.takeObjective('amy', 'obj_main');

  console.log('  [Bug #4 Objective required_for_win & xp_reward]:', {
    optional_objective_result: {
      xp_gained: optRes.xp_gained,
      amy_xp: amyXpAfterOpt,
      phase_still_active: afterOptPhase,
      game_over: optRes.game_over,
    },
    required_objective_result: {
      xp_gained: reqRes.xp_gained,
      amy_xp: state.getSurvivor('amy').xp,
      game_over: reqRes.game_over,
    },
  });

  assert.equal(reqRes.xp_gained, 5);
  assert.equal(state.getSurvivor('amy').xp, 5);
  assert.equal(reqRes.game_over?.outcome, 'WIN');
  assert.equal(reqRes.game_over?.reason, 'ALL_OBJECTIVES_COMPLETED');
});

// =========================================================================
// P5: BUG #5 — COLOR-LOCKED DOORS (MISSION 08 BLUE / GREEN DOORS)
// =========================================================================

runTest('P5.1 Bug #5: Mission 08 color-locked Blue/Green doors block openDoor until matching colored objective is taken', () => {
  const engine = new GameEngine({ gameData: nodeGameData, rng: () => 0.1, rollFn: () => 5 });
  engine.startMission('08', ['wanda', 'amy', 'josh', 'phil']);

  // Inspect M08 Blue & Green doors from mission_meta
  const snap0 = engine.getSnapshot();
  const blueDoor = snap0.mission_meta.doors.find((d) => d.color_lock === 'blue');
  const greenDoor = snap0.mission_meta.doors.find((d) => d.color_lock === 'green');
  assert.ok(blueDoor && greenDoor, 'M08 must have blue and green locked doors');

  // Position Wanda with a Fire Axe adjacent to the Blue door (on the street side)
  const wandaInternal = engine._state.getSurvivor('wanda');
  wandaInternal.hand_slots = [engine._actionEngine.createCardInstance('fire_axe')];
  wandaInternal.zone_id = blueDoor.to; // street side of Blue door

  engine.activateSurvivor('wanda');

  // 1. Attempting to open Blue-locked door BEFORE taking obj_blue MUST throw!
  let blueLockedErr = null;
  try {
    engine.performAction(ENGINE_ACTIONS.OPEN_DOOR, { targetZoneId: blueDoor.from });
  } catch (err) {
    blueLockedErr = err.message;
  }
  assert.ok(blueLockedErr && blueLockedErr.includes('locked by color "blue"'));

  // 2. Move Wanda to obj_blue's zone and collect obj_blue -> unlocks "blue"!
  const objBlue = snap0.mission.objectives.find((o) => o.id === 'obj_blue');
  wandaInternal.zone_id = objBlue.zone_id;
  const takeBlueRes = engine.performAction(ENGINE_ACTIONS.TAKE_OBJECTIVE, { objectiveId: 'obj_blue' });
  assert.equal(takeBlueRes.unlocked_door_color, 'blue');
  assert.deepEqual(engine.getSnapshot().mission.unlocked_door_colors, ['blue']);

  // 3. Return to Blue door -> opening now SUCCEEDS!
  wandaInternal.zone_id = blueDoor.to;
  const openBlueRes = engine.performAction(ENGINE_ACTIONS.OPEN_DOOR, { targetZoneId: blueDoor.from });
  assert.equal(openBlueRes.to_zone, blueDoor.from);

  // Resolve triggered INT_BUILDING_SPAWN cleanly before testing Green door
  if (engine.getSnapshot().interrupt_stack.length > 0) {
    const rooms = engine.getSnapshot().interrupt_stack[0].payload.room_zone_ids;
    engine.resolveBuildingSpawn(rooms);
  }

  // 4. Green door MUST STILL be locked!
  wandaInternal.zone_id = greenDoor.to;
  let greenStillLockedErr = null;
  try {
    engine.performAction(ENGINE_ACTIONS.OPEN_DOOR, { targetZoneId: greenDoor.from });
  } catch (err) {
    greenStillLockedErr = err.message;
  }
  assert.ok(greenStillLockedErr && greenStillLockedErr.includes('locked by color "green"'));

  console.log('  [Bug #5 Mission 08 Color-Locked Doors]:', {
    blue_door: `${blueDoor.from}<->${blueDoor.to} (color_lock=${blueDoor.color_lock})`,
    blue_blocked_before_key: blueLockedErr,
    unlocked_colors_after_obj_blue: engine.getSnapshot().mission.unlocked_door_colors,
    blue_door_opened_after_key: `${openBlueRes.from_zone}->${openBlueRes.to_zone}`,
    green_still_locked: greenStillLockedErr,
  });

  engine.destroy();
});

// =========================================================================
// P6: BUG #6 — LONE SURVIVOR "IS THAT ALL YOU'VE GOT?" PROMPT
// =========================================================================

runTest('P6.1 Bug #6: Lone survivor with "Is that all you\'ve got?" pauses on IS_THAT_ALL_NEGATE_CHOICE (discard item vs SKIP)', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const zombieEngine = new ZombieEngine(state, sm, bus, { gameData: nodeGameData });

  sm.setupGame({
    survivors: [
      {
        id: 'ned',
        name: 'Ned',
        zone_id: 'S1',
        unlocked_skills: ['is_that_all_youve_got'],
        hand_slots: ['pistol', 'fire_axe'],
      },
      { id: 'amy', name: 'Amy', zone_id: 'S2' }, // in different zone -> Ned is LONE survivor in S1!
    ],
    zones: [
      { zone_id: 'S1', zone_type: ZONE_TYPES.STREET },
      { zone_id: 'S2', zone_type: ZONE_TYPES.STREET },
    ],
    edges: [{ from: 'S1', to: 'S2', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true }],
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'S1' },
      { id: 'w2', type: 'walker', zone_id: 'S1' },
    ],
    deal_starting_equipment: false,
  });

  sm.beginPlayersPhase();
  sm.selectActiveSurvivor('ned');
  sm.endActiveSurvivorActivation();
  sm.selectActiveSurvivor('amy');
  sm.endActiveSurvivorActivation();
  sm.endPlayersPhase();

  // Attack #1 -> pauses on IS_THAT_ALL_NEGATE_CHOICE even though Ned is ALONE!
  const pause1 = zombieEngine.executeZombieAct1();
  assert.equal(pause1.status, 'PENDING_INPUT');
  assert.equal(pause1.pending_input.prompt_type, PENDING_INPUT_TYPES.IS_THAT_ALL_NEGATE_CHOICE);
  assert.deepEqual(pause1.pending_input.payload.allowed_choices, ['SKIP', 'hand:0', 'hand:1']);

  // Choose 'hand:0' (pistol) to NEGATE Attack #1! -> Attack #2 then pauses on IS_THAT_ALL_NEGATE_CHOICE
  const pause2 = zombieEngine.resolvePendingInput({ choice: 'hand:0' });
  const nedAfterNegate = state.getSurvivor('ned');
  assert.equal(nedAfterNegate.wounds_count, 0);
  assert.deepEqual(state.equipment_discard, ['pistol']);
  assert.equal(pause2.status, 'PENDING_INPUT');
  assert.equal(pause2.pending_input.prompt_type, PENDING_INPUT_TYPES.IS_THAT_ALL_NEGATE_CHOICE);
  assert.deepEqual(pause2.pending_input.payload.allowed_choices, ['SKIP', 'hand:0']);

  // Choose 'SKIP' on Attack #2 -> proceeds to ADJ-13 EQUIPMENT_DISCARD_ON_WOUND!
  const pause3 = zombieEngine.resolvePendingInput({ choice: 'SKIP' });
  assert.equal(pause3.status, 'PENDING_INPUT');
  assert.equal(pause3.pending_input.prompt_type, PENDING_INPUT_TYPES.EQUIPMENT_DISCARD_ON_WOUND);

  // Snatch remaining fire_axe -> Ned takes 1 wound and survives!
  const finalRes = zombieEngine.resolvePendingInput({ choice: 'hand:0' });

  console.log('  [Bug #6 Lone Survivor Is that all you\'ve got?]:', {
    pause1_prompt: pause1.pending_input.prompt_type,
    pause1_choices: pause1.pending_input.payload.allowed_choices,
    after_negate_wounds: 0,
    pause2_prompt: pause2.pending_input.prompt_type,
    pause3_after_skip_prompt: pause3.pending_input.prompt_type,
    final_status: finalRes.status,
    ned_final_wounds: state.getSurvivor('ned').wounds_count,
    ned_alive: state.getSurvivor('ned').is_alive,
    equipment_discard: state.equipment_discard,
  });

  assert.equal(finalRes.status, 'RESOLVED');
  assert.equal(state.getSurvivor('ned').wounds_count, 1);
  assert.equal(state.getSurvivor('ned').is_alive, true);
  assert.deepEqual(state.equipment_discard, ['pistol', 'fire_axe']);
});

// =========================================================================
// P7: BUG #7 — AAAHH!! WALKER POOL EXHAUSTION -> INT_EXTRA_ACTIVATION
// =========================================================================

runTest('P7.1 Bug #7 (ADJ-04): Aaahh!! with 0 Walkers in miniature_pool triggers INT_EXTRA_ACTIVATION and activates on-board Walkers', () => {
  const engine = new GameEngine({ gameData: nodeGameData, rng: () => 0.1, rollFn: () => 5 });
  engine.startMission('00', ['wanda', 'amy', 'josh', 'phil']);

  const extraEvents = [];
  engine.on(EVENTS.EXTRA_ACTIVATION_TRIGGERED, (env) => extraEvents.push(env.payload));

  // Drain Walker miniature pool to 0 (simulating all 40 Walkers deployed on board)
  engine._state.miniature_pool.walker = 0;
  // Stack 'aaahh' on top of equipment_deck
  engine._state.equipment_deck.unshift('aaahh');

  // Record Walker #1's starting zone before Wanda triggers Aaahh!!
  const walkerBefore = engine.getSnapshot().zombies.find((z) => z.id === 'init_walker_1').zone_id;

  engine.activateSurvivor('wanda');
  const searchRes = engine.performAction(ENGINE_ACTIONS.SEARCH);
  const walkerAfter = engine.getSnapshot().zombies.find((z) => z.id === 'init_walker_1').zone_id;

  console.log('  [Bug #7 Aaahh!! Pool Exhaustion -> INT_EXTRA_ACTIVATION]:', {
    walker_pool_remaining: engine.getSnapshot().miniature_pool.walker,
    aaahh_interrupt: {
      interrupt_id: searchRes.aaahh_interrupt.interrupt_id,
      spawned_zombie_id: searchRes.aaahh_interrupt.spawned_zombie_id,
      miniature_shortage: searchRes.aaahh_interrupt.miniature_shortage,
      extra_activation_status: searchRes.aaahh_interrupt.extra_activation?.status,
      extra_activation_moves: searchRes.aaahh_interrupt.extra_activation?.log?.moves,
    },
    extra_activation_events: extraEvents,
    walker_1_moved_from: walkerBefore,
    walker_1_moved_to: walkerAfter,
  });

  assert.equal(searchRes.aaahh_interrupt.miniature_shortage, 1);
  assert.equal(searchRes.aaahh_interrupt.spawned_zombie_id, null);
  assert.equal(extraEvents.length, 1);
  assert.equal(extraEvents[0].zombie_type, 'walker');
  assert.equal(extraEvents[0].reason, 'AAAHH_POOL_EXHAUSTED');
  assert.notEqual(walkerAfter, walkerBefore, 'On-board Walker must immediately activate and move on Aaahh!! pool exhaustion');

  // Pop informational INT_AAAHH_SPAWN cleanly
  engine.acknowledgeInterrupt({ acknowledged: true });
  assert.equal(engine.getSnapshot().interrupt_stack.length, 0);

  engine.destroy();
});

console.log(`=== SUMMARY: ${passed} passed, ${failed} failed ===`);
if (failed > 0) {
  process.exit(1);
}
