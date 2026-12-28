/**
 * Milestone 1D Verification Suite — HOOK-03 (Combat, Target Priority, Car Attack, XP & Level-Up)
 *
 * Uses deterministic injected dice rolls and prints actual computed state outputs to prove:
 * 1. Q6 Ranged Priority & Fatty Meat-Shield + Melee Free Assignment (never harms friendly survivors)
 * 2. Q7 Damage Threshold & Overflow (1-dmg cannot kill Fatty; 2-dmg kills only 1 Walker)
 * 3. ADJ-10 Same-Tier Allocation (PENDING_INPUT pause & resume for 2 Survivors and 2 Walkers)
 * 4. Q8 Instant Level-Up & Dynamic Danger Level + Orange 2-choose-1 skill + ADJ-12 >43 XP RED overflow
 * 5. Q9 & ADJ-11 Molotov & Goalie Mask (Goalie Mask blocks normal wound, CANNOT block Molotov; Abom +5 XP & pool return)
 * 6. Q14 Car Attack Step-by-Step (ADJ-09): 3 dice in origin, 3 dice in next, occupants safe, Josh priority, Fatty shields Runners, driver Phil gets XP
 */

import assert from 'node:assert/strict';
import { ActionEngine } from '../src/core/ActionEngine.js';
import { CombatEngine } from '../src/core/CombatEngine.js';
import { DataLoader } from '../src/core/DataLoader.js';
import { EVENTS, EventBus } from '../src/core/EventBus.js';
import {
  CAR_SEATS,
  DANGER_LEVELS,
  EDGE_TYPES,
  GameState,
  ZONE_TYPES,
} from '../src/core/GameState.js';
import { PENDING_INPUT_TYPES, StateMachine } from '../src/core/StateMachine.js';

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

function createScriptedRollFn(sequence) {
  let idx = 0;
  return () => {
    if (idx >= sequence.length) {
      throw new Error(`Scripted roll sequence exhausted at index ${idx}.`);
    }
    const val = sequence[idx];
    idx += 1;
    return val;
  };
}

const gameData = new DataLoader().loadAll();

