/**
 * Milestone 1E Verification Suite — HOOK-04 (Zombies' Phase AI, Pathfinding, Splitting, Runner Act 2 & Spawning)
 *
 * Prints actual computed state outputs to prove:
 * 1. Q5 & ADJ-02 / ADJ-13 Zombie Attack & Equipment Snatch (PENDING_INPUT wound allocation,
 *    mandatory equipment discard even with empty slots, 2nd wound -> INT_SURVIVOR_DEATH)
 * 2. Q11 Pathfinding Priority (Case A: LOS beats Noise; Case B: Open detour beats Closed Door,
 *    and All-Closed fallback stops in front of closed door)
 * 3. Q12 Splitting & ADJ-03 Abomination (3 Walkers + 1 Fatty -> 2W+1F per branch with NO Fatty escorts;
 *    Abomination NEVER splits, pauses on ABOMINATION_SPLIT_CHOICE)
 * 4. Q13 Feeding Frenzy & Runner Act 2 (all 6 zombies spend Act 1 attacking; in STATE_03B_RUNNER_ACT_2
 *    both Runners move 1 zone toward next target)
 * 5. ADJ-04 & ADJ-15 Spawning, Pool Exhaustion, Manhole, Building Reveal & Deck Reshuffle
 */

import assert from 'node:assert/strict';
import { ActionEngine } from '../src/core/ActionEngine.js';
import { DataLoader } from '../src/core/DataLoader.js';
import { EVENTS, EventBus } from '../src/core/EventBus.js';
import {
  DANGER_LEVELS,
  EDGE_TYPES,
  GameState,
  PHASES,
  ZONE_TYPES,
} from '../src/core/GameState.js';
import {
  INTERRUPT_TYPES,
  PENDING_INPUT_TYPES,
  StateMachine,
} from '../src/core/StateMachine.js';
import { setDoorOpen } from '../src/core/TopologyEngine.js';
import { ZombieEngine } from '../src/core/ZombieEngine.js';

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

function createDeterministicRng(seed = 2026) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const gameData = new DataLoader().loadAll();

/**
 * Helper to advance a fresh GameState/StateMachine through Setup & Players' Phase into STATE_03A_ZOMBIE_ACT_1.
 */
function advanceToZombiePhase(sm, state) {
  sm.beginPlayersPhase();
  for (const s of state.getAliveSurvivors()) {
    sm.selectActiveSurvivor(s.id);
    sm.endActiveSurvivorActivation();
  }
  sm.endPlayersPhase();
  assert.equal(state.current_phase, PHASES.STATE_03A_ZOMBIE_ACT_1);
}

console.log('=== Zombicide V4 Milestone 1E: HOOK-04 Zombie AI, Splitting & Spawning Verification ===\n');

