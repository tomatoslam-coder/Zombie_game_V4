/**
 * Milestone 1A Verification Suite — Headless Core Engine (Zero UI)
 *
 * Proves:
 * 1. STATE_00_SETUP initializes 2..6 survivors (including ADJ-07 2-survivor gear),
 *    miniature_pool (40/16/8/1), noise_token_pool_max (18), and auto-transitions
 *    to STATE_01_TURN_START (turn_number === 1).
 * 2. Full closed turn cycle (STATE_01 -> STATE_02 -> STATE_03A -> STATE_03B
 *    -> STATE_03C -> STATE_04 -> STATE_01) increments turn_number to 2, resets
 *    survivor AP/flags, clears non-permanent noise_tokens while preserving
 *    permanent_noise_tokens, auto-reloads weapons, and emits real EventBus
 *    events at every transition.
 * 3. interrupt_stack pauses on PENDING_INPUT (ADJ-02, ADJ-03), blocks illegal
 *    transitions while paused, resumes LIFO back to the exact interrupted state,
 *    and CHECK_WIN_LOSS immediately halts the loop into STATE_99_GAME_OVER on
 *    both LOSS (alive === 0) and WIN (all mission objectives completed).
 * 4. Fail-Loudly guarantees across EventBus, GameState, and StateMachine.
 */

import assert from 'node:assert/strict';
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

let passedCount = 0;
let failedCount = 0;

function runTest(name, fn) {
  try {
    fn();
    passedCount += 1;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failedCount += 1;
    console.error(`[FAIL] ${name}`);
    console.error(err);
  }
}

function createDeterministicRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function buildStandardConfig(survivorCount = 4) {
  const roster = [
    { id: 'phil', name: 'Phil', skills: { blue: 'Starts with a Pistol' } },
    { id: 'amy', name: 'Amy', skills: { blue: '+1 free Move Action' } },
    { id: 'ned', name: 'Ned', skills: { blue: '+1 free Search Action' } },
    { id: 'wanda', name: 'Wanda', skills: { blue: '2 Zones per Move Action' } },
    { id: 'doug', name: 'Doug', skills: { blue: 'Matching Set!' } },
    { id: 'josh', name: 'Josh', skills: { blue: 'Slippery' } },
  ].slice(0, survivorCount);

  return {
    survivors: roster,
    zones: [
      {
        zone_id: 'Z_STREET_START',
        zone_type: ZONE_TYPES.STREET,
        tile_ids: ['1B'],
        manhole_count: 1,
        noise_tokens: 0,
        permanent_noise_tokens: 0,
      },
      {
        zone_id: 'Z_STREET_EXIT',
        zone_type: ZONE_TYPES.STREET,
        tile_ids: ['1B', '2B'],
        manhole_count: 0,
        noise_tokens: 0,
        permanent_noise_tokens: 7, // e.g. Mission 07 style permanent noise
      },
      {
        zone_id: 'Z_ROOM_1',
        zone_type: ZONE_TYPES.BUILDING,
        building_id: 'B1',
        tile_ids: ['1B'],
        manhole_count: 0,
        noise_tokens: 0,
        permanent_noise_tokens: 0,
      },
    ],
    edges: [
      {
        from: 'Z_STREET_START',
        to: 'Z_STREET_EXIT',
        direction: 'E',
        edge_type: EDGE_TYPES.OPEN,
        is_open: true,
      },
      {
        from: 'Z_STREET_START',
        to: 'Z_ROOM_1',
        direction: 'N',
        edge_type: EDGE_TYPES.DOOR,
        is_open: false,
      },
    ],
    buildings: [
      {
        building_id: 'B1',
        zone_ids: ['Z_ROOM_1'],
        is_revealed: false,
      },
    ],
    mission: {
      mission_id: 'M01',
      ultrared_enabled: false,
      spawn_zones_clockwise: ['Z_STREET_EXIT'],
      objectives: [
        { id: 'obj_1', zone_id: 'Z_ROOM_1', completed: false },
        { id: 'obj_2', zone_id: 'Z_STREET_EXIT', completed: false },
      ],
    },
    rng: createDeterministicRng(20261227),
  };
}

console.log('=== Zombicide V4 Milestone 1A: Headless Core Loop Verification ===');