function buildM1DScenario({
  survivors,
  zombies = [],
  cars = [],
  rolls = [6, 6, 6, 6, 6, 6],
  autoWireCarAttack = true,
  ultraredEnabled = false,
} = {}) {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const actions = new ActionEngine(state, sm, bus, gameData);
  const combat = new CombatEngine(state, sm, bus, {
    gameData,
    rollFn: createScriptedRollFn(rolls),
    autoWireCarAttack,
  });

  sm.setupGame({
    survivors: survivors ?? [
      { ...gameData.survivors.survivorsById.get('phil'), zone_id: 'STREET_1' },
      { ...gameData.survivors.survivorsById.get('ned'), zone_id: 'STREET_2' },
      { ...gameData.survivors.survivorsById.get('amy'), zone_id: 'STREET_1' },
      { ...gameData.survivors.survivorsById.get('josh'), zone_id: 'STREET_1' },
    ],
    zones: [
      { zone_id: 'STREET_1', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'STREET_2', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'STREET_3', zone_type: ZONE_TYPES.STREET, tile_ids: ['2B'] },
    ],
    edges: [
      { from: 'STREET_1', to: 'STREET_2', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'STREET_2', to: 'STREET_3', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
    ],
    cars,
    zombies,
    deal_starting_equipment: false,
    mission: {
      mission_id: 'M01_HOOK03_TEST',
      ultrared_enabled: ultraredEnabled,
      objectives: [{ id: 'obj_1', zone_id: 'STREET_3', completed: false }],
    },
  });

  sm.beginPlayersPhase();
  return { bus, state, sm, actions, combat };
}

console.log('=== Zombicide V4 Milestone 1D: HOOK-03 Combat, Car Attack & XP Verification ===\n');

// ---------------------------------------------------------------------------
// 1. Q6 Ranged Priority & Fatty Meat-Shield + Melee Free Assignment
// ---------------------------------------------------------------------------
runTest('T1.1 Q6 Ranged Priority (5 dmg-1 hits: Ned dies, 2 Walkers die, Fatty absorbs 1 hit, Runner untouched) + Melee 2-dmg kills Fatty freely without harming Ned', () => {
  // Part A: Phil fires Dual Submachine Guns (3*2 = 6 dice, accuracy 5+, dmg 1) with scripted 5 hits [5,5,6,5,6,1]
  // Target zone STREET_2 has: Ned (0 wounds), 2 Walkers, 1 Fatty, 1 Runner
  const scA = buildM1DScenario({
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'STREET_2' },
      { id: 'w2', type: 'walker', zone_id: 'STREET_2' },
      { id: 'f1', type: 'fatty', zone_id: 'STREET_2' },
      { id: 'r1', type: 'runner', zone_id: 'STREET_2' },
    ],
    rolls: [5, 5, 6, 5, 6, 1], // 5 hits out of 6 dice!
  });

  const phil = scA.state.getSurvivor('phil');
  phil.hand_slots.push(scA.actions.createCardInstance('submachine_gun'));
  phil.hand_slots.push(scA.actions.createCardInstance('submachine_gun'));
  scA.sm.selectActiveSurvivor('phil');

  const walkersPoolBefore = scA.state.miniature_pool.walker;
  const rangedRes = scA.combat.rangedAttack('phil', {
    weaponSlotIndices: [0, 1],
    targetZoneId: 'STREET_2',
  });

  const remainingZombiesA = scA.state.getZombiesInZone('STREET_2').map((z) => `${z.id}:${z.type}`);
  console.log('  [Q6 Ranged 5x dmg-1 hits]:', {
    total_dice: rangedRes.total_dice,
    rolls: rangedRes.rolls,
    hits: rangedRes.hits,
    noise_added_dual_wield: rangedRes.noise_added,
    ned_alive: scA.state.getSurvivor('ned').is_alive,
    kills: rangedRes.kills.map((k) => `${k.zombie_id}:${k.zombie_type}`),
    absorbed_hits: rangedRes.absorbed_hits,
    remaining_zombies: remainingZombiesA,
    walker_pool_before_after: [walkersPoolBefore, scA.state.miniature_pool.walker],
    phil_xp: phil.xp,
  });

  assert.equal(rangedRes.total_dice, 6);
  assert.equal(rangedRes.hits, 5);
  assert.equal(rangedRes.noise_added, 1); // Dual-wield still produces max 1 noise token
  assert.equal(scA.state.getSurvivor('ned').is_alive, false); // 2 hits killed Ned
  assert.deepEqual(rangedRes.kills.map((k) => k.zombie_id), ['w1', 'w2']); // 2 hits killed 2 Walkers
  assert.equal(rangedRes.absorbed_hits.length, 1); // 1 hit absorbed by Fatty
  assert.equal(rangedRes.absorbed_hits[0].zombie_type, 'fatty');
  assert.deepEqual(remainingZombiesA, ['f1:fatty', 'r1:runner']); // Fatty & Runner survive!
  assert.equal(scA.state.miniature_pool.walker, walkersPoolBefore + 2);
  assert.equal(phil.xp, 2);

  // Part B: Same zone Melee 2-dmg Fire Axe freely kills Fatty without harming teammate Ned!
  const scB = buildM1DScenario({
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'STREET_2' },
      { id: 'f1', type: 'fatty', zone_id: 'STREET_2' },
      { id: 'r1', type: 'runner', zone_id: 'STREET_2' },
    ],
    rolls: [4], // Fire Axe: 1 die, 4+, dmg 2 -> 1 hit!
  });
  const philB = scB.state.getSurvivor('phil');
  philB.zone_id = 'STREET_2'; // Same zone as Ned, w1, f1, r1
  philB.hand_slots.push(scB.actions.createCardInstance('fire_axe'));
  scB.sm.selectActiveSurvivor('phil');

  const meleeRes = scB.combat.meleeAttack('phil', {
    weaponSlotIndices: [0],
    targetZombieIds: ['f1'], // Freely target Fatty!
  });

  console.log('  [Q6 Melee 2-dmg Free Target (Fatty) with Ned in zone]:', {
    rolls: meleeRes.rolls,
    hits: meleeRes.hits,
    kills: meleeRes.kills.map((k) => `${k.zombie_id}:${k.zombie_type}`),
    ned_alive: scB.state.getSurvivor('ned').is_alive,
    ned_wounds: scB.state.getSurvivor('ned').wounds_count,
    remaining_zombies: scB.state.getZombiesInZone('STREET_2').map((z) => `${z.id}:${z.type}`),
  });

  assert.equal(scB.state.getSurvivor('ned').is_alive, true);
  assert.equal(scB.state.getSurvivor('ned').wounds_count, 0);
  assert.deepEqual(meleeRes.kills.map((k) => k.zombie_id), ['f1']);
  assert.deepEqual(scB.state.getZombiesInZone('STREET_2').map((z) => z.id), ['w1', 'r1']);
});

