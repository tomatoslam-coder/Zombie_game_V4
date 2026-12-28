/**
 * Zombicide V4 — Milestone 1F Verification Suite (HOOK-05, HOOK-06 & GameEngine Facade)
 *
 * Mandatory Proof of Work (prints actual computed values, not just PASS labels):
 * 1. Skill Registry Completeness: 35 official S1 skills, 0 unregistered across 6 official survivors.
 * 2. Key Skill Mechanics:
 *    - ADJ-16 Born leader (unactivated succeeds vs already-activated rejected + no carry-over)
 *    - Tough (ignores 1st zombie wound, takes 2nd) & Medic (free heal 1 wound same zone)
 *    - Loud (virtual noise bypasses 18-token pool) & Ninja (toggle ON -> 0 self & action noise)
 *    - Trick shot (dual-wield ranged splits across 2 zones) & Hoard (4 reserve slots) & Matching Set!
 * 3. Mission 00–10 Assembly Check: All 11 missions assemble & pass TopologyEngine.validateTopology
 *    with 0 errors and 0 diagonal edges.
 * 4. End-to-End Mission 00 Full Turn via GameEngine Facade: startMission -> Search -> Open Door
 *    -> Move -> Attack -> End Players' Phase -> Zombies' Phase -> End Phase -> Turn 2.
 */

import assert from 'node:assert/strict';

import { ActionEngine } from '../src/core/ActionEngine.js';
import { CombatEngine } from '../src/core/CombatEngine.js';
import { DataLoader } from '../src/core/DataLoader.js';
import { EventBus } from '../src/core/EventBus.js';
import { ENGINE_ACTIONS, GameEngine } from '../src/core/GameEngine.js';
import {
  EDGE_TYPES,
  GameState,
  PHASES,
  ZONE_TYPES,
} from '../src/core/GameState.js';
import { MissionAssembler } from '../src/core/MissionAssembler.js';
import { getNoisePoolStatus, getZoneNoise } from '../src/core/NoiseEngine.js';
import {
  OFFICIAL_S1_SKILLS,
  SkillEngine,
  validateSurvivorRosterSkills,
} from '../src/core/SkillEngine.js';
import { StateMachine } from '../src/core/StateMachine.js';
import { validateTopology } from '../src/core/TopologyEngine.js';
import { ZombieEngine } from '../src/core/ZombieEngine.js';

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

console.log('=== Zombicide V4 Milestone 1F: HOOK-05 Skills, Mission 00-10 Assembler & GameEngine Facade ===\n');

const gameData = new DataLoader().loadAll();

// =========================================================================
// T1: SKILL REGISTRY COMPLETENESS (35 OFFICIAL S1 SKILLS)
// =========================================================================

runTest('T1.1 Skill Registry Completeness: 35 official S1 skills & 0 unregistered across all 6 official survivors', () => {
  const allSkills = Object.values(OFFICIAL_S1_SKILLS);
  const categoryCounts = {};
  for (const sk of allSkills) {
    categoryCounts[sk.category] = (categoryCounts[sk.category] || 0) + 1;
  }

  const validation = validateSurvivorRosterSkills(gameData.officialSurvivors);
  console.log('  [HOOK-05 Skill Registry Audit]:', {
    total_registered_skills: validation.total_registered_skills,
    by_category: categoryCounts,
    validated_official_survivors: validation.validated_survivors,
    total_skill_references: validation.total_skill_references,
    unregistered: validation.unregistered,
  });

  assert.equal(validation.total_registered_skills, 35);
  assert.equal(categoryCounts.ACTION_MOVEMENT, 9);
  assert.equal(categoryCounts.COMBAT_REROLL, 15);
  assert.equal(categoryCounts.SEARCH_EQUIPMENT, 6);
  assert.equal(categoryCounts.DEFENSE_HEALING_NOISE, 5);
  assert.equal(validation.validated_survivors, 6);
  assert.deepEqual(validation.unregistered, []);
});

// =========================================================================
// T2: KEY SKILL MECHANICS
// =========================================================================