// ---------------------------------------------------------------------------
// 1. Q5 & ADJ-02 / ADJ-13 Zombie Attack & Equipment Snatch
// ---------------------------------------------------------------------------
runTest('T1.1 Q5 & ADJ-02/ADJ-13: 2 Walkers attack 2 survivors -> PENDING_INPUT wound allocation, mandatory equipment snatch even with empty slots, 2nd wound triggers INT_SURVIVOR_DEATH', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const actions = new ActionEngine(state, sm, bus, gameData);
  const zombieEngine = new ZombieEngine(state, sm, bus, { gameData, rng: createDeterministicRng(1) });

  const deathInterrupts = [];
  bus.on(EVENTS.INTERRUPT_PUSHED, (e) => {
    if (e.payload.frame.type === INTERRUPT_TYPES.INT_SURVIVOR_DEATH) {
      deathInterrupts.push(e.payload.frame);
    }
  });

  sm.setupGame({
    survivors: [
      { ...gameData.survivors.survivorsById.get('amy'), zone_id: 'Z1' },
      { ...gameData.survivors.survivorsById.get('phil'), zone_id: 'Z1' },
    ],
    zones: [{ zone_id: 'Z1', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] }],
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'Z1' },
      { id: 'w2', type: 'walker', zone_id: 'Z1' },
    ],
    deal_starting_equipment: false,
  });

  // Give Amy 2 items in hand and 0 in reserve (3 empty reserve slots remain!)
  const amy = state.getSurvivor('amy');
  amy.hand_slots.push(actions.createCardInstance('pistol'));
  amy.hand_slots.push(actions.createCardInstance('fire_axe'));

  advanceToZombiePhase(sm, state);

  // Start Act 1 -> Attack Pass immediately pauses on ADJ-02 WOUND_ALLOCATION (2 alive survivors in Z1)
  const step1 = zombieEngine.executeZombieAct1();
  console.log('  [ADJ-02 Pause #1 Wound Allocation]:', {
    status: step1.status,
    prompt_type: step1.pending_input.prompt_type,
    wounds_remaining: step1.pending_input.payload.wounds_remaining,
    allowed_choices: step1.pending_input.payload.allowed_choices,
  });
  assert.equal(step1.status, 'PENDING_INPUT');
  assert.equal(step1.pending_input.prompt_type, PENDING_INPUT_TYPES.WOUND_ALLOCATION);

  // Allocate 1st wound to Amy -> ADJ-13 MUST pause for EQUIPMENT_DISCARD_ON_WOUND even though Amy has 3 empty reserve slots!
  const step2 = zombieEngine.resolvePendingInput('amy');
  console.log('  [ADJ-13 Pause Equipment Snatch (3 empty reserve slots still forces discard)]:', {
    status: step2.status,
    prompt_type: step2.pending_input.prompt_type,
    survivor_id: step2.pending_input.payload.survivor_id,
    cards: step2.pending_input.payload.cards,
    empty_reserve_slots: state.getReserveCapacity(amy) - amy.reserve_slots.length,
  });
  assert.equal(step2.status, 'PENDING_INPUT');
  assert.equal(step2.pending_input.prompt_type, PENDING_INPUT_TYPES.EQUIPMENT_DISCARD_ON_WOUND);
  assert.equal(amy.reserve_slots.length, 0);

  // Discard pistol -> Amy gets 1 Wounded card, then Attack Pass pauses for 2nd wound allocation!
  const step3 = zombieEngine.resolvePendingInput('pistol');
  console.log('  [ADJ-13 After Snatching pistol -> Pause #2 Wound Allocation]:', {
    amy_wounds_count: amy.wounds_count,
    amy_hands: amy.hand_slots.map((c) => c.card_id),
    amy_reserve: amy.reserve_slots.map((c) => c.card_id),
    equipment_discard: state.equipment_discard,
    next_prompt: step3.pending_input.prompt_type,
  });
  assert.equal(amy.wounds_count, 1);
  assert.deepEqual(amy.hand_slots.map((c) => c.card_id), ['fire_axe']);
  assert.deepEqual(amy.reserve_slots.map((c) => c.card_id), ['wounded']);
  assert.equal(state.equipment_discard.includes('pistol'), true);
  assert.equal(step3.pending_input.prompt_type, PENDING_INPUT_TYPES.WOUND_ALLOCATION);

  // Allocate 2nd wound to Amy -> Amy reaches 2 wounds -> INT_SURVIVOR_DEATH kills Amy & discards remaining fire_axe!
  const step4 = zombieEngine.resolvePendingInput('amy');
  console.log('  [Q5 2nd Wound -> INT_SURVIVOR_DEATH]:', {
    status: step4.status,
    amy_alive: amy.is_alive,
    amy_wounds: amy.wounds_count,
    phil_alive_wounds: [state.getSurvivor('phil').is_alive, state.getSurvivor('phil').wounds_count],
    death_interrupt_pushed: deathInterrupts.length,
    equipment_discard: state.equipment_discard,
  });
  assert.equal(step4.status, 'RESOLVED');
  assert.equal(amy.is_alive, false);
  assert.equal(deathInterrupts.length, 1);
  assert.equal(state.equipment_discard.includes('fire_axe'), true);
  assert.equal(state.getSurvivor('phil').is_alive, true);
});