// ---------------------------------------------------------------------------
// 2. Q7 Damage Threshold & Overflow
// ---------------------------------------------------------------------------
runTest('T2.1 Q7 Damage Threshold & Overflow: 3 hits of 1-dmg Pistol cannot kill Fatty (0 kills); 1 hit of 2-dmg Fire Axe kills only 1 Walker (excess damage wasted)', () => {
  // Part A: 3 hits of 1-dmg Pistol (with +1 die Ranged + Dual Pistols -> (1+1)*2 = 4 dice -> [4,5,6,1] = 3 hits of dmg 1) vs Fatty
  const scA = buildM1DScenario({
    zombies: [{ id: 'f1', type: 'fatty', zone_id: 'STREET_2' }],
    rolls: [4, 5, 6, 1], // 3 hits of 1 dmg!
  });
  scA.state.getSurvivor('ned').zone_id = 'STREET_1'; // Keep STREET_2 strictly 1 Fatty (Q7)
  const phil = scA.state.getSurvivor('phil');
  phil.unlocked_skills.push('plus_1_die_ranged'); // (1 + 1) * 2 = 4 dice
  phil.hand_slots.push(scA.actions.createCardInstance('pistol'));
  phil.hand_slots.push(scA.actions.createCardInstance('pistol'));
  scA.sm.selectActiveSurvivor('phil');

  const pistolRes = scA.combat.rangedAttack('phil', {
    weaponSlotIndices: [0, 1],
    targetZoneId: 'STREET_2',
  });
  console.log('  [Q7 3x dmg-1 Pistol Hits vs Fatty]:', {
    total_dice: pistolRes.total_dice,
    hits: pistolRes.hits,
    damage_per_hit: pistolRes.damage_per_hit,
    kills: pistolRes.kills.length,
    absorbed_hits_count: pistolRes.absorbed_hits.length,
    fatty_still_alive: scA.state.getZombiesInZone('STREET_2').length === 1,
  });
  assert.equal(pistolRes.hits, 3);
  assert.equal(pistolRes.kills.length, 0);
  assert.equal(pistolRes.absorbed_hits.length, 3);
  assert.equal(scA.state.getZombiesInZone('STREET_2').length, 1);

  // Part B: 1 hit of 2-dmg Fire Axe vs 2 Walkers -> kills ONLY 1 Walker (excess 1 dmg wasted)
  const scB = buildM1DScenario({
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'STREET_1' },
      { id: 'w2', type: 'walker', zone_id: 'STREET_1' },
    ],
    rolls: [5], // 1 hit of 2 dmg
  });
  const philB = scB.state.getSurvivor('phil');
  philB.hand_slots.push(scB.actions.createCardInstance('fire_axe'));
  scB.sm.selectActiveSurvivor('phil');

  const axeRes = scB.combat.meleeAttack('phil', {
    weaponSlotIndices: [0],
    targetZombieIds: ['w1'],
  });
  console.log('  [Q7 1x dmg-2 Fire Axe Hit vs 2 Walkers]:', {
    hits: axeRes.hits,
    damage_per_hit: axeRes.damage_per_hit,
    kills: axeRes.kills.map((k) => k.zombie_id),
    remaining_walkers: scB.state.getZombiesInZone('STREET_1').map((z) => z.id),
  });
  assert.equal(axeRes.hits, 1);
  assert.equal(axeRes.kills.length, 1);
  assert.equal(scB.state.getZombiesInZone('STREET_1').length, 1);
});