runTest('T2.1 ADJ-16 Born Leader: gifts +1 AP to unactivated teammate, rejects already-activated teammate, no carry-over', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const skillEngine = new SkillEngine(state, sm, bus);

  sm.setupGame({
    survivors: [
      { id: 'phil', name: 'Phil', zone_id: 'S1', unlocked_skills: ['starts_with_a_pistol', 'born_leader'] },
      { id: 'wanda', name: 'Wanda', zone_id: 'S1', unlocked_skills: ['2_zones_per_move_action'] },
      { id: 'amy', name: 'Amy', zone_id: 'S1', unlocked_skills: ['plus_1_free_move_action'] },
    ],
    zones: [{ zone_id: 'S1', zone_type: ZONE_TYPES.STREET }],
    edges: [],
    deal_starting_equipment: false,
  });

  sm.beginPlayersPhase();

  // Amy activates and finishes first
  sm.selectActiveSurvivor('amy');
  sm.endActiveSurvivorActivation();

  // Phil activates and tries gifting Born leader to ALREADY-ACTIVATED Amy -> MUST reject!
  sm.selectActiveSurvivor('phil');
  let rejectedError = null;
  try {
    skillEngine.useBornLeader('phil', 'amy');
  } catch (err) {
    rejectedError = err.message;
  }
  assert.ok(rejectedError && rejectedError.includes('ADJ-16'), 'Must reject Born leader on already-activated teammate');

  // Phil gifts Born leader to UNACTIVATED Wanda -> succeeds!
  const giftRes = skillEngine.useBornLeader('phil', 'wanda');
  const wandaAfterGift = state.getSurvivor('wanda');
  assert.equal(giftRes.recipient_ap_remaining, 4);
  assert.equal(wandaAfterGift.born_leader_bonus_ap, 1);

  // End Turn 1 without Wanda spending her bonus AP -> verify NO carry-over into Turn 2!
  sm.endActiveSurvivorActivation();
  sm.selectActiveSurvivor('wanda');
  sm.endActiveSurvivorActivation();
  sm.endPlayersPhase();
  sm.completeZombieAct1();
  sm.completeRunnerAct2();
  sm.completeZombieSpawn();
  sm.completeEndPhase();
  sm.beginPlayersPhase();

  const wandaTurn2 = state.getSurvivor('wanda');
  console.log('  [ADJ-16 Born Leader Verification]:', {
    rejected_already_activated_amy: rejectedError,
    gifted_to_unactivated_wanda_ap: giftRes.recipient_ap_remaining,
    wanda_turn2_ap_no_carryover: wandaTurn2.ap_remaining,
    wanda_turn2_bonus_ap: wandaTurn2.born_leader_bonus_ap,
  });

  assert.equal(wandaTurn2.ap_remaining, 3);
  assert.equal(wandaTurn2.born_leader_bonus_ap, 0);
});