// ---------------------------------------------------------------------------
// 1. STATE_00_SETUP & SSOT Invariants (2..6 survivors, pools, auto-transition)
// ---------------------------------------------------------------------------
runTest('T1.1 STATE_00_SETUP initializes 2-survivor ADJ-07 gear, pools (40/16/8/1, noise 18), and auto-transitions to STATE_01_TURN_START (turn 1)', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);

  const recorded = [];
  bus.on(EVENTS.GAME_SETUP_COMPLETED, (e) => recorded.push(e));
  bus.on(EVENTS.PHASE_CHANGED, (e) => recorded.push(e));
  bus.on(EVENTS.TURN_STARTED, (e) => recorded.push(e));

  sm.setupGame(buildStandardConfig(2));

  assert.equal(state.current_phase, PHASES.STATE_01_TURN_START);
  assert.equal(state.turn_number, 1);
  assert.equal(state.first_player_index, 0);
  assert.equal(state.survivor_count, 2);
  assert.equal(state.team_max_danger_level, DANGER_LEVELS.BLUE);
  assert.deepEqual(state.miniature_pool, {
    walker: 40,
    runner: 16,
    fatty: 8,
    abomination: 1,
  });
  assert.equal(state.noise_token_pool_max, 18);
  assert.equal(state.getRemainingNoiseTokenPool(), 11); // 18 - 7 permanent noise
  assert.equal(state.zombie_deck.length, 42);
  assert.equal(state.equipment_deck.length, 63); // 62 base + 1 un-dealt core weapon (ADJ-07)
  assert.deepEqual(state.pimpmobile_pool, ['evil_twins', 'ma_shotgun']);

  // ADJ-07: 2-survivor setup deals 2 from {fire_axe, crowbar, pistol} and NEVER pan
  const dealtIds = state.survivors.map((s) => s.hand_slots[0].card_id);
  assert.equal(dealtIds.length, 2);
  for (const id of dealtIds) {
    assert.ok(['fire_axe', 'crowbar', 'pistol'].includes(id), `Unexpected 2P starting card: ${id}`);
    assert.notEqual(id, 'pan');
  }

  // Verify real events emitted in exact order
  assert.deepEqual(
    recorded.map((e) => e.event),
    [EVENTS.GAME_SETUP_COMPLETED, EVENTS.PHASE_CHANGED, EVENTS.TURN_STARTED]
  );
  assert.equal(recorded[1].payload.from, PHASES.STATE_00_SETUP);
  assert.equal(recorded[1].payload.to, PHASES.STATE_01_TURN_START);
  assert.equal(recorded[2].payload.turn_number, 1);
});

runTest('T1.2 STATE_00_SETUP accepts up to 6 survivors and rejects invalid counts (1 or 7), non-zero first_player_index, and diagonal edges (ADJ-05)', () => {
  // 6 survivors succeeds
  const bus6 = new EventBus();
  const state6 = new GameState();
  const sm6 = new StateMachine(state6, bus6);
  sm6.setupGame(buildStandardConfig(6));
  assert.equal(state6.survivor_count, 6);
  assert.equal(state6.current_phase, PHASES.STATE_01_TURN_START);
  assert.equal(state6.turn_number, 1);

  // 1 survivor fails loudly
  assert.throws(() => {
    const sm = new StateMachine(new GameState(), new EventBus());
    sm.setupGame(buildStandardConfig(1));
  }, /ADJ-01/);

  // 7 survivors fails loudly
  assert.throws(() => {
    const sm = new StateMachine(new GameState(), new EventBus());
    const cfg = buildStandardConfig(6);
    cfg.survivors.push({ id: 'extra_7', name: 'Extra' });
    sm.setupGame(cfg);
  }, /ADJ-01/);

  // Non-zero first_player_index fails loudly
  assert.throws(() => {
    const sm = new StateMachine(new GameState(), new EventBus());
    const cfg = buildStandardConfig(2);
    cfg.first_player_index = 1;
    sm.setupGame(cfg);
  }, /ADJ-01/);

  // Diagonal edge direction fails loudly (ADJ-05)
  assert.throws(() => {
    const sm = new StateMachine(new GameState(), new EventBus());
    const cfg = buildStandardConfig(2);
    cfg.edges.push({
      from: 'Z_STREET_START',
      to: 'Z_ROOM_1',
      direction: 'NE',
      edge_type: EDGE_TYPES.OPEN,
    });
    sm.setupGame(cfg);
  }, /ADJ-05/);
});