// ---------------------------------------------------------------------------
// 3. ADJ-10 Same-Tier Allocation (PENDING_INPUT Pause & Resume)
// ---------------------------------------------------------------------------
runTest('T3.1 ADJ-10 Same-Tier Allocation: 1 ranged hit into 2 friendly survivors AND 1 ranged hit into 2 Walkers both pause on PENDING_INPUT and resume cleanly', () => {
  // Part A: 1 ranged hit into zone with 2 friendly survivors (ned & josh)
  const scA = buildM1DScenario({
    rolls: [5], // Pistol 1 die -> 1 hit!
  });
  scA.state.getSurvivor('josh').zone_id = 'STREET_2'; // Now Ned & Josh are both in STREET_2
  const phil = scA.state.getSurvivor('phil');
  phil.hand_slots.push(scA.actions.createCardInstance('pistol'));
  scA.sm.selectActiveSurvivor('phil');

  const pausedA = scA.combat.rangedAttack('phil', {
    weaponSlotIndices: [0],
    targetZoneId: 'STREET_2',
  });
  console.log('  [ADJ-10 Pause on 2 Survivors]:', {
    status: pausedA.status,
    prompt_type: pausedA.pending_input.prompt_type,
    tier: pausedA.pending_input.payload.tier,
    allowed_choices: pausedA.pending_input.payload.allowed_choices,
  });
  assert.equal(pausedA.status, 'PENDING_INPUT');
  assert.equal(scA.state.pending_input.prompt_type, PENDING_INPUT_TYPES.RANGED_TARGET_PRIORITY_TIE);
  assert.deepEqual(pausedA.pending_input.payload.allowed_choices, ['ned', 'josh']);

  const resumedA = scA.combat.resolvePendingTargetSelection('josh');
  console.log('  [ADJ-10 Resumed after choosing josh]:', {
    status: resumedA.status,
    pending_input_now: scA.state.pending_input,
    ned_wounds: scA.state.getSurvivor('ned').wounds_count,
    josh_wounds: scA.state.getSurvivor('josh').wounds_count,
  });
  assert.equal(resumedA.status, 'RESOLVED');
  assert.equal(scA.state.pending_input, null);
  assert.equal(scA.state.getSurvivor('ned').wounds_count, 0);
  assert.equal(scA.state.getSurvivor('josh').wounds_count, 1);

  // Part B: 1 ranged hit into zone with 2 Walkers (w1 & w2)
  const scB = buildM1DScenario({
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'STREET_3' },
      { id: 'w2', type: 'walker', zone_id: 'STREET_3' },
    ],
    rolls: [4], // Rifle 1 die (range 1-3, 3+) -> 1 hit!
  });
  const philB = scB.state.getSurvivor('phil');
  philB.hand_slots.push(scB.actions.createCardInstance('rifle'));
  scB.sm.selectActiveSurvivor('phil');

  const pausedB = scB.combat.rangedAttack('phil', {
    weaponSlotIndices: [0],
    targetZoneId: 'STREET_3',
  });
  console.log('  [ADJ-10 Pause on 2 Walkers]:', {
    status: pausedB.status,
    tier: pausedB.pending_input.payload.tier,
    allowed_choices: pausedB.pending_input.payload.allowed_choices,
  });
  assert.equal(pausedB.status, 'PENDING_INPUT');
  assert.equal(pausedB.pending_input.payload.tier, 'WALKERS');

  const resumedB = scB.combat.resolvePendingTargetSelection('w2');
  console.log('  [ADJ-10 Resumed after choosing w2]:', {
    status: resumedB.status,
    kills: resumedB.kills.map((k) => k.zombie_id),
    remaining_walkers: scB.state.getZombiesInZone('STREET_3').map((z) => z.id),
  });
  assert.equal(resumedB.status, 'RESOLVED');
  assert.deepEqual(resumedB.kills.map((k) => k.zombie_id), ['w2']);
  assert.deepEqual(scB.state.getZombiesInZone('STREET_3').map((z) => z.id), ['w1']);
});