runTest('T2.2 Tough & Medic: Ned ignores 1st zombie wound and takes 2nd; Amy heals 1 wound for 0 AP', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const zombieEngine = new ZombieEngine(state, sm, bus, { gameData });
  const skillEngine = new SkillEngine(state, sm, bus);

  sm.setupGame({
    survivors: [
      { id: 'ned', name: 'Ned', zone_id: 'S1', unlocked_skills: ['tough'] },
      { id: 'amy', name: 'Amy', zone_id: 'S2', unlocked_skills: ['medic'] },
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

  // STATE_03A: 2 Walkers attack Ned (Tough)
  const actRes = zombieEngine.executeZombieAct1();
  const nedAfterAttack = state.getSurvivor('ned');

  console.log('  [Tough in STATE_03A_ZOMBIE_ACT_1 (2 Walkers vs Ned)]:', {
    status: actRes.status,
    attacks_log: actRes.log.attacks,
    ned_wounds_count: nedAfterAttack.wounds_count,
    ned_alive: nedAfterAttack.is_alive,
    tough_used_this_zombie_phase: nedAfterAttack.tough_used_this_zombie_phase,
  });

  assert.equal(actRes.status, 'RESOLVED');
  assert.equal(actRes.log.attacks[0].ignored_by_tough, true);
  assert.equal(nedAfterAttack.wounds_count, 1);
  assert.equal(nedAfterAttack.is_alive, true);

  // Advance to Turn 2, move Amy to S1, Amy uses Medic (0 AP) on Ned
  sm.completeZombieAct1();
  sm.completeRunnerAct2();
  sm.completeZombieSpawn();
  sm.completeEndPhase();
  sm.beginPlayersPhase();
  state.getSurvivor('amy').zone_id = 'S1';
  sm.selectActiveSurvivor('amy');

  const healRes = skillEngine.useMedic('amy', 'ned');
  console.log('  [Medic Free Heal (Amy heals Ned in S1)]:', {
    healRes,
    ned_wounds_after: state.getSurvivor('ned').wounds_count,
    ned_reserve_slots: state.getSurvivor('ned').reserve_slots,
    amy_ap_remaining: state.getSurvivor('amy').ap_remaining,
  });

  assert.equal(healRes.ap_cost, 0);
  assert.equal(healRes.wound_card_removed, true);
  assert.equal(state.getSurvivor('ned').wounds_count, 0);
  assert.equal(state.getSurvivor('ned').reserve_slots.length, 0);
  assert.equal(state.getSurvivor('amy').ap_remaining, 3);
});

runTest('T2.3 Loud & Ninja: Loud adds virtual noise without consuming 18-token pool; Ninja suppresses self & action noise to 0', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const skillEngine = new SkillEngine(state, sm, bus);
  const combatEngine = new CombatEngine(state, sm, bus, { gameData, rollFn: () => 5 });

  sm.setupGame({
    survivors: [
      { id: 'loud_guy', name: 'LoudGuy', zone_id: 'S1', unlocked_skills: ['loud'] },
      { id: 'ninja_gal', name: 'NinjaGal', zone_id: 'S2', unlocked_skills: ['ninja'], hand_slots: ['pistol'] },
    ],
    zones: [
      { zone_id: 'S1', zone_type: ZONE_TYPES.STREET, noise_tokens: 18 },
      { zone_id: 'S2', zone_type: ZONE_TYPES.STREET },
    ],
    edges: [{ from: 'S1', to: 'S2', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true }],
    zombies: [{ id: 'w1', type: 'walker', zone_id: 'S1' }],
    deal_starting_equipment: false,
  });

  sm.beginPlayersPhase();

  // Loud when physical pool is ALREADY 0/18
  sm.selectActiveSurvivor('loud_guy');
  const poolBefore = getNoisePoolStatus(state);
  const s1NoiseBefore = getZoneNoise(state, 'S1');
  const loudRes = skillEngine.useLoud('loud_guy', 2);
  const poolAfter = getNoisePoolStatus(state);
  const s1NoiseAfter = getZoneNoise(state, 'S1');

  console.log('  [Loud Skill with 0 Physical Pool Remaining]:', {
    pool_remaining_before: poolBefore.pool_remaining,
    s1_noise_before: s1NoiseBefore,
    loud_result: loudRes,
    pool_remaining_after: poolAfter.pool_remaining,
    total_physical_tokens: poolAfter.total_physical_on_board,
    s1_noise_after: s1NoiseAfter,
  });

  assert.equal(poolBefore.pool_remaining, 0);
  assert.equal(poolAfter.pool_remaining, 0);
  assert.equal(poolAfter.total_physical_on_board, 18);
  assert.equal(s1NoiseAfter, s1NoiseBefore + 2);

  // Ninja toggle ON suppresses self-noise to 0 AND combat action noise to 0
  sm.endActiveSurvivorActivation();
  sm.selectActiveSurvivor('ninja_gal');
  const s2NoiseBeforeNinja = getZoneNoise(state, 'S2');
  skillEngine.toggleNinja('ninja_gal', true);
  const s2NoiseWithNinjaOn = getZoneNoise(state, 'S2');

  // Fire noisy Pistol while Ninja is ON (clear physical noise on S1 first so pool has space!)
  state.getZone('S1').noise_tokens = 0;
  const shotRes = combatEngine.rangedAttack('ninja_gal', {
    weaponSlotIndices: [0],
    targetZoneId: 'S1',
    sniperTargetIds: null,
  });
  const s2NoiseAfterShotWithNinja = getZoneNoise(state, 'S2');

  console.log('  [Ninja Silent Mode Verification]:', {
    s2_noise_before_ninja: s2NoiseBeforeNinja,
    s2_noise_with_ninja_on: s2NoiseWithNinjaOn,
    pistol_shot_noise_added_while_ninja: shotRes.noise_added,
    s2_noise_after_pistol_shot: s2NoiseAfterShotWithNinja,
  });

  assert.equal(s2NoiseBeforeNinja, 1);
  assert.equal(s2NoiseWithNinjaOn, 0);
  assert.equal(shotRes.noise_added, 0);
  assert.equal(s2NoiseAfterShotWithNinja, 0);
});

runTest('T2.4 Trick shot, Hoard (4 reserve slots), Matching Set! & 2 cocktails are better than 1', () => {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const actionEngine = new ActionEngine(state, sm, bus, gameData, () => 0.1);
  const combatEngine = new CombatEngine(state, sm, bus, { gameData, rollFn: () => 5 });

  sm.setupGame({
    survivors: [
      {
        id: 'doug',
        name: 'Doug',
        zone_id: 'R1',
        unlocked_skills: ['matching_set', 'hoard', 'trick_shot', '2_cocktails_are_better_than_1'],
        hand_slots: ['glass_bottle', 'gasoline'],
        reserve_slots: ['canned_food', 'water', 'rice', 'pan'], // 4 reserve cards proves Hoard!
      },
      { id: 'phil', name: 'Phil', zone_id: 'S_HUB' },
    ],
    zones: [
      { zone_id: 'R1', zone_type: ZONE_TYPES.BUILDING },
      { zone_id: 'S_HUB', zone_type: ZONE_TYPES.STREET },
      { zone_id: 'S_N', zone_type: ZONE_TYPES.STREET },
      { zone_id: 'S_S', zone_type: ZONE_TYPES.STREET },
    ],
    edges: [
      { from: 'R1', to: 'S_HUB', direction: 'E', edge_type: EDGE_TYPES.DOOR, is_open: true },
      { from: 'S_HUB', to: 'S_N', direction: 'N', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'S_HUB', to: 'S_S', direction: 'S', edge_type: EDGE_TYPES.OPEN, is_open: true },
    ],
    zombies: [
      { id: 'w_north', type: 'walker', zone_id: 'S_N' },
      { id: 'w_south', type: 'walker', zone_id: 'S_S' },
    ],
    equipment_deck: ['pistol', 'canned_food', 'pistol', 'water'],
    shuffle_decks: false,
    deal_starting_equipment: false,
  });

  sm.beginPlayersPhase();
  sm.selectActiveSurvivor('doug');

  // 1. Hoard verified: Doug holds 4 reserve cards cleanly!
  const doug = state.getSurvivor('doug');
  const dougReserveCap = state.getReserveCapacity(doug);
  const philReserveCap = state.getReserveCapacity(state.getSurvivor('phil'));
  assert.equal(dougReserveCap, 4);
  assert.equal(doug.reserve_slots.length, 4);
  assert.equal(philReserveCap, 3);

  // 2. 2 cocktails are better than 1: crafting Molotov yields 2 Molotovs at 0 AP!
  const craftRes = actionEngine.craftItem('doug', 'craft_molotov');
  assert.equal(craftRes.bonus_molotov_crafted, true);
  assert.equal(craftRes.output_cards.length, 2);

  // Free both hands so Matching Set! places both pistols directly into hand_slots
  actionEngine.discardCard('doug', 'hand', 1);
  actionEngine.discardCard('doug', 'hand', 0);

  // 3. Matching Set!: Search draws 1st pistol -> auto-fetches 2nd pistol from deck!
  const searchRes = actionEngine.search('doug');
  const handCardIds = doug.hand_slots.map((c) => c.card_id);
  assert.deepEqual(handCardIds, ['pistol', 'pistol']);
  assert.equal(searchRes.matching_set_bonus_cards.length, 1);

  // 4. Trick shot: Move to S_HUB and fire dual pistols at TWO different zones (S_N & S_S) for 1 AP!
  actionEngine.move('doug', 'S_HUB');
  const trickRes = combatEngine.rangedAttack('doug', {
    weaponSlotIndices: [0, 1],
    targetZoneId: 'S_N',
    secondaryTargetZoneId: 'S_S',
  });

  console.log('  [Hoard + 2 Cocktails + Matching Set! + Trick Shot]:', {
    hoard_reserve_cap: dougReserveCap,
    non_hoard_reserve_cap: philReserveCap,
    molotovs_crafted: craftRes.output_cards.length,
    matching_set_hands_after_search: handCardIds,
    trick_shot_target_zones: trickRes.target_zones,
    trick_shot_ap_cost: trickRes.ap_cost,
    trick_shot_noise_added: trickRes.noise_added,
    trick_shot_kills: trickRes.kills.map((k) => `${k.zombie_id}@${k.zone_id}`),
  });

  assert.equal(trickRes.trick_shot, true);
  assert.equal(trickRes.ap_cost, 1);
  assert.equal(trickRes.noise_added, 1);
  assert.deepEqual(
    trickRes.kills.map((k) => `${k.zombie_id}@${k.zone_id}`),
    ['w_north@S_N', 'w_south@S_S']
  );
});

// =========================================================================
// T3: MISSION 00–10 ASSEMBLY & TOPOLOGY CHECK (ALL 11 MISSIONS)
// =========================================================================

runTest('T3.1 Mission 00–10 Assembly Check: All 11 missions assemble cleanly with 0 topology errors and 0 diagonal edges', () => {
  const assembler = new MissionAssembler(gameData);
  const rows = [];

  for (const m of gameData.missions) {
    const { assembled, setupConfig } = assembler.buildSetupConfig(
      m.mission_id,
      ['wanda', 'amy', 'josh', 'phil'],
      { rng: () => 0.25 }
    );
    const gs = new GameState();
    gs.initializeSetup(setupConfig);
    validateTopology(gs);

    const diagonals = gs.edges.filter((e) => !['N', 'S', 'E', 'W'].includes(e.direction));
    assert.equal(diagonals.length, 0, `Mission ${m.mission_id} must have 0 diagonal edges`);

    rows.push({
      mission_id: assembled.summary.mission_id,
      name: assembled.summary.name,
      zone_count: assembled.summary.zone_count,
      edge_count: assembled.summary.edge_count,
      door_count: assembled.summary.door_count,
      spawn_zone_count: assembled.summary.spawn_zone_count,
      diagonals: diagonals.length,
    });
  }

  console.log('  [All 11 Season 1 Missions Assembled & Validated]:');
  for (const r of rows) {
    console.log('   ', JSON.stringify(r));
  }

  assert.equal(rows.length, 11);
  assert.equal(rows[0].mission_id, '00');
  assert.equal(rows[10].mission_id, '10');
});

// =========================================================================
// T4: END-TO-END MISSION 00 FULL TURN VIA GAMEENGINE FACADE
// =========================================================================

runTest('T4.1 End-to-End Mission 00 Full Turn via GameEngine Facade (Turn 1 -> Search -> Open Door -> Move -> Attack -> Zombies -> Turn 2)', () => {
  const engine = new GameEngine({
    gameData,
    rng: () => 0.1,
    rollFn: () => 5, // deterministic hit
  });

  const startRes = engine.startMission('00', ['wanda', 'amy', 'josh', 'phil']);
  const initSnap = startRes.snapshot;

  // Verify Mission 00 starting setup strictly via read-only getSnapshot()
  const startingHands = Object.fromEntries(
    initSnap.survivors.map((s) => [s.id, s.hand_slots.map((c) => c.card_id)])
  );
  console.log('  [M00 Initial Snapshot Verification]:', {
    mission_id: initSnap.mission.mission_id,
    turn_number: initSnap.turn_number,
    current_phase: initSnap.current_phase,
    player_start_zone: initSnap.mission_meta.player_start_zone_id,
    starting_hands: startingHands,
    zombie_deck_count: initSnap.zombie_deck_count,
    initial_zombies: initSnap.zombies.map((z) => `${z.id}@${z.zone_id}`),
    miniature_pool_walker: initSnap.miniature_pool.walker,
  });

  assert.equal(initSnap.turn_number, 1);
  assert.equal(initSnap.current_phase, PHASES.STATE_02_PLAYERS_PHASE);
  assert.deepEqual(startingHands.wanda, ['pan']);
  assert.deepEqual(startingHands.amy, ['pan']);
  assert.deepEqual(startingHands.josh, ['pan']);
  assert.deepEqual(startingHands.phil, ['pan', 'pistol']); // Pan + Phil's Starts with a Pistol!
  assert.equal(initSnap.zombie_deck_count, 5); // Mission 00 5-card subset [1,2,3,4,41]
  assert.equal(initSnap.zombies.length, 2);
  assert.equal(initSnap.miniature_pool.walker, 38);

  // 1. Wanda searches 1B:room_2 -> draws top card #1 ("pistol"), moves to 1B:room_3, ends activation
  engine.activateSurvivor('wanda');
  const wandaSearch = engine.performAction(ENGINE_ACTIONS.SEARCH);
  assert.equal(wandaSearch.drawn_cards[0].card.card_id, 'pistol');
  engine.performAction(ENGINE_ACTIONS.MOVE, { targetZoneId: '1B:room_3' });
  engine.performAction(ENGINE_ACTIONS.DO_NOTHING);

  // 2. Amy searches 1B:room_2 -> draws top card #2 ("fire_axe"), moves to 1B:room_3, opens door to 1B:street_se!
  engine.activateSurvivor('amy');
  const amySearch = engine.performAction(ENGINE_ACTIONS.SEARCH);
  assert.equal(amySearch.drawn_cards[0].card.card_id, 'fire_axe');
  engine.performAction(ENGINE_ACTIONS.MOVE, { targetZoneId: '1B:room_3' });
  const doorOpenRes = engine.performAction(ENGINE_ACTIONS.OPEN_DOOR, { targetZoneId: '1B:street_se' });
  assert.equal(doorOpenRes.weapon_id, 'fire_axe');
  assert.equal(doorOpenRes.noise_added, 1);
  engine.endSurvivorActivation();

  // 3. Josh searches 1B:room_2 -> draws top card #3 ("crowbar"), moves to 1B:room_3 -> 1B:street_se
  engine.activateSurvivor('josh');
  const joshSearch = engine.performAction(ENGINE_ACTIONS.SEARCH);
  assert.equal(joshSearch.drawn_cards[0].card.card_id, 'crowbar');
  engine.performAction(ENGINE_ACTIONS.MOVE, { targetZoneId: '1B:room_3' });
  engine.performAction(ENGINE_ACTIONS.MOVE, { targetZoneId: '1B:street_se' });
  engine.endSurvivorActivation();

  // 4. Phil moves 1B:room_2 -> 1B:room_3 -> 1B:street_se, fires Pistol into 1B:street_e -> kills init_walker_2!
  engine.activateSurvivor('phil');
  engine.performAction(ENGINE_ACTIONS.MOVE, { targetZoneId: '1B:room_3' });
  engine.performAction(ENGINE_ACTIONS.MOVE, { targetZoneId: '1B:street_se' });
  const philShot = engine.performAction(ENGINE_ACTIONS.RANGED_COMBAT, {
    weaponSlotIndices: [1], // Phil's Pistol in hand slot 1
    targetZoneId: '1B:street_e',
  });
  assert.equal(philShot.status, 'RESOLVED');
  assert.equal(philShot.kills.length, 1);
  assert.equal(philShot.xp_awarded, 1);
  engine.endSurvivorActivation();

  // 5. End Players' Phase -> Zombies' Phase (03A -> 03B -> 03C -> 04)
  engine.endPlayersPhase();
  const zombiePhaseRes = engine.advanceZombiesPhaseToEnd();
  assert.equal(zombiePhaseRes.status, 'RESOLVED');
  assert.equal(zombiePhaseRes.current_phase, PHASES.STATE_04_END_PHASE);

  // 6. Advance End Phase -> Turn 2 STATE_02_PLAYERS_PHASE
  const endRes = engine.advanceEndPhase();
  const turn2Snap = endRes.snapshot;

  console.log('  [M00 Turn 1 Execution & Turn 2 Snapshot Summary]:', {
    top_stack_drawn: [
      wandaSearch.drawn_cards[0].card.card_id,
      amySearch.drawn_cards[0].card.card_id,
      joshSearch.drawn_cards[0].card.card_id,
    ],
    door_opened: `${doorOpenRes.from_zone}->${doorOpenRes.to_zone} (noise+${doorOpenRes.noise_added})`,
    phil_ranged_kill: philShot.kills.map((k) => `${k.zombie_id}@${k.zone_id} (+${k.xp}xp)`),
    zombie_phase_steps: zombiePhaseRes.steps.map((s) => `${s.phase_executed}->${s.next_phase}`),
    turn2_number: turn2Snap.turn_number,
    turn2_phase: turn2Snap.current_phase,
    turn2_noise_pool_remaining: turn2Snap.noise_token_pool_remaining,
    turn2_zombie_deck_count: turn2Snap.zombie_deck_count,
    turn2_zombies_on_board: turn2Snap.zombies.map((z) => `${z.id}:${z.type}@${z.zone_id}`),
    turn2_survivors: turn2Snap.survivors.map((s) => ({
      id: s.id,
      zone: s.zone_id,
      xp: s.xp,
      ap: s.ap_remaining,
      hands: s.hand_slots.map((c) => c.card_id),
    })),
  });

  assert.equal(turn2Snap.turn_number, 2);
  assert.equal(turn2Snap.current_phase, PHASES.STATE_02_PLAYERS_PHASE);
  assert.equal(turn2Snap.noise_token_pool_remaining, 18); // all non-permanent noise cleared!
  assert.equal(turn2Snap.zombie_deck_count, 4); // 1 card drawn from M00's 5-card zombie deck
  assert.equal(turn2Snap.survivors.find((s) => s.id === 'phil').xp, 1);
  assert.equal(turn2Snap.survivors.every((s) => s.ap_remaining === 3 && !s.searched_this_turn), true);

  engine.destroy();
});

console.log(`=== SUMMARY: ${passed} passed, ${failed} failed ===`);
if (failed > 0) {
  process.exit(1);
}