// ---------------------------------------------------------------------------
// 2. Q11 Pathfinding Priority (Case A: LOS beats Noise; Case B: Open beats Closed)
// ---------------------------------------------------------------------------
runTest('T2.1 Q11 Pathfinding: Case A (LOS 3 zones away beats corner 4 noise) & Case B (open detour beats closed door; all-closed fallback stops at closed door)', () => {
  // ---- Case A: LOS beats Noise ----
  // S0 --E--> S1 --E--> S2 --E--> S3 (survivor visible 3 zones East, noise=1)
  // S0 --N--> S_CORNER (noise=4, no survivor)
  const busA = new EventBus();
  const stateA = new GameState();
  const smA = new StateMachine(stateA, busA);
  const zeA = new ZombieEngine(stateA, smA, busA, { gameData });

  smA.setupGame({
    survivors: [
      { ...gameData.survivors.survivorsById.get('phil'), zone_id: 'S3' },
      { ...gameData.survivors.survivorsById.get('amy'), zone_id: 'S3' },
    ],
    zones: [
      { zone_id: 'S0', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'S1', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'S2', zone_type: ZONE_TYPES.STREET, tile_ids: ['2B'] },
      { zone_id: 'S3', zone_type: ZONE_TYPES.STREET, tile_ids: ['2B'] },
      { zone_id: 'S_CORNER', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'], noise_tokens: 4 },
    ],
    edges: [
      { from: 'S0', to: 'S1', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'S1', to: 'S2', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'S2', to: 'S3', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'S0', to: 'S_CORNER', direction: 'N', edge_type: EDGE_TYPES.OPEN, is_open: true },
    ],
    zombies: [{ id: 'w_los', type: 'walker', zone_id: 'S0' }],
    deal_starting_equipment: false,
  });
  advanceToZombiePhase(smA, stateA);

  const planA = zeA.computeMovePlan('S0');
  zeA.executeZombieAct1();
  console.log('  [Q11 Case A (LOS 3 away vs Corner 4 Noise)]:', {
    target_reason: planA.target_reason,
    target_zones: planA.target_zones,
    next_step_zones: planA.next_step_zones,
    walker_final_zone: stateA.zombies[0].zone_id,
  });
  assert.equal(planA.target_reason, 'LOS');
  assert.deepEqual(planA.target_zones, ['S3']);
  assert.equal(stateA.zombies[0].zone_id, 'S1');

  // ---- Case B: Open detour beats shorter closed door; All-closed fallback stops at closed door ----
  // S0 --(DOOR N, CLOSED)--> ROOM_T (survivor inside; dist 1 if door open)
  // S0 --E--> S1 --N--> S2 --(DOOR W, OPEN)--> ROOM_T (open detour dist 3!)
  const busB = new EventBus();
  const stateB = new GameState();
  const smB = new StateMachine(stateB, busB);
  const zeB = new ZombieEngine(stateB, smB, busB, { gameData });

  smB.setupGame({
    survivors: [
      { ...gameData.survivors.survivorsById.get('phil'), zone_id: 'ROOM_T' },
      { ...gameData.survivors.survivorsById.get('amy'), zone_id: 'ROOM_T' },
    ],
    zones: [
      { zone_id: 'S0', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'S1', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'S2', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'ROOM_T', zone_type: ZONE_TYPES.BUILDING, building_id: 'B1', tile_ids: ['1B'] },
    ],
    edges: [
      { from: 'S0', to: 'ROOM_T', direction: 'N', edge_type: EDGE_TYPES.DOOR, is_open: false },
      { from: 'S0', to: 'S1', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'S1', to: 'S2', direction: 'N', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'S2', to: 'ROOM_T', direction: 'W', edge_type: EDGE_TYPES.DOOR, is_open: true },
    ],
    buildings: [{ building_id: 'B1', zone_ids: ['ROOM_T'], is_revealed: true }],
    zombies: [{ id: 'w_detour', type: 'walker', zone_id: 'S0' }],
    deal_starting_equipment: false,
  });
  advanceToZombiePhase(smB, stateB);

  const planBOpen = zeB.computeMovePlan('S0');
  zeB.executeZombieAct1();
  console.log('  [Q11 Case B1 (Longer Open Detour beats Closed Door)]:', {
    assumed_doors_open: planBOpen.assumed_doors_open,
    distance: planBOpen.distance,
    next_step_zones: planBOpen.next_step_zones,
    walker_moved_to: stateB.zombies[0].zone_id,
  });
  assert.equal(planBOpen.assumed_doors_open, false);
  assert.equal(planBOpen.distance, 3);
  assert.equal(stateB.zombies[0].zone_id, 'S1');

  // Now close detour door S2<->ROOM_T and place walker back at S0 -> NO open path exists!
  setDoorOpen(stateB, 'S2', 'ROOM_T', false);
  stateB.zombies[0].zone_id = 'S0';
  const planBClosed = zeB.computeMovePlan('S0');
  const resClosed = zeB.executeZombieAct1();
  console.log('  [Q11 Case B2 (All Paths Blocked -> Assumed-Open Shortest Path, Stops at Closed Door)]:', {
    assumed_doors_open: planBClosed.assumed_doors_open,
    distance: planBClosed.distance,
    next_step_zones: planBClosed.next_step_zones,
    walker_stopped_at: stateB.zombies[0].zone_id,
    move_log: resClosed.log.moves[0],
  });
  assert.equal(planBClosed.assumed_doors_open, true);
  assert.equal(planBClosed.distance, 1);
  assert.deepEqual(planBClosed.next_step_zones, ['ROOM_T']);
  assert.equal(stateB.zombies[0].zone_id, 'S0'); // Stopped in place in front of closed door!
  assert.equal(resClosed.log.moves[0].blocked_by_closed_door, true);
});

// ---------------------------------------------------------------------------
// 3. Q12 Splitting & ADJ-03 Abomination
// ---------------------------------------------------------------------------
runTest('T3.1 Q12 Splitting & ADJ-03 Abomination: 3W + 1F split evenly to 2W+1F per path (NO Fatty escorts); Abomination NEVER splits and pauses on ABOMINATION_SPLIT_CHOICE', () => {
  // Diamond topology:
  //   Z_START --N--> Z_NORTH --E--> Z_TARGET (survivors)
  //   Z_START --S--> Z_SOUTH --E--> Z_TARGET (survivors)
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const ze = new ZombieEngine(state, sm, bus, { gameData });

  sm.setupGame({
    survivors: [
      { ...gameData.survivors.survivorsById.get('phil'), zone_id: 'Z_TARGET' },
      { ...gameData.survivors.survivorsById.get('amy'), zone_id: 'Z_TARGET' },
    ],
    zones: [
      { zone_id: 'Z_START', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'Z_NORTH', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'Z_SOUTH', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'Z_TARGET', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
    ],
    edges: [
      { from: 'Z_START', to: 'Z_NORTH', direction: 'N', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'Z_START', to: 'Z_SOUTH', direction: 'S', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'Z_NORTH', to: 'Z_TARGET', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'Z_SOUTH', to: 'Z_TARGET', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
    ],
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'Z_START' },
      { id: 'w2', type: 'walker', zone_id: 'Z_START' },
      { id: 'w3', type: 'walker', zone_id: 'Z_START' },
      { id: 'f1', type: 'fatty', zone_id: 'Z_START' },
      { id: 'abom1', type: 'abomination', zone_id: 'Z_START' },
    ],
    deal_starting_equipment: false,
  });

  const poolBefore = { ...state.miniature_pool };
  advanceToZombiePhase(sm, state);

  // Act 1 splits 3W+1F into 2W+1F per path, then pauses on ADJ-03 ABOMINATION_SPLIT_CHOICE!
  const paused = ze.executeZombieAct1();
  console.log('  [Q12 & ADJ-03 Abomination Pause]:', {
    status: paused.status,
    prompt_type: paused.pending_input.prompt_type,
    zombie_id: paused.pending_input.payload.zombie_id,
    allowed_choices: paused.pending_input.payload.allowed_choices,
  });
  assert.equal(paused.status, 'PENDING_INPUT');
  assert.equal(paused.pending_input.prompt_type, PENDING_INPUT_TYPES.ABOMINATION_SPLIT_CHOICE);
  assert.deepEqual(paused.pending_input.payload.allowed_choices, ['Z_NORTH', 'Z_SOUTH']);

  // Player picks Z_SOUTH for Abomination
  const resumed = ze.resolvePendingInput('Z_SOUTH');
  const countByType = (zoneId) => {
    const counts = { walker: 0, fatty: 0, abomination: 0 };
    for (const z of state.getZombiesInZone(zoneId)) counts[z.type] = (counts[z.type] || 0) + 1;
    return counts;
  };

  const northCounts = countByType('Z_NORTH');
  const southCounts = countByType('Z_SOUTH');
  console.log('  [Q12 Split Results]:', {
    status: resumed.status,
    Z_NORTH: northCounts,
    Z_SOUTH: southCounts,
    pool_before: poolBefore,
    pool_after: state.miniature_pool,
  });

  assert.equal(resumed.status, 'RESOLVED');
  assert.deepEqual(northCounts, { walker: 2, fatty: 1, abomination: 0 });
  assert.deepEqual(southCounts, { walker: 2, fatty: 1, abomination: 1 });
  // Pool deducted ONLY +1 Walker (3->4) and +1 Fatty (1->2), NO escort Walkers!
  assert.equal(state.miniature_pool.walker, poolBefore.walker - 1);
  assert.equal(state.miniature_pool.fatty, poolBefore.fatty - 1);
  assert.equal(state.miniature_pool.abomination, poolBefore.abomination);
});

// ---------------------------------------------------------------------------
// 4. Q13 Feeding Frenzy & Runner Act 2
// ---------------------------------------------------------------------------
runTest('T4.1 Q13 Feeding Frenzy & Runner Act 2: All 6 zombies spend Act 1 attacking (remaining 4 do NOT move); in STATE_03B_RUNNER_ACT_2 both Runners move 1 zone', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const ze = new ZombieEngine(state, sm, bus, { gameData });

  sm.setupGame({
    survivors: [
      { ...gameData.survivors.survivorsById.get('amy'), zone_id: 'S1' },
      { ...gameData.survivors.survivorsById.get('phil'), zone_id: 'S3' },
    ],
    zones: [
      { zone_id: 'S1', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'S2', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'S3', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
    ],
    edges: [
      { from: 'S1', to: 'S2', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'S2', to: 'S3', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
    ],
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'S1' },
      { id: 'w2', type: 'walker', zone_id: 'S1' },
      { id: 'w3', type: 'walker', zone_id: 'S1' },
      { id: 'f1', type: 'fatty', zone_id: 'S1' },
      { id: 'r1', type: 'runner', zone_id: 'S1' },
      { id: 'r2', type: 'runner', zone_id: 'S1' },
    ],
    deal_starting_equipment: false,
  });

  advanceToZombiePhase(sm, state);

  // Act 1: All 6 zombies attack Amy (Amy has 0 equipment, dies after 2 wounds; remaining 4 zombies do NOT move!)
  const act1Res = ze.executeZombieAct1();
  const afterAct1S1 = state.getZombiesInZone('S1').map((z) => z.id);
  const afterAct1S2 = state.getZombiesInZone('S2').map((z) => z.id);
  console.log('  [Q13 After STATE_03A_ZOMBIE_ACT_1 (Feeding Frenzy)]:', {
    status: act1Res.status,
    amy_alive: state.getSurvivor('amy').is_alive,
    zombies_still_in_S1: afterAct1S1,
    zombies_in_S2: afterAct1S2,
  });
  assert.equal(act1Res.status, 'RESOLVED');
  assert.equal(state.getSurvivor('amy').is_alive, false);
  assert.equal(afterAct1S1.length, 6); // ALL 6 stayed in S1 (Feeding Frenzy!)
  assert.equal(afterAct1S2.length, 0);

  // Transition to STATE_03B_RUNNER_ACT_2 -> 2 Runners now see Phil in S3 and move to S2!
  sm.completeZombieAct1();
  assert.equal(state.current_phase, PHASES.STATE_03B_RUNNER_ACT_2);
  const act2Res = ze.executeRunnerAct2();
  const afterAct2S1 = state.getZombiesInZone('S1').map((z) => z.id);
  const afterAct2S2 = state.getZombiesInZone('S2').map((z) => z.id);
  console.log('  [Q13 After STATE_03B_RUNNER_ACT_2]:', {
    status: act2Res.status,
    zombies_in_S1: afterAct2S1,
    runners_moved_to_S2: afterAct2S2,
  });
  assert.equal(act2Res.status, 'RESOLVED');
  assert.deepEqual(afterAct2S1.sort(), ['f1', 'w1', 'w2', 'w3']);
  assert.deepEqual(afterAct2S2.sort(), ['r1', 'r2']);
});