// ---------------------------------------------------------------------------
// 2. Full Closed Turn Cycle (STATE_01 -> STATE_02 -> STATE_03A -> 03B -> 03C -> 04 -> 01)
// ---------------------------------------------------------------------------
runTest('T2.1 Full closed turn cycle increments turn_number to 2, resets AP/flags, clears non-permanent noise, preserves permanent noise, auto-reloads weapons, and emits EventBus events at every transition', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);

  const eventTrace = [];
  const phaseTrace = [];
  for (const eventName of bus.getRegisteredEvents()) {
    bus.on(eventName, (env) => {
      eventTrace.push(env.event);
      if (env.event === EVENTS.PHASE_CHANGED) {
        phaseTrace.push(`${env.payload.from}->${env.payload.to}`);
      }
    });
  }

  sm.setupGame(buildStandardConfig(3));
  assert.equal(state.turn_number, 1);
  assert.equal(state.current_phase, PHASES.STATE_01_TURN_START);

  // Give Phil an unloaded Sawed-off to verify STATE_04 auto-reload
  const phil = state.getSurvivor('phil');
  phil.reserve_slots.push({
    card_id: 'sawed_off',
    is_wound: false,
    requires_reload: true,
    is_loaded: false,
  });

  // STATE_01_TURN_START -> STATE_02_PLAYERS_PHASE
  sm.beginPlayersPhase();
  assert.equal(state.current_phase, PHASES.STATE_02_PLAYERS_PHASE);

  // Free activation ordering (ADJ-01): activate Ned -> Amy -> Phil
  sm.selectActiveSurvivor('ned');
  sm.spendSurvivorAp('ned', 1);
  state.getSurvivor('ned').searched_this_turn = true;
  // Add noise tokens up to and beyond 18-pool cap (7 permanent + 11 added = 18 max)
  const noise1 = sm.addNoise('Z_STREET_START', 15);
  assert.equal(noise1.added, 11);
  assert.equal(noise1.remaining_pool, 0);
  assert.equal(state.getZone('Z_STREET_START').noise_tokens, 11);
  // Level Ned to YELLOW (7 XP) -> immediate +1 AP this turn and 4 AP next turn
  sm.grantXp('ned', 7);
  assert.equal(state.getSurvivor('ned').danger_level, DANGER_LEVELS.YELLOW);
  assert.equal(state.getSurvivor('ned').ap_remaining, 3); // 3 - 1 + 1 immediate = 3
  assert.equal(state.team_max_danger_level, DANGER_LEVELS.YELLOW);
  sm.endActiveSurvivorActivation();

  // Premature endPlayersPhase must fail loudly while Amy & Phil haven't activated
  assert.throws(() => sm.endPlayersPhase(), /until all alive survivors activate/);

  sm.selectActiveSurvivor('amy');
  sm.endActiveSurvivorActivation();

  // Double-activating Amy in same turn must fail loudly
  assert.throws(() => sm.selectActiveSurvivor('amy'), /already activated/);

  sm.selectActiveSurvivor('phil');
  sm.endActiveSurvivorActivation();

  // STATE_02 -> STATE_03A -> STATE_03B -> STATE_03C -> STATE_04
  sm.endPlayersPhase();
  assert.equal(state.current_phase, PHASES.STATE_03A_ZOMBIE_ACT_1);

  sm.completeZombieAct1();
  assert.equal(state.current_phase, PHASES.STATE_03B_RUNNER_ACT_2);

  sm.completeRunnerAct2();
  assert.equal(state.current_phase, PHASES.STATE_03C_ZOMBIE_SPAWN);

  sm.completeZombieSpawn();
  assert.equal(state.current_phase, PHASES.STATE_04_END_PHASE);

  // Verify STATE_04_END_PHASE housekeeping:
  // 1) non-permanent noise cleared, permanent noise preserved
  assert.equal(state.getZone('Z_STREET_START').noise_tokens, 0);
  assert.equal(state.getZone('Z_STREET_EXIT').permanent_noise_tokens, 7);
  assert.equal(state.getRemainingNoiseTokenPool(), 11);
  // 2) Sawed-off auto-reloaded
  assert.equal(phil.reserve_slots[0].is_loaded, true);
  // 3) Single-player first_player_index stays 0
  assert.equal(state.first_player_index, 0);

  // STATE_04_END_PHASE -> STATE_01_TURN_START (Turn 2)
  sm.completeEndPhase();
  assert.equal(state.current_phase, PHASES.STATE_01_TURN_START);
  assert.equal(state.turn_number, 2);

  // Verify survivor AP & flags reset for Turn 2
  const ned = state.getSurvivor('ned');
  assert.equal(ned.has_activated_this_turn, false);
  assert.equal(ned.searched_this_turn, false);
  assert.equal(ned.ap_remaining, 4); // Yellow danger level -> 4 AP
  assert.equal(state.getSurvivor('amy').ap_remaining, 3); // Blue -> 3 AP
  assert.equal(state.getSurvivor('phil').ap_remaining, 3);

  // Verify exact closed loop phase transitions
  assert.deepEqual(phaseTrace, [
    'STATE_00_SETUP->STATE_01_TURN_START',
    'STATE_01_TURN_START->STATE_02_PLAYERS_PHASE',
    'STATE_02_PLAYERS_PHASE->STATE_03A_ZOMBIE_ACT_1',
    'STATE_03A_ZOMBIE_ACT_1->STATE_03B_RUNNER_ACT_2',
    'STATE_03B_RUNNER_ACT_2->STATE_03C_ZOMBIE_SPAWN',
    'STATE_03C_ZOMBIE_SPAWN->STATE_04_END_PHASE',
    'STATE_04_END_PHASE->STATE_01_TURN_START',
  ]);

  // Verify key lifecycle events fired
  assert.ok(eventTrace.includes(EVENTS.ZOMBIE_ACT_1_STARTED));
  assert.ok(eventTrace.includes(EVENTS.ZOMBIE_ACT_1_COMPLETED));
  assert.ok(eventTrace.includes(EVENTS.RUNNER_ACT_2_STARTED));
  assert.ok(eventTrace.includes(EVENTS.RUNNER_ACT_2_COMPLETED));
  assert.ok(eventTrace.includes(EVENTS.ZOMBIE_SPAWN_STARTED));
  assert.ok(eventTrace.includes(EVENTS.ZOMBIE_SPAWN_COMPLETED));
  assert.ok(eventTrace.includes(EVENTS.NOISE_CLEARED));
  assert.ok(eventTrace.includes(EVENTS.WEAPONS_AUTO_RELOADED));
  assert.ok(eventTrace.includes(EVENTS.TURN_ENDED));
});