// ---------------------------------------------------------------------------
// 4. Q8 Instant Level-Up, Dynamic Danger Level, Orange Skill Choice & ADJ-12 >43 XP
// ---------------------------------------------------------------------------
runTest('T4.1 Q8 Instant Yellow Level-Up (+1 AP same turn, team_max=YELLOW), Orange 2-choose-1 skill, ADJ-12 >43 XP stays RED, and team_max drops back to BLUE on Ned death', () => {
  const sc = buildM1DScenario({
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'STREET_2' },
      { id: 'w2', type: 'walker', zone_id: 'STREET_2' },
    ],
    rolls: [5, 5], // Katana: 2 dice, 4+, dmg 1 -> 2 hits!
    ultraredEnabled: false,
  });

  const ned = sc.state.getSurvivor('ned');
  ned.xp = 5; // 2 XP away from YELLOW (7)
  ned.hand_slots.push(sc.actions.createCardInstance('katana'));
  sc.sm.selectActiveSurvivor('ned');

  const apBefore = ned.ap_remaining; // 3 AP
  const killRes = sc.combat.meleeAttack('ned', {
    weaponSlotIndices: [0],
    targetZombieIds: ['w1', 'w2'],
  });

  console.log('  [Q8 Ned crosses 7 XP (5 -> 7)]:', {
    ap_before_attack: apBefore,
    ap_after_attack_with_yellow_bonus: ned.ap_remaining, // 3 - 1 (attack) + 1 (YELLOW) = 3 AP!
    ned_xp: ned.xp,
    ned_danger_level: ned.danger_level,
    team_max_danger_level: sc.state.team_max_danger_level,
    levels_crossed: killRes.level_up.levels_crossed,
  });
  assert.equal(ned.xp, 7);
  assert.equal(ned.danger_level, DANGER_LEVELS.YELLOW);
  assert.equal(ned.ap_remaining, 3); // 3 - 1 + 1 immediate = 3!
  assert.equal(sc.state.team_max_danger_level, DANGER_LEVELS.YELLOW);

  // Orange level-up (19 XP): triggers PENDING_INPUT LEVEL_UP_SKILL_CHOICE (2-choose-1)
  const orangeRes = sc.combat.awardCombatXp('ned', 12); // 7 -> 19 XP
  console.log('  [NODE_H3_05 Orange Level-Up Prompt (19 XP)]:', {
    ned_xp: ned.xp,
    danger_level: ned.danger_level,
    prompt_type: sc.state.pending_input?.prompt_type,
    allowed_choices: sc.state.pending_input?.payload.allowed_choices,
  });
  assert.equal(ned.danger_level, DANGER_LEVELS.ORANGE);
  assert.equal(sc.state.pending_input.prompt_type, PENDING_INPUT_TYPES.LEVEL_UP_SKILL_CHOICE);
  assert.equal(sc.state.pending_input.payload.allowed_choices.length, 2);

  const skillPicked = sc.combat.resolveLevelUpSkillChoice('plus_1_free_combat_action');
  console.log('  [NODE_H3_05 Orange Skill Selected]:', {
    selected: skillPicked.selected_skill,
    ned_free_combat_now: ned.free_actions.combat,
    interrupt_stack_depth: sc.state.interrupt_stack.length,
  });
  assert.equal(ned.free_actions.combat, 1); // Immediate activation!
  assert.equal(sc.state.interrupt_stack.length, 0);

  // Red (43 XP) + ADJ-12 overflow (>43 XP stays RED when ultrared_enabled=false)
  sc.combat.awardCombatXp('ned', 24); // 19 -> 43 XP (RED)
  assert.equal(sc.state.pending_input.prompt_type, PENDING_INPUT_TYPES.LEVEL_UP_SKILL_CHOICE);
  assert.equal(sc.state.pending_input.payload.allowed_choices.length, 3);
  sc.combat.resolveLevelUpSkillChoice('tough');

  const overflowRes = sc.combat.awardCombatXp('ned', 10); // 43 -> 53 XP
  console.log('  [ADJ-12 Overflow >43 XP (ultrared_enabled=false)]:', {
    ned_xp: ned.xp,
    ned_danger_level: ned.danger_level,
    levels_crossed: overflowRes.levels_crossed,
    team_max_danger_level: sc.state.team_max_danger_level,
  });
  assert.equal(ned.xp, 53);
  assert.equal(ned.danger_level, DANGER_LEVELS.RED);
  assert.deepEqual(overflowRes.levels_crossed, []);

  // Q8: Ned dies -> team_max_danger_level immediately drops back to BLUE!
  sc.sm.killSurvivor('ned', 'ZOMBIE_ATTACK');
  console.log('  [Q8 After Ned Dies]:', {
    ned_alive: ned.is_alive,
    team_max_danger_level: sc.state.team_max_danger_level,
  });
  assert.equal(ned.is_alive, false);
  assert.equal(sc.state.team_max_danger_level, DANGER_LEVELS.BLUE);
});

