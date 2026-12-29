/**
 * Milestone 3 Verification Suite — Airtight Save/Load Serialization
 *
 * Proves:
 * 1. Full mid-turn round-trip (GameState + ActionEngine runtime + decks + unloaded weapons + wounds + noise pool).
 * 2. CRITICAL Mid-Interrupt Resume #1: CombatEngine RANGED_TARGET_PRIORITY_TIE serialized & resumed in a brand-new GameEngine.
 * 3. CRITICAL Mid-Interrupt Resume #2: ZombieEngine WOUND_ALLOCATION serialized & resumed in a brand-new GameEngine.
 * 4. Fail-loudly schema validation on incompatible/corrupted payloads.
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DataLoader } from '../src/core/DataLoader.js';
import { ENGINE_ACTIONS, GameEngine } from '../src/core/GameEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');

const gameData = new DataLoader(DATA_DIR).loadAll();

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`[PASS] ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`[FAIL] ${name}`);
    console.error(err);
    failed += 1;
  }
}

// =========================================================================
// TEST 1: Standard Mid-Turn Serialization Round-Trip
// =========================================================================
runTest('T1: Mid-turn exportSavePayload -> JSON -> loadFromSavePayload restores full state & ActionEngine runtime', () => {
  const engineA = new GameEngine({ gameData, rng: () => 0.25 });
  engineA.startMission('00', ['wanda', 'amy', 'doug', 'josh']);
  engineA.activateSurvivor('wanda');

  // Make noise first (consumes 1 physical noise token from 18-token pool)
  engineA.performAction(ENGINE_ACTIONS.MAKE_NOISE, {});

  // Search indoor room (triggers _freeSearchReorganizeEligible + _lastSearchDrawnCards, live right at save time)
  const searchRes = engineA.performAction(ENGINE_ACTIONS.SEARCH, {});
  assert.equal(searchRes.free_reorganize_available, true);

  // Inject an unloaded reload weapon + a Wounded card into Wanda's reserve slots
  // to verify both flags survive JSON round-trip identically within legal slot limits
  const wandaBefore = engineA._state.getSurvivor('wanda');
  wandaBefore.reserve_slots.push({
    card_id: 'sawed_off',
    requires_reload: true,
    is_loaded: false,
    is_wound: false,
  });
  wandaBefore.reserve_slots.push({
    card_id: 'wounded',
    requires_reload: false,
    is_loaded: true,
    is_wound: true,
  });
  wandaBefore.wounds_count = 1;

  const snapBefore = engineA.getSnapshot();
  const payload = engineA.exportSavePayload();
  assert.equal(payload.schema_version, '4.0');
  assert.equal(payload.mission_id, '00');
  assert.equal(payload.turn_number, snapBefore.turn_number);

  const jsonRoundTrip = JSON.parse(JSON.stringify(payload));

  // Restore into a completely fresh GameEngine
  const engineB = new GameEngine({ gameData, rng: () => 0.25 });
  let setupEventFired = false;
  engineB.on('game:setup_completed', (env) => {
    if (env.payload?.restored_from_save) setupEventFired = true;
  });

  const snapAfter = engineB.loadFromSavePayload(jsonRoundTrip);
  assert.equal(setupEventFired, true, 'loadFromSavePayload must emit game:setup_completed');
  assert.equal(snapAfter.turn_number, snapBefore.turn_number);
  assert.equal(snapAfter.current_phase, snapBefore.current_phase);
  assert.equal(snapAfter.active_survivor_id, 'wanda');
  assert.equal(snapAfter.noise_token_pool_remaining, snapBefore.noise_token_pool_remaining);
  assert.equal(snapAfter.equipment_deck_count, snapBefore.equipment_deck_count);
  assert.equal(snapAfter.zombie_deck_count, snapBefore.zombie_deck_count);
  assert.deepEqual(snapAfter.miniature_pool, snapBefore.miniature_pool);

  const wandaAfter = snapAfter.survivors.find((s) => s.id === 'wanda');
  assert.equal(wandaAfter.ap_remaining, 1);
  assert.equal(wandaAfter.wounds_count, 1);
  const sawedOff = wandaAfter.reserve_slots.find((c) => c.card_id === 'sawed_off');
  assert.ok(sawedOff && sawedOff.is_loaded === false, 'Unloaded weapon is_loaded=false must persist');
  const woundCard = wandaAfter.reserve_slots.find((c) => c.card_id === 'wounded');
  assert.ok(woundCard && woundCard.is_wound === true, 'Wounded card must persist');

  // Prove ActionEngine._freeSearchReorganizeEligible survived by executing FREE_REORGANIZE_AFTER_SEARCH
  const reorgRes = engineB.performAction(ENGINE_ACTIONS.FREE_REORGANIZE_AFTER_SEARCH, {
    layout: {
      hand_slots: wandaAfter.hand_slots,
      reserve_slots: wandaAfter.reserve_slots,
    },
  });
  assert.ok(reorgRes, 'FREE_REORGANIZE_AFTER_SEARCH must succeed on restored engine');
  assert.equal(engineB.getSnapshot().survivors.find((s) => s.id === 'wanda').ap_remaining, 1);

  console.log('  Restored T1 snapshot summary:', {
    mission_id: payload.mission_id,
    turn: snapAfter.turn_number,
    ap_remaining: wandaAfter.ap_remaining,
    noise_pool_remaining: snapAfter.noise_token_pool_remaining,
    unloaded_persisted: sawedOff.is_loaded === false,
    free_reorg_restored: true,
  });
});

// =========================================================================
// TEST 2A: CRITICAL Mid-Interrupt Resume — CombatEngine RANGED_TARGET_PRIORITY_TIE
// =========================================================================
runTest('T2A: Pause on CombatEngine RANGED_TARGET_PRIORITY_TIE -> JSON -> fresh engine -> resolvePendingInput()', () => {
  const engineA = new GameEngine({ gameData, rng: () => 0.5, rollFn: () => 6 }); // deterministic 6 -> guaranteed hit
  engineA.startMission('00', ['wanda', 'amy', 'doug', 'josh']);
  engineA.activateSurvivor('wanda');

  // Give Wanda a pistol (range 0-1, 1 die, 4+, dmg 1) and fire at Wanda's own zone where Amy, Doug, Josh stand -> 1 hit vs 3 other survivors => RANGED_TARGET_PRIORITY_TIE!
  const wanda = engineA._state.getSurvivor('wanda');
  wanda.hand_slots = [{ card_id: 'pistol', requires_reload: false, is_loaded: true, is_wound: false }];

  const attackRes = engineA.performAction(ENGINE_ACTIONS.RANGED_COMBAT, {
    weaponSlotIndices: [0],
    targetZoneId: wanda.zone_id,
  });

  assert.equal(attackRes.status, 'PENDING_INPUT');
  const snapPaused = engineA.getSnapshot();
  assert.equal(snapPaused.pending_input?.prompt_type, 'RANGED_TARGET_PRIORITY_TIE');

  // Serialize mid-interrupt and load into a brand-new GameEngine
  const jsonRoundTrip = JSON.parse(JSON.stringify(engineA.exportSavePayload()));
  assert.ok(jsonRoundTrip.runtime.combat_engine.pending_target_allocation, 'CombatEngine runtime must be serialized');

  const engineB = new GameEngine({ gameData, rng: () => 0.5, rollFn: () => 6 });
  const snapRestored = engineB.loadFromSavePayload(jsonRoundTrip);
  assert.equal(snapRestored.pending_input?.prompt_type, 'RANGED_TARGET_PRIORITY_TIE');

  // Resolve the pending target selection on the brand-new engine
  const resumeRes = engineB.resolvePendingInput('amy');
  const snapFinal = engineB.getSnapshot();
  assert.equal(snapFinal.pending_input, null, 'PENDING_INPUT must clear after resume');
  const amyAfter = snapFinal.survivors.find((s) => s.id === 'amy');
  assert.equal(amyAfter.wounds_count, 1, 'Chosen survivor Amy must receive 1 wound after resumed CombatEngine resolution');

  console.log('  T2A Ranged Tie Resume:', {
    resumed_status: resumeRes?.status || 'RESOLVED',
    amy_wounds: amyAfter.wounds_count,
    pending_input_after: snapFinal.pending_input,
  });
});

// =========================================================================
// TEST 2B: CRITICAL Mid-Interrupt Resume — ZombieEngine WOUND_ALLOCATION
// =========================================================================
runTest('T2B: Pause on ZombieEngine WOUND_ALLOCATION -> JSON -> fresh engine -> resolvePendingInput()', () => {
  const engineA = new GameEngine({ gameData, rng: () => 0.4, rollFn: () => 1 });
  engineA.startMission('00', ['wanda', 'amy', 'doug', 'josh']);

  // Place a Walker directly inside the starting room with all 4 survivors
  const startZoneId = engineA._state.getSurvivor('wanda').zone_id;
  engineA._state.zombies.push({
    id: 'z_walker_test_m3',
    type: 'walker',
    zone_id: startZoneId,
    actions_remaining: 1,
    has_acted_this_phase: false,
  });

  // End Players' Phase (forfeit all 4 survivors)
  for (const sid of ['wanda', 'amy', 'doug', 'josh']) {
    engineA.activateSurvivor(sid);
    engineA.performAction(ENGINE_ACTIONS.DO_NOTHING, {});
  }
  engineA.endPlayersPhase();

  // Run Zombie Phase -> must pause on WOUND_ALLOCATION (multiple survivors in startZoneId)
  const zRes = engineA.advanceZombiesPhaseToEnd();
  assert.equal(zRes.status, 'PENDING_INPUT');
  const snapPaused = engineA.getSnapshot();
  assert.equal(snapPaused.pending_input?.prompt_type, 'WOUND_ALLOCATION');

  // Serialize mid-ZombieEngine _taskStack and restore into a brand-new GameEngine
  const jsonRoundTrip = JSON.parse(JSON.stringify(engineA.exportSavePayload()));
  assert.ok(
    Array.isArray(jsonRoundTrip.runtime.zombie_engine.task_stack) &&
      jsonRoundTrip.runtime.zombie_engine.task_stack.length > 0,
    'ZombieEngine._taskStack must be serialized non-empty'
  );

  const engineB = new GameEngine({ gameData, rng: () => 0.4, rollFn: () => 1 });
  const snapRestored = engineB.loadFromSavePayload(jsonRoundTrip);
  assert.equal(snapRestored.pending_input?.prompt_type, 'WOUND_ALLOCATION');

  // Resolve WOUND_ALLOCATION on brand-new engine -> choose 'doug'
  engineB.resolvePendingInput('doug');

  // If ADJ-13 EQUIPMENT_DISCARD_ON_WOUND chains for Doug (because Doug holds equipment), resolve it too
  let snapAfterChoice = engineB.getSnapshot();
  if (snapAfterChoice.pending_input?.prompt_type === 'EQUIPMENT_DISCARD_ON_WOUND') {
    const discardChoice = snapAfterChoice.pending_input.payload.allowed_choices[0];
    engineB.resolvePendingInput(discardChoice);
    snapAfterChoice = engineB.getSnapshot();
  }

  const dougAfter = snapAfterChoice.survivors.find((s) => s.id === 'doug');
  assert.equal(dougAfter.wounds_count, 1, 'Doug must receive 1 wound after resumed ZombieEngine resolution');
  assert.equal(snapAfterChoice.pending_input, null, 'PENDING_INPUT must clear after resolution');

  // Continue Zombie Phase to completion without crash
  let guard = 0;
  while (
    engineB.getSnapshot().current_phase !== 'STATE_04_END_PHASE' &&
    engineB.getSnapshot().current_phase !== 'STATE_99_GAME_OVER' &&
    guard < 10
  ) {
    const step = engineB.advanceZombiesPhaseToEnd();
    if (step.status === 'PENDING_INPUT') {
      const pi = engineB.getSnapshot().pending_input;
      const firstChoice = pi?.payload?.allowed_choices?.[0];
      engineB.resolvePendingInput(firstChoice);
    }
    guard += 1;
  }
  assert.ok(
    engineB.getSnapshot().current_phase === 'STATE_04_END_PHASE' ||
      engineB.getSnapshot().current_phase === 'STATE_99_GAME_OVER',
    'Restored ZombieEngine must cleanly finish Zombie Phase'
  );

  console.log('  T2B Zombie Wound Resume:', {
    doug_wounds: dougAfter.wounds_count,
    final_phase: engineB.getSnapshot().current_phase,
  });
});

// =========================================================================
// TEST 3: Fail-Loudly Schema & Corruption Validation
// =========================================================================
runTest('T3: Incompatible schema_version and missing runtime fail loudly', () => {
  const engine = new GameEngine({ gameData });
  assert.throws(() => engine.loadFromSavePayload(null), /non-null object/);
  assert.throws(() => engine.loadFromSavePayload({ schema_version: '3.0' }), /Incompatible schema_version/);
  assert.throws(
    () => engine.loadFromSavePayload({ schema_version: '4.0', state: {}, runtime: {} }),
    /Missing "runtime\.state_machine"/
  );
  assert.throws(() => engine.exportSavePayload(), /STATE_00_SETUP/);
});

// =========================================================================
// TEST 4: Full-Inventory Search Overflow + Save/Load + 0-AP Reorganize
// =========================================================================
runTest('T4: Full-inventory Search stores _pendingSearchOverflow, survives Save/Load, and swaps cleanly for 0 AP', () => {
  const engineA = new GameEngine({ gameData, rng: () => 0.25 });
  engineA.startMission('00', ['wanda', 'amy', 'doug', 'josh']);
  engineA.activateSurvivor('wanda');

  // Fill all 5 inventory slots (2 hand + 3 reserve) and place a known card on top of equipment_deck
  const wanda = engineA._state.getSurvivor('wanda');
  wanda.hand_slots = [
    { card_id: 'pan', requires_reload: false, is_loaded: true, is_wound: false },
    { card_id: 'crowbar', requires_reload: false, is_loaded: true, is_wound: false },
  ];
  wanda.reserve_slots = [
    { card_id: 'water', requires_reload: false, is_loaded: true, is_wound: false },
    { card_id: 'rice', requires_reload: false, is_loaded: true, is_wound: false },
    { card_id: 'canned_food', requires_reload: false, is_loaded: true, is_wound: false },
  ];
  engineA._state.equipment_deck.unshift('katana');

  const searchRes = engineA.performAction(ENGINE_ACTIONS.SEARCH, {});
  assert.equal(searchRes.overflow_cards.length, 1);
  assert.equal(searchRes.overflow_cards[0].card_id, 'katana');

  // Serialize while overflow is pending and restore into a brand-new engine
  const jsonRoundTrip = JSON.parse(JSON.stringify(engineA.exportSavePayload()));
  assert.equal(jsonRoundTrip.runtime.action_engine.pending_search_overflow.length, 1);

  const engineB = new GameEngine({ gameData, rng: () => 0.25 });
  engineB.loadFromSavePayload(jsonRoundTrip);

  const wandaBeforeReorg = engineB.getSnapshot().survivors.find((s) => s.id === 'wanda');
  const apBefore = wandaBeforeReorg.ap_remaining;
  const discardBefore = engineB.getSnapshot().equipment_discard_count;

  // Swap newly drawn katana into Hand 1, omitting pan (which is reshuffle-excluded) & keeping crowbar/water/rice/canned_food -> wait: omit 'water' so it goes to equipment_discard!
  engineB.performAction(ENGINE_ACTIONS.FREE_REORGANIZE_AFTER_SEARCH, {
    layout: {
      hand_slots: [searchRes.overflow_cards[0], wandaBeforeReorg.hand_slots[1]],
      reserve_slots: [
        wandaBeforeReorg.hand_slots[0],
        wandaBeforeReorg.reserve_slots[1],
        wandaBeforeReorg.reserve_slots[2],
      ],
    },
  });

  const snapAfter = engineB.getSnapshot();
  const wandaAfter = snapAfter.survivors.find((s) => s.id === 'wanda');
  assert.equal(wandaAfter.ap_remaining, apBefore, 'Free reorganize after search must cost 0 AP');
  assert.equal(wandaAfter.hand_slots[0].card_id, 'katana', 'Overflow card katana must be kept in Hand 1');
  assert.equal(snapAfter.equipment_discard_count, discardBefore + 1, 'Unkept water must move to equipment_discard');
});

// =========================================================================
// TEST 5: Plenty of Ammo & Plenty of Shells Passive Re-roll (active_in_bag + Save/Load)
// =========================================================================
runTest('T5: Plenty of Ammo (reserve) triggers COMBAT_REROLL_CHOICE, survives Save/Load, and REROLL replaces initial miss', () => {
  // First roll = 1 (miss with Pistol 4+), second roll = 6 (hit!)
  const rollsQueueA = [1];
  const engineA = new GameEngine({
    gameData,
    rng: () => 0.5,
    rollFn: () => rollsQueueA.shift() ?? 1,
  });
  engineA.startMission('00', ['wanda', 'amy', 'doug', 'josh']);
  engineA.activateSurvivor('wanda');

  const wanda = engineA._state.getSurvivor('wanda');
  // Put a Walker in an adjacent LOS street or same zone (only Wanda in target zone -> clean zombie hit!)
  // Move other survivors out or target a street zone with 1 Walker
  const startZone = wanda.zone_id;
  // Move amy, doug, josh away so ranged shot hits Walker directly without friendly fire tie
  for (const sid of ['amy', 'doug', 'josh']) {
    engineA._state.getSurvivor(sid).zone_id = '1B:room_1';
  }
  engineA._state.zombies.push({
    id: 'z_walker_ammo_test',
    type: 'walker',
    zone_id: startZone,
    actions_remaining: 1,
    has_acted_this_phase: false,
  });

  // Equip Pistol in hand and Plenty of Ammo in RESERVE (active_in_bag)
  wanda.hand_slots = [{ card_id: 'pistol', requires_reload: false, is_loaded: true, is_wound: false }];
  wanda.reserve_slots = [{ card_id: 'plenty_of_ammo', requires_reload: false, is_loaded: true, is_wound: false }];

  const atkRes = engineA.performAction(ENGINE_ACTIONS.RANGED_COMBAT, {
    weaponSlotIndices: [0],
    targetZoneId: startZone,
  });

  assert.equal(atkRes.status, 'PENDING_INPUT');
  const snapPaused = engineA.getSnapshot();
  assert.equal(snapPaused.pending_input?.prompt_type, 'COMBAT_REROLL_CHOICE');
  assert.equal(snapPaused.pending_input.payload.source_card_id, 'plenty_of_ammo');
  assert.deepEqual(snapPaused.pending_input.payload.rolls, [1]);
  assert.equal(snapPaused.pending_input.payload.hits, 0);

  // Serialize mid-COMBAT_REROLL_CHOICE and load into a brand-new engine that rolls 6 on re-roll
  const jsonRoundTrip = JSON.parse(JSON.stringify(engineA.exportSavePayload()));
  assert.ok(jsonRoundTrip.runtime.combat_engine.pending_reroll_context, 'pending_reroll_context must be serialized');

  const engineB = new GameEngine({
    gameData,
    rng: () => 0.5,
    rollFn: () => 6,
  });
  engineB.loadFromSavePayload(jsonRoundTrip);

  const rerollRes = engineB.resolvePendingInput('REROLL');
  assert.equal(rerollRes.status, 'RESOLVED');
  assert.equal(rerollRes.rerolled, true);
  assert.deepEqual(rerollRes.rolls, [6]);
  assert.equal(rerollRes.hits, 1);
  assert.equal(rerollRes.kills.length, 1);
  assert.equal(engineB.getSnapshot().pending_input, null);
  assert.equal(
    engineB.getSnapshot().zombies.some((z) => z.id === 'z_walker_ammo_test'),
    false,
    'Walker must be killed by the re-rolled 6'
  );
});

console.log(`\n=== M3 SAVE/LOAD SUMMARY: ${passed} passed, ${failed} failed ===`);
if (failed > 0) process.exit(1);