// ---------------------------------------------------------------------------
// 3. LIFO interrupt_stack + PENDING_INPUT Pause/Resume (ADJ-02 & ADJ-03)
// ---------------------------------------------------------------------------
runTest('T3.1 interrupt_stack pauses on PENDING_INPUT (ADJ-02 & ADJ-03), blocks phase advancement, and resumes LIFO to exact interrupted state', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);

  const interruptLog = [];
  bus.on(EVENTS.INTERRUPT_PUSHED, (e) => interruptLog.push(`PUSH:${e.payload.frame.type}`));
  bus.on(EVENTS.PENDING_INPUT_REQUESTED, (e) => interruptLog.push(`PAUSE:${e.payload.request.prompt_type}`));
  bus.on(EVENTS.PENDING_INPUT_RESOLVED, (e) => interruptLog.push(`RESUME:${e.payload.request.prompt_type}`));
  bus.on(EVENTS.INTERRUPT_POPPED, (e) => interruptLog.push(`POP:${e.payload.frame.type}->${e.payload.returned_to_phase}`));

  sm.setupGame(buildStandardConfig(2));
  sm.beginPlayersPhase();
  sm.selectActiveSurvivor('phil');
  sm.endActiveSurvivorActivation();
  sm.selectActiveSurvivor('amy');
  sm.endActiveSurvivorActivation();
  sm.endPlayersPhase();

  assert.equal(state.current_phase, PHASES.STATE_03A_ZOMBIE_ACT_1);

  // Outer interrupt: INT_EXTRA_ACTIVATION during STATE_03A_ZOMBIE_ACT_1
  const outer = sm.pushInterrupt(INTERRUPT_TYPES.INT_EXTRA_ACTIVATION, { zombie_type: 'abomination' });
  assert.equal(state.interrupt_stack.length, 1);

  // ADJ-03: Pause for Abomination equidistant path choice
  const pathReq = sm.requestPendingInput(PENDING_INPUT_TYPES.ABOMINATION_PATH_CHOICE, {
    zone_id: 'Z_STREET_START',
    allowed_choices: ['PATH_NORTH', 'PATH_EAST'],
  });
  assert.equal(state.pending_input.id, pathReq.id);
  assert.equal(state.interrupt_stack[0].status, 'PAUSED_FOR_INPUT');

  // While paused, phase transition & popInterrupt MUST fail loudly
  assert.throws(() => sm.completeZombieAct1(), /PENDING_INPUT/);
  assert.throws(() => sm.popInterrupt(), /PENDING_INPUT/);

  // Invalid choice MUST fail loudly
  assert.throws(() => sm.resolvePendingInput({ choice: 'PATH_WEST' }), /Invalid choice/);

  // Valid ADJ-03 choice resumes outer interrupt
  sm.resolvePendingInput({ choice: 'PATH_EAST' });
  assert.equal(state.pending_input, null);
  assert.equal(state.interrupt_stack[0].status, 'ACTIVE');

  // Nested inner interrupt (LIFO): INT_SURVIVOR_DEATH triggered during outer interrupt
  const inner = sm.pushInterrupt(INTERRUPT_TYPES.INT_SURVIVOR_DEATH, { zone_id: 'Z_STREET_START', incoming_wounds: 2 });
  assert.equal(state.interrupt_stack.length, 2);
  assert.equal(inner.parent_interrupt_id, outer.id);

  // ADJ-02: Pause inside inner interrupt for manual wound allocation
  sm.requestPendingInput(PENDING_INPUT_TYPES.WOUND_ALLOCATION, {
    wounds: 2,
    survivor_ids: ['phil', 'amy'],
  });
  assert.throws(() => sm.popInterrupt(), /PENDING_INPUT/);

  sm.resolvePendingInput({ allocations: { phil: 1, amy: 1 } });
  assert.equal(state.pending_input, null);

  // Cannot advance phase while interrupts are still stacked
  assert.throws(() => sm.completeZombieAct1(), /interrupt_stack is non-empty/);

  // LIFO pop #1: inner INT_SURVIVOR_DEATH pops first
  const pop1 = sm.popInterrupt({ distributed: true });
  assert.equal(pop1.frame.id, inner.id);
  assert.equal(pop1.returned_to_phase, PHASES.STATE_03A_ZOMBIE_ACT_1);
  assert.equal(state.interrupt_stack.length, 1);

  // LIFO pop #2: outer INT_EXTRA_ACTIVATION pops second and returns to STATE_03A_ZOMBIE_ACT_1
  const pop2 = sm.popInterrupt({ moved_to: 'Z_STREET_EXIT' });
  assert.equal(pop2.frame.id, outer.id);
  assert.equal(pop2.returned_to_phase, PHASES.STATE_03A_ZOMBIE_ACT_1);
  assert.equal(state.interrupt_stack.length, 0);
  assert.equal(state.current_phase, PHASES.STATE_03A_ZOMBIE_ACT_1);

  // Now STATE_03A_ZOMBIE_ACT_1 can legally complete
  sm.completeZombieAct1();
  assert.equal(state.current_phase, PHASES.STATE_03B_RUNNER_ACT_2);

  assert.deepEqual(interruptLog, [
    'PUSH:INT_EXTRA_ACTIVATION',
    'PAUSE:ABOMINATION_PATH_CHOICE',
    'RESUME:ABOMINATION_PATH_CHOICE',
    'PUSH:INT_SURVIVOR_DEATH',
    'PAUSE:WOUND_ALLOCATION',
    'RESUME:WOUND_ALLOCATION',
    'POP:INT_SURVIVOR_DEATH->STATE_03A_ZOMBIE_ACT_1',
    'POP:INT_EXTRA_ACTIVATION->STATE_03A_ZOMBIE_ACT_1',
  ]);
});