// ---------------------------------------------------------------------------
// 5. Q9 & ADJ-11 Molotov & Goalie Mask
// ---------------------------------------------------------------------------
runTest('T5.1 Q9 & ADJ-11 Molotov & Goalie Mask: Goalie Mask blocks 1 normal wound, CANNOT block Molotov; Molotov kills Abomination (+5 XP, pool return) + ally and discards Molotov', () => {
  const sc = buildM1DScenario({
    zombies: [{ id: 'abom_1', type: 'abomination', zone_id: 'STREET_2' }],
  });

  // Confirm Abomination reserved from miniature_pool (0 remaining while on board)
  assert.equal(sc.state.miniature_pool.abomination, 0);

  // Part A: Goalie Mask DOES block 1 normal wound (active in reserve!)
  const amy = sc.state.getSurvivor('amy');
  amy.reserve_slots.push(sc.actions.createCardInstance('goalie_mask'));
  const normalBlock = sc.combat.applyWoundToSurvivor('amy', { source: 'ZOMBIE_ATTACK' });
  console.log('  [ADJ-11 Goalie Mask vs Normal Wound]:', {
    negated_by_goalie_mask: normalBlock.negated_by_goalie_mask,
    amy_wounds: amy.wounds_count,
    amy_alive: amy.is_alive,
    goalie_mask_in_discard: sc.state.equipment_discard.includes('goalie_mask'),
  });
  assert.equal(normalBlock.negated_by_goalie_mask, true);
  assert.equal(amy.wounds_count, 0);
  assert.equal(amy.is_alive, true);

  // Part B: Molotov vs Abomination + Ned holding Goalie Mask in STREET_2 -> kills BOTH!
  const ned = sc.state.getSurvivor('ned');
  ned.reserve_slots.push(sc.actions.createCardInstance('goalie_mask'));
  const phil = sc.state.getSurvivor('phil');
  phil.hand_slots.push(sc.actions.createCardInstance('molotov'));
  sc.sm.selectActiveSurvivor('phil');

  const molotovRes = sc.combat.rangedAttack('phil', {
    weaponSlotIndices: [0],
    targetZoneId: 'STREET_2',
  });

  console.log('  [Q9 & ADJ-11 Molotov Detonation]:', {
    dice_rolled: molotovRes.dice_rolled,
    kills: molotovRes.kills.map((k) => `${k.zombie_id}:${k.zombie_type}(+${k.xp}xp)`),
    ned_alive: ned.is_alive,
    phil_xp: phil.xp,
    abomination_pool_restored: sc.state.miniature_pool.abomination,
    phil_hand_after_discard: phil.hand_slots.map((c) => c.card_id),
    molotov_in_discard_pile: sc.state.equipment_discard.includes('molotov'),
  });

  assert.equal(molotovRes.dice_rolled, 0);
  assert.deepEqual(molotovRes.kills.map((k) => k.zombie_type), ['abomination']);
  assert.equal(ned.is_alive, false); // Goalie Mask FAILED to block Molotov!
  assert.equal(phil.xp, 5); // +5 XP for Abomination!
  assert.equal(sc.state.miniature_pool.abomination, 1); // Returned to miniature_pool!
  assert.equal(phil.hand_slots.length, 0); // Molotov discarded from hand!
  assert.equal(sc.state.equipment_discard.includes('molotov'), false); // Excluded from reshuffle!
});

