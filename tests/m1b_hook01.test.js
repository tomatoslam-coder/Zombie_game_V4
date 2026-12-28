/**
 * Milestone 1B Verification Suite — HOOK-01 (Spatial Topology, LOS, Movement Connectivity & Noise)
 *
 * Strictly verifies SPEC_LOCK_V4.md HOOK-01 (NODE_H1_01..H1_04, ADJ-05, ADJ-06)
 * and Q2 / Q4 scenarios from ZOMBICIDE_V4_SYSTEM_TEST_REPORT.md.
 * Prints actual computed outputs (zone lists, LOS results, noise breakdowns, pool remaining).
 */

import assert from 'node:assert/strict';
import { EVENTS, EventBus } from '../src/core/EventBus.js';
import {
  EDGE_TYPES,
  GameState,
  PHASES,
  ZONE_TYPES,
} from '../src/core/GameState.js';
import { StateMachine } from '../src/core/StateMachine.js';
import {
  TopologyEngine,
  canMoveBetween,
  getAdjacentMovableZones,
  getLOSDistance,
  getVisibleZones,
  getZoneTiles,
  getZonesOnTile,
  hasLOS,
  setDoorOpen,
  validateTopology,
} from '../src/core/TopologyEngine.js';
import {
  NOISE_ACTION_TYPES,
  NoiseEngine,
  addNoiseToken,
  getLoudestZones,
  getNoisePoolStatus,
  getZoneNoise,
  getZoneNoiseBreakdown,
  resolveActionNoise,
} from '../src/core/NoiseEngine.js';

let passedCount = 0;
let failedCount = 0;

function runTest(name, fn) {
  try {
    fn();
    passedCount += 1;
    console.log(`[PASS] ${name}\n`);
  } catch (err) {
    failedCount += 1;
    console.error(`[FAIL] ${name}`);
    console.error(err);
  }
}

/**
 * Build a rich test map matching Q2 & Q4 geometry:
 *
 *   [ROOM_C] (B1)
 *      | (OPENING N/S)
 *   [ROOM_B] (B1)
 *      | (OPENING N/S)
 *   [ROOM_A] (B1)  -- (WALL E/W) --  [ROOM_DIAG] (B2)
 *      | (DOOR N/S, initially CLOSED)     | (DOOR N/S, OPEN)
 *   [S1] (STREET, tiles 1B,2B) --(OPEN E/W)-- [S_EAST] (STREET, tile 2B)
 *      | (OPEN N/S)                               | (OPEN N/S)
 *   [S0] (STREET, tile 1B)     --(OPEN E/W)-- [S_CORNER] (STREET, tile 2B)
 */