// ---------------------------------------------------------------------------
// 4. CHECK_WIN_LOSS & Immediate Halt into STATE_99_GAME_OVER (LOSS & WIN)
// ---------------------------------------------------------------------------
runTest('T4.1 CHECK_WIN_LOSS halts immediately into STATE_99_GAME_OVER (LOSS) when alive survivors reach 0, and recomputes team_max_danger_level on death', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);

  let gameOverPayload = null;
  bus.on(EVENTS.GAME_OVER, (e) => {
    gameOverPayload = e.payload;
  });

  sm.setupGame(buildStandardConfig(2));
  sm.beginPlayersPhase();

  // Level Phil to ORANGE (19 XP)
  sm.grantXp('phil', 19);
  assert.equal(state.team_max_danger_level, DANGER_LEVELS.ORANGE);

  // Kill Phil -> team_max_danger_level must immediately fall back to BLUE (Amy)
  const afterFirstDeath = sm.killSurvivor('phil', 'ZOMBIE_ATTACK');
  assert.equal(afterFirstDeath, null);
  assert.equal(state.getAliveSurvivorCount(), 1);
  assert.equal(state.team_max_danger_level, DANGER_LEVELS.BLUE);
  assert.equal(state.current_phase, PHASES.STATE_02_PLAYERS_PHASE);

  // Kill Amy -> alive survivors === 0 -> immediate halt into STATE_99_GAME_OVER (LOSS)
  const afterSecondDeath = sm.killSurvivor('amy', 'ZOMBIE_ATTACK');
  assert.equal(state.current_phase, PHASES.STATE_99_GAME_OVER);
  assert.equal(afterSecondDeath.outcome, 'LOSS');
  assert.equal(afterSecondDeath.reason, 'ALL_SURVIVORS_DEAD');
  assert.deepEqual(gameOverPayload, afterSecondDeath);

  // Terminal state invariant: any further transition fails loudly
  assert.throws(() => sm.advancePhase(), /STATE_99_GAME_OVER/);
  assert.throws(() => sm.pushInterrupt(INTERRUPT_TYPES.INT_AAAHH_SPAWN), /STATE_99_GAME_OVER/);
});