// ---------------------------------------------------------------------------
// 6. Q14 Car Attack (Step-by-Step ADJ-09 wired to ActionEngine.driveCar)
// ---------------------------------------------------------------------------
runTest('T6.1 Q14 Car Attack (Step-by-Step ADJ-09): Origin rolls 3 dice (Josh + 2 Walkers; Phil/Amy inside safe), Next rolls 3 dice (Fatty absorbs protecting 2 Runners), Phil gets Walker XP', () => {
  // Origin STREET_1: Driver Phil + Passenger Amy inside police_1; outside: Josh + 2 Walkers (3 dice!)
  // Next   STREET_2: 1 Fatty + 2 Runners (3 dice!)
  // Scripted dice:
  //   STREET_1 (3 dice): [5, 6, 4] -> 3 hits! 2 hits kill Josh, 1 hit kills 1 of 2 Walkers (pauses on ADJ-10 tie -> pick w1!)
  //   STREET_2 (3 dice): [4, 5, 6] -> 3 hits! All 3 dmg-1 hits absorbed by Fatty -> 2 Runners untouched!
  const sc = buildM1DScenario({
    survivors: [
      { ...gameData.survivors.survivorsById.get('phil'), zone_id: 'STREET_1' },
      { ...gameData.survivors.survivorsById.get('amy'), zone_id: 'STREET_1' },
      { ...gameData.survivors.survivorsById.get('josh'), zone_id: 'STREET_1' },
      { ...gameData.survivors.survivorsById.get('ned'), zone_id: 'STREET_3' },
    ],
    cars: [
      {
        car_id: 'police_1',
        car_type: 'police_car',
        zone_id: 'STREET_1',
        driver_id: 'phil',
        passenger_ids: ['amy'],
        occupant_ids: ['phil', 'amy'],
      },
    ],
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'STREET_1' },
      { id: 'w2', type: 'walker', zone_id: 'STREET_1' },
      { id: 'f1', type: 'fatty', zone_id: 'STREET_2' },
      { id: 'r1', type: 'runner', zone_id: 'STREET_2' },
      { id: 'r2', type: 'runner', zone_id: 'STREET_2' },
    ],
    rolls: [5, 6, 4, 4, 5, 6],
    autoWireCarAttack: true,
  });

  // Mark Phil & Amy seated in police_1
  const phil = sc.state.getSurvivor('phil');
  const amy = sc.state.getSurvivor('amy');
  phil.in_car_id = 'police_1';
  phil.car_seat = CAR_SEATS.DRIVER;
  amy.in_car_id = 'police_1';
  amy.car_seat = CAR_SEATS.PASSENGER;

  sc.sm.selectActiveSurvivor('phil');
  const driveRes = sc.actions.driveCar('phil', ['STREET_2']);

  // Origin zone had 3 hits: 2 killed Josh, 1 hit left for 2 Walkers -> paused on ADJ-10; resolve picking w1
  assert.equal(sc.state.pending_input.prompt_type, PENDING_INPUT_TYPES.RANGED_TARGET_PRIORITY_TIE);
  sc.combat.resolvePendingTargetSelection('w1');

  // After resolving origin zone, queued STREET_2 Car Attack drained automatically!
  assert.equal(sc.state.pending_input, null);
  assert.equal(sc.combat.carAttackHistory.length, 2);

  const [originAttack, nextAttack] = sc.combat.carAttackHistory;

  console.log('  [Q14 Drive Summary]:', {
    ap_cost: driveRes.ap_cost,
    zones_step_by_step: driveRes.zones_step_by_step,
  });
  console.log('  [Q14 Step 0 Origin (STREET_1) Car Attack]:', {
    zone: originAttack.target_zone_id,
    dice_rolled: originAttack.total_dice,
    rolls: originAttack.rolls,
    hits: originAttack.hits,
    phil_wounds_alive: [phil.wounds_count, phil.is_alive],
    amy_wounds_alive: [amy.wounds_count, amy.is_alive],
    josh_alive: sc.state.getSurvivor('josh').is_alive,
    kills: originAttack.kills.map((k) => `${k.zombie_id}:${k.zombie_type}`),
    xp_awarded_to_driver_phil: originAttack.xp_awarded,
  });
  console.log('  [Q14 Step 1 Next (STREET_2) Car Attack]:', {
    zone: nextAttack.target_zone_id,
    dice_rolled: nextAttack.total_dice,
    rolls: nextAttack.rolls,
    hits: nextAttack.hits,
    kills: nextAttack.kills.length,
    absorbed_by_fatty: nextAttack.absorbed_hits.length,
    remaining_zombies_street_2: sc.state.getZombiesInZone('STREET_2').map((z) => `${z.id}:${z.type}`),
    driver_phil_total_xp: phil.xp,
  });

  // Exact Q14 assertions
  assert.equal(driveRes.ap_cost, 1); // No zombie drag penalty when driving
  assert.equal(originAttack.total_dice, 3); // Josh (1) + 2 Walkers (2), excluding Phil & Amy!
  assert.equal(phil.is_alive, true);
  assert.equal(phil.wounds_count, 0);
  assert.equal(amy.is_alive, true);
  assert.equal(amy.wounds_count, 0);
  assert.equal(sc.state.getSurvivor('josh').is_alive, false); // Friendly outside car took priority!
  assert.deepEqual(originAttack.kills.map((k) => k.zombie_id), ['w1']);
  assert.equal(phil.xp, 1); // Driver Phil received Walker kill XP!

  assert.equal(nextAttack.total_dice, 3); // 1 Fatty + 2 Runners
  assert.equal(nextAttack.kills.length, 0); // 1-dmg cannot kill Fatty!
  assert.equal(nextAttack.absorbed_hits.length, 3); // All 3 hits absorbed by Fatty!
  assert.deepEqual(
    sc.state.getZombiesInZone('STREET_2').map((z) => z.id),
    ['f1', 'r1', 'r2'] // Fatty & BOTH Runners untouched!
  );
});

console.log(`=== SUMMARY: ${passedCount} passed, ${failedCount} failed ===`);
if (failedCount > 0) {
  process.exit(1);
}