// ---------------------------------------------------------------------------
// 5. ADJ-04 & ADJ-15 Spawning, Fatty Escorts, 2nd Abomination, Pool Exhaustion, Manhole, Building Spawn & Reshuffle
// ---------------------------------------------------------------------------
runTest('T5.1 ADJ-04 & ADJ-15 Spawning: Fatty+2W, 2nd Abom->1F+2W, Walker pool exhaustion -> INT_EXTRA_ACTIVATION, Manhole occupied-tiles only, and ADJ-15 deferred card discard on reshuffle', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const ze = new ZombieEngine(state, sm, bus, { gameData, rng: createDeterministicRng(99) });

  const extraActEvents = [];
  const reshuffleEvents = [];
  bus.on(EVENTS.EXTRA_ACTIVATION_TRIGGERED, (e) => extraActEvents.push(e.payload));
  bus.on(EVENTS.ZOMBIE_DECK_RESHUFFLED, (e) => reshuffleEvents.push(e.payload));

  sm.setupGame({
    survivors: [
      { ...gameData.survivors.survivorsById.get('phil'), zone_id: 'Z_MULTI_1B_2B' },
      { ...gameData.survivors.survivorsById.get('amy'), zone_id: 'Z_MULTI_1B_2B' },
    ],
    zones: [
      { zone_id: 'Z_SPAWN', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'], manhole_count: 0 },
      { zone_id: 'Z_MULTI_1B_2B', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B', '2B'], manhole_count: 0 },
      { zone_id: 'Z_MH_1B', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'], manhole_count: 1 },
      { zone_id: 'Z_MH_2B', zone_type: ZONE_TYPES.STREET, tile_ids: ['2B'], manhole_count: 2 },
      { zone_id: 'Z_MH_3B_EMPTY', zone_type: ZONE_TYPES.STREET, tile_ids: ['3B'], manhole_count: 1 },
      { zone_id: 'Z_FAR', zone_type: ZONE_TYPES.STREET, tile_ids: ['3B'], manhole_count: 0 },
    ],
    edges: [
      { from: 'Z_SPAWN', to: 'Z_MULTI_1B_2B', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'Z_MULTI_1B_2B', to: 'Z_MH_1B', direction: 'N', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'Z_MULTI_1B_2B', to: 'Z_MH_2B', direction: 'S', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'Z_MH_2B', to: 'Z_MH_3B_EMPTY', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
    ],
    mission: {
      mission_id: 'M_SPAWN_TEST',
      spawn_zones_clockwise: ['Z_SPAWN'],
    },
    zombie_deck: [41], // Card #41 = Manhole (Yellow: 2 Walkers per manhole!)
    shuffle_decks: false,
    deal_starting_equipment: false,
  });

  // Raise Phil to YELLOW (7 XP) so team_max_danger_level === YELLOW
  sm.beginPlayersPhase();
  sm.grantXp('phil', 7);
  sm.selectActiveSurvivor('phil');
  sm.endActiveSurvivorActivation();
  sm.selectActiveSurvivor('amy');
  sm.endActiveSurvivorActivation();
  sm.endPlayersPhase();
  sm.completeZombieAct1();
  sm.completeRunnerAct2();
  assert.equal(state.current_phase, PHASES.STATE_03C_ZOMBIE_SPAWN);
  assert.equal(state.team_max_danger_level, DANGER_LEVELS.YELLOW);

  // ---- Part A: Manhole Card (#41 at YELLOW = 2 Walkers per manhole on occupied tiles 1B & 2B only!) ----
  const mhRes = ze.executeSpawnPhase(['Z_SPAWN']);
  console.log('  [Q15 Manhole Spawn (Survivors on multi-tile 1B+2B; tile 3B empty)]:', {
    Z_SPAWN_count: state.getZombieCountInZone('Z_SPAWN'),
    Z_MH_1B_1manhole: state.getZombieCountInZone('Z_MH_1B'),
    Z_MH_2B_2manholes: state.getZombieCountInZone('Z_MH_2B'),
    Z_MH_3B_EMPTY_unoccupied_tile: state.getZombieCountInZone('Z_MH_3B_EMPTY'),
    card_41_in_discard: state.zombie_discard.includes(41),
  });
  assert.equal(mhRes.status, 'RESOLVED');
  assert.equal(state.getZombieCountInZone('Z_SPAWN'), 0); // Original spawn zone spawns 0!
  assert.equal(state.getZombieCountInZone('Z_MH_1B'), 2); // 2 * 1 manhole
  assert.equal(state.getZombieCountInZone('Z_MH_2B'), 4); // 2 * 2 manholes
  assert.equal(state.getZombieCountInZone('Z_MH_3B_EMPTY'), 0); // Unoccupied tile 3B spawns 0!
  assert.deepEqual(state.zombie_discard, [41]);

  // ---- Part B: Fatty Spawn (+2 Walkers) & 2nd Abomination Replacement (1 Fatty + 2 Walkers) ----
  const countZone = (zId) => {
    const out = { walker: 0, fatty: 0, abomination: 0 };
    for (const z of state.getZombiesInZone(zId)) out[z.type] = (out[z.type] || 0) + 1;
    return out;
  };
  ze.spawnZombies('Z_FAR', 'fatty', 1); // -> 1 Fatty + 2 Walkers
  const afterFatty = countZone('Z_FAR');
  ze.spawnZombies('Z_FAR', 'abomination', 1); // 1st Abomination -> placed normally
  ze.spawnZombies('Z_FAR', 'abomination', 1); // 2nd Abomination -> replaced by 1 Fatty + 2 Walkers!
  const after2ndAbom = countZone('Z_FAR');

  console.log('  [NODE_H4_04 Fatty Escorts & 2nd Abomination Replacement]:', {
    after_1_fatty: afterFatty,
    after_1st_and_2nd_abomination: after2ndAbom,
    abomination_pool: state.miniature_pool.abomination,
  });
  assert.deepEqual(afterFatty, { walker: 2, fatty: 1, abomination: 0 });
  assert.deepEqual(after2ndAbom, { walker: 4, fatty: 2, abomination: 1 });
  assert.equal(state.miniature_pool.abomination, 0);

  // ---- Part C: ADJ-04 Walker Pool Exhaustion -> INT_EXTRA_ACTIVATION + ADJ-15 Reshuffle Timing ----
  // Drain walker pool down to 1 remaining, then put card #28 (Red: 5 Walkers) on top and cards [1, 2] in discard
  // Actually let's test BOTH: empty zombie_deck reshuffles zombie_discard, AND resolving card stays OUT of discard until done!
  state.miniature_pool.walker = 1;
  state.zombie_deck = [];
  state.zombie_discard = [37, 28]; // Card #37 = Extra Activation Walkers; Card #28 at BLUE = 2 Walkers (at YELLOW = Abom, at RED = 5 Walkers)
  // Raise Phil to RED (43 XP) so Card #28 spawns 5 Walkers -> hits pool exhaustion (1 remaining, 4 short)!
  sm.grantXp('phil', 36); // 7 -> 43 XP (RED)
  assert.equal(state.team_max_danger_level, DANGER_LEVELS.RED);

  // Use deterministic deck setup: empty deck, discard has ONLY [28] so reshuffle draws 28 deterministically!
  state.zombie_deck = [];
  state.zombie_discard = [28];

  // Track discard state AT THE EXACT MOMENT Extra Activation fires (mid-resolution of Card #28!)
  let discardDuringExtraAct = null;
  bus.on(EVENTS.EXTRA_ACTIVATION_TRIGGERED, () => {
    discardDuringExtraAct = [...state.zombie_discard];
  });

  // Put a Walker in Z_SPAWN (adjacent to survivors in Z_MULTI_1B_2B) so Extra Activation visibly moves it!
  const spawnRes = ze.executeSpawnPhase(['Z_SPAWN']);
  console.log('  [ADJ-04 Pool Exhaustion + ADJ-15 Deferred Discard on Reshuffle]:', {
    status: spawnRes.status,
    reshuffles_triggered: reshuffleEvents.length,
    extra_activations: extraActEvents,
    walker_pool_now: state.miniature_pool.walker,
    discard_DURING_extra_activation_resolution: discardDuringExtraAct,
    discard_AFTER_resolution_complete: state.zombie_discard,
  });

  assert.equal(reshuffleEvents.length, 1); // Reshuffled immediately when deck was empty!
  assert.equal(state.miniature_pool.walker, 0); // Last 1 Walker placed
  assert.ok(extraActEvents.some((e) => e.zombie_type === 'walker' && e.reason === 'SPAWN_POOL_EXHAUSTED'));
  assert.deepEqual(discardDuringExtraAct, []); // ADJ-15: Card #28 NOT in discard while resolving!
  assert.deepEqual(state.zombie_discard, [28]); // ADJ-15: Card #28 enters discard ONLY after resolution finishes!
});

console.log(`=== SUMMARY: ${passedCount} passed, ${failedCount} failed ===`);
if (failedCount > 0) {
  process.exit(1);
}