runTest('T4.2 CHECK_WIN_LOSS halts immediately into STATE_99_GAME_OVER (WIN) when all mission objectives are completed', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);

  let gameOverPayload = null;
  bus.on(EVENTS.GAME_OVER, (e) => {
    gameOverPayload = e.payload;
  });

  sm.setupGame(buildStandardConfig(2));
  sm.beginPlayersPhase();

  assert.equal(sm.completeObjective('obj_1'), null);
  assert.equal(state.current_phase, PHASES.STATE_02_PLAYERS_PHASE);

  const winResult = sm.completeObjective('obj_2');
  assert.equal(state.current_phase, PHASES.STATE_99_GAME_OVER);
  assert.equal(winResult.outcome, 'WIN');
  assert.equal(winResult.reason, 'ALL_OBJECTIVES_COMPLETED');
  assert.deepEqual(gameOverPayload, winResult);

  // Terminal state fails loudly on any subsequent action
  assert.throws(() => sm.selectActiveSurvivor('phil'), /STATE_99_GAME_OVER/);
});

// ---------------------------------------------------------------------------
// 5. Fail-Loudly Contracts (EventBus strict registry & illegal transitions)
// ---------------------------------------------------------------------------
runTest('T5.1 Fail-Loudly: Unregistered EventBus events and illegal state skips throw explicit Errors', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);

  assert.throws(() => bus.on('unregistered:fake_event', () => {}), /Unregistered event/);
  assert.throws(() => bus.emit('unregistered:fake_event', {}), /Unregistered event/);

  sm.setupGame(buildStandardConfig(2));
  // Illegal skip: STATE_01_TURN_START -> STATE_03A_ZOMBIE_ACT_1
  assert.throws(() => sm.transitionTo(PHASES.STATE_03A_ZOMBIE_ACT_1), /Illegal transition/);
});

console.log(`\n=== SUMMARY: ${passedCount} passed, ${failedCount} failed ===`);
if (failedCount > 0) {
  process.exit(1);
}