function buildHook01State() {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);

  sm.setupGame({
    survivors: [
      { id: 'amy', name: 'Amy', zone_id: 'S0', skills: { blue: '+1 free Move Action' } },
      { id: 'phil', name: 'Phil', zone_id: 'S_CORNER', skills: { blue: 'Starts with a Pistol' } },
    ],
    zones: [
      { zone_id: 'S0', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'], manhole_count: 0, noise_tokens: 0, permanent_noise_tokens: 0 },
      { zone_id: 'S1', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B', '2B'], manhole_count: 1, noise_tokens: 0, permanent_noise_tokens: 0 },
      { zone_id: 'S_EAST', zone_type: ZONE_TYPES.STREET, tile_ids: ['2B'], manhole_count: 0, noise_tokens: 0, permanent_noise_tokens: 0 },
      { zone_id: 'S_CORNER', zone_type: ZONE_TYPES.STREET, tile_ids: ['2B'], manhole_count: 0, noise_tokens: 0, permanent_noise_tokens: 0 },
      { zone_id: 'ROOM_A', zone_type: ZONE_TYPES.BUILDING, building_id: 'B1', tile_ids: ['1B'], manhole_count: 0, noise_tokens: 0, permanent_noise_tokens: 0 },
      { zone_id: 'ROOM_B', zone_type: ZONE_TYPES.BUILDING, building_id: 'B1', tile_ids: ['1B'], manhole_count: 0, noise_tokens: 0, permanent_noise_tokens: 0 },
      { zone_id: 'ROOM_C', zone_type: ZONE_TYPES.BUILDING, building_id: 'B1', tile_ids: ['1B'], manhole_count: 0, noise_tokens: 0, permanent_noise_tokens: 0 },
      { zone_id: 'ROOM_DIAG', zone_type: ZONE_TYPES.BUILDING, building_id: 'B2', tile_ids: ['2B'], manhole_count: 0, noise_tokens: 0, permanent_noise_tokens: 0 },
    ],
    edges: [
      // Straight N-S Street spine: S0 -> S1 -> ROOM_A -> ROOM_B -> ROOM_C
      { from: 'S0', to: 'S1', direction: 'N', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'S1', to: 'ROOM_A', direction: 'N', edge_type: EDGE_TYPES.DOOR, is_open: false, color_lock: null },
      { from: 'ROOM_A', to: 'ROOM_B', direction: 'N', edge_type: EDGE_TYPES.OPENING, is_open: true },
      { from: 'ROOM_B', to: 'ROOM_C', direction: 'N', edge_type: EDGE_TYPES.OPENING, is_open: true },

      // East street corridor & 2x2 grid for corner/diagonal tests
      { from: 'S1', to: 'S_EAST', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'S0', to: 'S_CORNER', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'S_CORNER', to: 'S_EAST', direction: 'N', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'S_EAST', to: 'ROOM_DIAG', direction: 'N', edge_type: EDGE_TYPES.DOOR, is_open: true, color_lock: null },
      { from: 'ROOM_A', to: 'ROOM_DIAG', direction: 'E', edge_type: EDGE_TYPES.WALL, is_open: false },
    ],
    buildings: [
      { building_id: 'B1', zone_ids: ['ROOM_A', 'ROOM_B', 'ROOM_C'], is_revealed: false },
      { building_id: 'B2', zone_ids: ['ROOM_DIAG'], is_revealed: true },
    ],
    mission: {
      mission_id: 'M01_HOOK01_TEST',
      objectives: [{ id: 'obj_test', zone_id: 'ROOM_C', completed: false }],
    },
  });

  validateTopology(state);
  return { bus, state, sm };
}

console.log('=== Zombicide V4 Milestone 1B: HOOK-01 Topology, LOS & Noise Verification ===\n');

// ---------------------------------------------------------------------------
// 1. Q2 Indoor & Street LOS + Diagonal/Corner Rejection (NODE_H1_02, ADJ-05)
// ---------------------------------------------------------------------------
runTest('T1.1 Q2 Indoor LOS (Room A -> Room B -> Room C), Street-to-Building (open vs closed door), Building-to-Street symmetry, and Diagonal/Corner rejection', () => {
  const { bus, state } = buildHook01State();
  const topo = new TopologyEngine(state, bus);

  // Indoor-to-Indoor: Room A -> Room B (open) -> Room C (open)
  const losAB = hasLOS(state, 'ROOM_A', 'ROOM_B');
  const losAC = hasLOS(state, 'ROOM_A', 'ROOM_C');
  const visibleFromRoomA_doorClosed = getVisibleZones(state, 'ROOM_A').map((v) => `${v.zone_id}(d=${v.distance})`);

  console.log('  [Q2 Indoor] visibleFrom(ROOM_A, door closed):', visibleFromRoomA_doorClosed);
  console.log(`  [Q2 Indoor] hasLOS(ROOM_A, ROOM_B) = ${losAB}, hasLOS(ROOM_A, ROOM_C) = ${losAC}`);

  assert.equal(losAB, true);
  assert.equal(losAC, false);

  // Street straight line (S0 -> S1 -> DOOR(closed) -> ROOM_A -> ROOM_B)
  const visibleFromS0_closed = getVisibleZones(state, 'S0').map((v) => `${v.zone_id}(d=${v.distance},dir=${v.direction})`);
  const s0ToRoomA_closed = hasLOS(state, 'S0', 'ROOM_A');
  console.log('  [Q2 Street, Door CLOSED] visibleFrom(S0):', visibleFromS0_closed);
  console.log(`  [Q2 Street, Door CLOSED] hasLOS(S0, ROOM_A) = ${s0ToRoomA_closed}`);
  assert.equal(s0ToRoomA_closed, false);

  // Open the door between S1 and ROOM_A
  let doorEvent = null;
  bus.on(EVENTS.DOOR_STATE_CHANGED, (env) => {
    doorEvent = env.payload;
  });
  topo.setDoorOpen('S1', 'ROOM_A', true);
  assert.equal(doorEvent.is_open, true);

  // Street straight line through open door: sees 1 room deep (ROOM_A = true), blocked at 2nd room (ROOM_B = false)
  const visibleFromS0_open = getVisibleZones(state, 'S0').map((v) => `${v.zone_id}(d=${v.distance},dir=${v.direction})`);
  const s0ToRoomA_open = hasLOS(state, 'S0', 'ROOM_A');
  const s0ToRoomB_open = hasLOS(state, 'S0', 'ROOM_B');
  const s0ToRoomA_dist = getLOSDistance(state, 'S0', 'ROOM_A');
  const roomAToS0_open = hasLOS(state, 'ROOM_A', 'S0'); // Building-to-Street symmetry
  const roomBToS1_open = hasLOS(state, 'ROOM_B', 'S1'); // 2nd room cannot see out onto street

  console.log('  [Q2 Street, Door OPEN] visibleFrom(S0):', visibleFromS0_open);
  console.log(`  [Q2 Street, Door OPEN] hasLOS(S0, ROOM_A) = ${s0ToRoomA_open} (dist=${s0ToRoomA_dist}), hasLOS(S0, ROOM_B) = ${s0ToRoomB_open}`);
  console.log(`  [Q2 Symmetry] hasLOS(ROOM_A, S0) = ${roomAToS0_open}, hasLOS(ROOM_B, S1) = ${roomBToS1_open}`);

  assert.equal(s0ToRoomA_open, true);
  assert.equal(s0ToRoomA_dist, 2);
  assert.equal(s0ToRoomB_open, false);
  assert.equal(roomAToS0_open, true);
  assert.equal(roomBToS1_open, false);

  // Diagonal and corner-turning LOS must strictly return false
  // S0 -> S_EAST is diagonal (N then E or E then N)
  // S0 -> ROOM_DIAG is corner-turning + diagonal
  // ROOM_A -> ROOM_DIAG is blocked by WALL
  const diagS0ToSEast = hasLOS(state, 'S0', 'S_EAST');
  const cornerS0ToRoomDiag = hasLOS(state, 'S0', 'ROOM_DIAG');
  const wallRoomAToRoomDiag = hasLOS(state, 'ROOM_A', 'ROOM_DIAG');
  const cornerS1ToSCorner = hasLOS(state, 'S1', 'S_CORNER');

  console.log(
    `  [ADJ-05 Diagonal/Corner] hasLOS(S0, S_EAST)=${diagS0ToSEast}, ` +
    `hasLOS(S0, ROOM_DIAG)=${cornerS0ToRoomDiag}, ` +
    `hasLOS(ROOM_A, ROOM_DIAG)=${wallRoomAToRoomDiag}, ` +
    `hasLOS(S1, S_CORNER)=${cornerS1ToSCorner}`
  );

  assert.equal(diagS0ToSEast, false);
  assert.equal(cornerS0ToRoomDiag, false);
  assert.equal(wallRoomAToRoomDiag, false);
  assert.equal(cornerS1ToSCorner, false);

  // Multi-tile Street zone lookup (NODE_H1_01)
  const s1Tiles = getZoneTiles(state, 'S1');
  const tile2BZones = getZonesOnTile(state, '2B');
  console.log('  [NODE_H1_01 Multi-tile] getZoneTiles(S1):', s1Tiles, '| getZonesOnTile(2B):', tile2BZones);
  assert.deepEqual(s1Tiles, ['1B', '2B']);
  assert.ok(tile2BZones.includes('S1'));
  assert.ok(tile2BZones.includes('S_EAST'));
});

// ---------------------------------------------------------------------------
// 2. Movement Connectivity (NODE_H1_03)
// ---------------------------------------------------------------------------
runTest('T2.1 Movement Connectivity: closed door blocks movement, opening door enables movement, diagonal zones are unreachable', () => {
  const { bus, state } = buildHook01State();

  const movableClosed = getAdjacentMovableZones(state, 'S1');
  const canEnterClosed = canMoveBetween(state, 'S1', 'ROOM_A');
  const canMoveDiagonal = canMoveBetween(state, 'S0', 'S_EAST');
  const canPassWall = canMoveBetween(state, 'ROOM_A', 'ROOM_DIAG');

  console.log('  [Move, Door CLOSED] getAdjacentMovableZones(S1):', movableClosed);
  console.log(
    `  [Move, Door CLOSED] canMoveBetween(S1, ROOM_A)=${canEnterClosed}, ` +
    `canMoveBetween(S0, S_EAST)=${canMoveDiagonal}, canMoveBetween(ROOM_A, ROOM_DIAG)=${canPassWall}`
  );

  assert.equal(canEnterClosed, false);
  assert.ok(!movableClosed.includes('ROOM_A'));
  assert.deepEqual(movableClosed.sort(), ['S0', 'S_EAST']);
  assert.equal(canMoveDiagonal, false);
  assert.equal(canPassWall, false);

  // Open door S1 <-> ROOM_A
  setDoorOpen(state, 'S1', 'ROOM_A', true, bus);
  const movableOpen = getAdjacentMovableZones(state, 'S1');
  const canEnterOpen = canMoveBetween(state, 'S1', 'ROOM_A');
  const canExitOpen = canMoveBetween(state, 'ROOM_A', 'S1');

  console.log('  [Move, Door OPEN]   getAdjacentMovableZones(S1):', movableOpen);
  console.log(`  [Move, Door OPEN]   canMoveBetween(S1, ROOM_A)=${canEnterOpen}, canMoveBetween(ROOM_A, S1)=${canExitOpen}`);

  assert.equal(canEnterOpen, true);
  assert.equal(canExitOpen, true);
  assert.deepEqual(movableOpen.sort(), ['ROOM_A', 'S0', 'S_EAST']);

  // Fail-loudly: cannot open a WALL edge
  assert.throws(() => setDoorOpen(state, 'ROOM_A', 'ROOM_DIAG', true, bus), /not DOOR/);
});

// ---------------------------------------------------------------------------
// 3. Q4 Noise, Dual-Wield Max-1, Weapon Flags, ADJ-06 18-Token Cap & End Phase
// ---------------------------------------------------------------------------
runTest('T3.1 Q4 Noise (dual-wield max 1 token, noise stays in origin zone, survivor self-noise) + separate open_door vs combat weapon noise flags', () => {
  const { bus, state } = buildHook01State();
  const noiseEngine = new NoiseEngine(state, bus);

  // Move Phil out of S0/S1 so Amy is the only survivor on S0/S1
  state.getSurvivor('amy').zone_id = 'S0';
  state.getSurvivor('phil').zone_id = 'S_CORNER';

  const pistolA = { card_id: 'pistol_1', open_door_noisy: false, attack_noisy: true };
  const pistolB = { card_id: 'pistol_2', open_door_noisy: false, attack_noisy: true };
  const fireAxe = { card_id: 'fire_axe', open_door_noisy: true, attack_noisy: false };
  const crowbar = { card_id: 'crowbar', open_door_noisy: false, attack_noisy: false };

  // Shot 1: Single Pistol in Zone S0 (+1 noise)
  const shot1 = resolveActionNoise(state, {
    zone_id: 'S0',
    action_type: NOISE_ACTION_TYPES.COMBAT,
    weapons: [pistolA],
    is_dual_wield: false,
  }, bus);

  // Shot 2: Dual-Wield Pistols in Zone S0 (MUST produce at most 1 token, NOT 2!)
  const shot2 = resolveActionNoise(state, {
    zone_id: 'S0',
    action_type: NOISE_ACTION_TYPES.COMBAT,
    weapons: [pistolA, pistolB],
    is_dual_wield: true,
  }, bus);

  assert.equal(shot1.added, 1);
  assert.equal(shot2.added, 1);

  // Amy moves from Zone S0 -> Zone S1 (noise tokens stay in S0; Amy adds +1 self-noise to S1)
  state.getSurvivor('amy').zone_id = 'S1';

  const breakdownA = getZoneNoiseBreakdown(state, 'S0');
  const breakdownB = getZoneNoiseBreakdown(state, 'S1');
  const loudest = getLoudestZones(state);

  console.log('  [Q4 Shot1 Single] added:', shot1.added, '| [Q4 Shot2 Dual-Wield] added:', shot2.added);
  console.log('  [Q4 Zone A (S0) after Amy moves]:', breakdownA);
  console.log('  [Q4 Zone B (S1) with Amy inside]:', breakdownB);
  console.log('  [Q4 Loudest Zones]:', loudest);

  assert.equal(getZoneNoise(state, 'S0'), 2); // 2 tokens, 0 survivors
  assert.equal(getZoneNoise(state, 'S1'), 1); // 0 tokens, 1 alive survivor (Amy)

  // Separate open_door_noisy vs attack_noisy flags:
  // Fire Axe: noisy when opening a door (+1), silent in combat (+0)
  // Crowbar: silent when opening a door (+0)
  const axeCombat = noiseEngine.resolveActionNoise({
    zone_id: 'S1',
    action_type: NOISE_ACTION_TYPES.COMBAT,
    weapons: [fireAxe],
  });
  const axeDoor = noiseEngine.resolveActionNoise({
    zone_id: 'S1',
    action_type: NOISE_ACTION_TYPES.OPEN_DOOR,
    weapons: [fireAxe],
  });
  const crowbarDoor = noiseEngine.resolveActionNoise({
    zone_id: 'S1',
    action_type: NOISE_ACTION_TYPES.OPEN_DOOR,
    weapons: [crowbar],
  });

  console.log(
    `  [Weapon Flags] FireAxe(COMBAT)=+${axeCombat.added}, ` +
    `FireAxe(OPEN_DOOR)=+${axeDoor.added}, Crowbar(OPEN_DOOR)=+${crowbarDoor.added}`
  );
  assert.equal(axeCombat.added, 0);
  assert.equal(axeDoor.added, 1);
  assert.equal(crowbarDoor.added, 0);
});

runTest('T3.2 ADJ-06 18-Token Physical Pool Cap (2 permanent + 16 normal), survivor self-noise bypasses pool, and STATE_04_END_PHASE clears normal while preserving permanent', () => {
  const { bus, state, sm } = buildHook01State();

  const noiseEvents = [];
  bus.on(EVENTS.NOISE_POOL_UPDATED, (env) => noiseEvents.push(env.payload));

  // Place 2 permanent noise tokens on S_EAST
  state.getZone('S_EAST').permanent_noise_tokens = 2;
  const initialPool = getNoisePoolStatus(state);
  console.log('  [ADJ-06 Initial (2 permanent)]:', initialPool);
  assert.equal(initialPool.pool_remaining, 16);

  // Add 16 normal noise tokens to S0 -> fills physical pool to exact 18/18
  const fillRes = addNoiseToken(state, 'S0', 16, bus);
  console.log('  [ADJ-06 After +16 normal on S0]:', fillRes);
  assert.equal(fillRes.added, 16);
  assert.equal(fillRes.capped, false);
  assert.equal(fillRes.total_physical_on_board, 18);
  assert.equal(fillRes.remaining_pool, 0);

  // Attempt to add 1 more token -> strictly capped at 18, emits pool:noise_updated
  const eventsBeforeOverflow = noiseEvents.length;
  const overflowRes = addNoiseToken(state, 'S1', 1, bus);
  const poolAtCap = getNoisePoolStatus(state);
  const s0Breakdown = getZoneNoiseBreakdown(state, 'S0'); // Amy is in S0 (+1 self-noise!)

  console.log('  [ADJ-06 Overflow Attempt (+1 on S1)]:', overflowRes);
  console.log('  [ADJ-06 Pool Status at Cap]:', poolAtCap);
  console.log('  [ADJ-06 Zone S0 (16 normal + Amy self-noise)]:', s0Breakdown);

  assert.equal(overflowRes.added, 0);
  assert.equal(overflowRes.capped, true);
  assert.equal(poolAtCap.total_physical_on_board, 18);
  assert.equal(poolAtCap.pool_remaining, 0);
  assert.equal(noiseEvents.length, eventsBeforeOverflow + 1); // emitted pool:noise_updated even when capped
  assert.equal(s0Breakdown.noise_tokens, 16);
  assert.equal(s0Breakdown.alive_survivors, 1);
  assert.equal(s0Breakdown.total_noise, 17); // survivor self-noise still adds +1 without using pool!

  // Advance through a full turn into STATE_04_END_PHASE
  sm.beginPlayersPhase();
  sm.selectActiveSurvivor('amy');
  sm.endActiveSurvivorActivation();
  sm.selectActiveSurvivor('phil');
  sm.endActiveSurvivorActivation();
  sm.endPlayersPhase();
  sm.completeZombieAct1();
  sm.completeRunnerAct2();
  sm.completeZombieSpawn();

  assert.equal(state.current_phase, PHASES.STATE_04_END_PHASE);

  const poolAfterEndPhase = getNoisePoolStatus(state);
  const sEastAfter = getZoneNoiseBreakdown(state, 'S_EAST');
  const s0After = getZoneNoiseBreakdown(state, 'S0');

  console.log('  [STATE_04_END_PHASE Pool Status]:', poolAfterEndPhase);
  console.log('  [STATE_04_END_PHASE S_EAST (permanent intact)]:', sEastAfter);
  console.log('  [STATE_04_END_PHASE S0 (normal cleared, Amy self-noise intact)]:', s0After);

  assert.equal(poolAfterEndPhase.normal_on_board, 0);
  assert.equal(poolAfterEndPhase.permanent_on_board, 2);
  assert.equal(poolAfterEndPhase.total_physical_on_board, 2);
  assert.equal(poolAfterEndPhase.pool_remaining, 16);
  assert.equal(sEastAfter.permanent_noise_tokens, 2);
  assert.equal(s0After.noise_tokens, 0);
  assert.equal(s0After.total_noise, 1); // Amy still alive in S0
});

console.log(`=== SUMMARY: ${passedCount} passed, ${failedCount} failed ===`);
if (failedCount > 0) {
  process.exit(1);
}
