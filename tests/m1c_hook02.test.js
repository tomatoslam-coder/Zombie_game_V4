/**
 * Milestone 1C Verification Suite — Real JSON Data Import + HOOK-02 Players' Phase Actions
 *
 * Proves (with actual computed values printed to stdout):
 * 1. DataLoader Validation: 62 equipment cards, 6 official + 4 ADJ-19 custom survivor slots,
 *    42 zombie cards, 18 tiles, 11 missions (m00-m10), and confirms ruleset_s1.json is NOT present.
 * 2. Q1 Move Drag Penalty (+ ADJ-17 Slippery vs non-Slippery forced stop):
 *    Blue survivor (3 AP) leaves zone with 2 Walkers -> succeeds (ap_remaining === 0);
 *    leaves zone with 3 Walkers -> rejected (required: 4, available: 3).
 * 3. Q3 Search Limit & Trade (+ Q10 Unloaded Sawed-Off persistence + Dual Reload):
 *    1 search per turn (even with free search flag), free self-reorganize, 1 AP trade
 *    preserving is_loaded === false on sawed_off_shotgun, plus reshuffle exclusion & Police Car Aaahh!! interrupt.
 * 4. Q9 0-AP Crafting: glass_bottle + gasoline -> molotov (0 AP), rifle + scope -> sniper_rifle (0 AP).
 * 5. ADJ-08 & ADJ-09 Car Rules: Pimpmobile search consumes searched_this_turn = true (and uses ma_shotgun / evil_twins);
 *    inside car blocks SEARCH, REORGANIZE_AND_TRADE, TAKE_OBJECTIVE, OPEN_DOOR, allows CHANGE_SEATS, GET_OUT, DRIVE_A_CAR.
 * 6. Mission 00 Door Open: Pan rejected; Fire Axe succeeds (+1 noise, building.is_revealed === true,
 *    INT_BUILDING_SPAWN pushed); Crowbar succeeds (+0 noise); re-open does not re-spawn.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ActionEngine } from '../src/core/ActionEngine.js';
import { DataLoader, DEFAULT_DATA_DIR, buildSearchEquipmentDeck } from '../src/core/DataLoader.js';
import { EVENTS, EventBus } from '../src/core/EventBus.js';
import {
  CAR_SEATS,
  EDGE_TYPES,
  GameState,
  ZONE_TYPES,
} from '../src/core/GameState.js';
import { getZoneNoise } from '../src/core/NoiseEngine.js';
import { INTERRUPT_TYPES, StateMachine } from '../src/core/StateMachine.js';
import { setDoorOpen } from '../src/core/TopologyEngine.js';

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

function createDeterministicRng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const loader = new DataLoader();
const gameData = loader.loadAll();

function buildM1CScenario({
  survivors,
  zombies = [],
  cars = [],
  equipmentDeck = ['pistol', 'canned_food', 'katana', 'aaahh', 'rice'],
  shuffleDecks = false,
} = {}) {
  const bus = new EventBus();
  const state = new GameState();
  const sm = new StateMachine(state, bus);
  const actions = new ActionEngine(state, sm, bus, gameData, createDeterministicRng(77));

  sm.setupGame({
    survivors: survivors ?? [
      { ...gameData.survivors.survivorsById.get('ned'), zone_id: 'ROOM_1' },
      { ...gameData.survivors.survivorsById.get('phil'), zone_id: 'ROOM_1' },
      { ...gameData.survivors.survivorsById.get('wanda'), zone_id: 'STREET_1' },
      { ...gameData.survivors.survivorsById.get('josh'), zone_id: 'STREET_1' },
    ],
    zones: [
      { zone_id: 'ROOM_1', zone_type: ZONE_TYPES.BUILDING, building_id: 'B_START', tile_ids: ['1B'] },
      { zone_id: 'STREET_1', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B'] },
      { zone_id: 'STREET_2', zone_type: ZONE_TYPES.STREET, tile_ids: ['1B', '2B'] },
      { zone_id: 'STREET_3', zone_type: ZONE_TYPES.STREET, tile_ids: ['2B'] },
      { zone_id: 'ROOM_TARGET', zone_type: ZONE_TYPES.BUILDING, building_id: 'B_TARGET', tile_ids: ['2B'] },
      { zone_id: 'ROOM_SILENT', zone_type: ZONE_TYPES.BUILDING, building_id: 'B_SILENT', tile_ids: ['2B'] },
    ],
    edges: [
      { from: 'ROOM_1', to: 'STREET_1', direction: 'E', edge_type: EDGE_TYPES.DOOR, is_open: true },
      { from: 'STREET_1', to: 'STREET_2', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'STREET_2', to: 'STREET_3', direction: 'E', edge_type: EDGE_TYPES.OPEN, is_open: true },
      { from: 'STREET_2', to: 'ROOM_TARGET', direction: 'N', edge_type: EDGE_TYPES.DOOR, is_open: false },
      { from: 'STREET_2', to: 'ROOM_SILENT', direction: 'S', edge_type: EDGE_TYPES.DOOR, is_open: false },
    ],
    buildings: [
      { building_id: 'B_START', zone_ids: ['ROOM_1'], is_revealed: true },
      { building_id: 'B_TARGET', zone_ids: ['ROOM_TARGET'], is_revealed: false },
      { building_id: 'B_SILENT', zone_ids: ['ROOM_SILENT'], is_revealed: false },
    ],
    cars,
    zombies,
    equipment_deck: equipmentDeck,
    shuffle_decks: shuffleDecks,
    deal_starting_equipment: false,
    mission: {
      mission_id: '00',
      objectives: [{ id: 'obj_1', zone_id: 'ROOM_TARGET', completed: false }],
    },
    rng: createDeterministicRng(77),
  });

  sm.beginPlayersPhase();
  return { bus, state, sm, actions };
}

console.log('=== Zombicide V4 Milestone 1C: DataLoader + HOOK-02 Players\' Phase Verification ===\n');

// ---------------------------------------------------------------------------
// 1. DataLoader Validation & Legacy Exclusion Check
// ---------------------------------------------------------------------------
runTest('T1.1 DataLoader validates all imported JSON counts (62 equipment, 6 official + 4 custom survivors, 42 spawn, 18 tiles, 11 missions) and confirms ruleset_s1.json is absent', () => {
  const dataDirEntries = fs.readdirSync(DEFAULT_DATA_DIR);
  const hasLegacyRuleset = dataDirEntries.some((f) => f.toLowerCase().includes('ruleset_s1'));
  const searchDeck = buildSearchEquipmentDeck(gameData.equipment);

  console.log('  [DataLoader Counts]:', gameData.counts);
  console.log('  [DataLoader Data Directory Entries]:', dataDirEntries.sort());
  console.log('  [DataLoader ruleset_s1.json present?]:', hasLegacyRuleset);
  console.log('  [DataLoader Search Deck Size (in_search_deck=true)]:', searchDeck.length);
  console.log('  [DataLoader Pimpmobile IDs in Catalog]:', [
    gameData.equipmentById.get('evil_twins').id,
    gameData.equipmentById.get('ma_shotgun').id,
  ]);
  console.log('  [ADJ-19 Custom Survivor Slots]:', gameData.customSurvivorSlots.map((s) => `${s.id} (${s.custom_slot_id})`));
  console.log('  [Loaded Mission IDs]:', gameData.missions.map((m) => `${m.mission_id}:${m.name}`));

  assert.equal(gameData.counts.equipment_cards, 62);
  assert.equal(gameData.counts.official_survivors, 6);
  assert.equal(gameData.counts.custom_survivor_slots, 4);
  assert.equal(gameData.counts.zombie_cards, 42);
  assert.equal(gameData.counts.tiles, 18);
  assert.equal(gameData.counts.missions, 11);
  assert.equal(hasLegacyRuleset, false);
  assert.equal(fs.existsSync(path.join(DEFAULT_DATA_DIR, 'ruleset_s1.json')), false);
  assert.equal(fs.existsSync(path.join(DEFAULT_DATA_DIR, 'DO_NOT_USE_ruleset_s1.json')), false);
});

// ---------------------------------------------------------------------------
// 2. Q1 Move Drag Penalty & ADJ-17 Slippery Exemption
// ---------------------------------------------------------------------------
runTest('T2.1 Q1 Move Drag Penalty (2 Walkers -> 3 AP succeeds with 0 AP left; 3 Walkers -> rejected required:4 available:3) + ADJ-17 Slippery vs non-Slippery forced stop', () => {
  // Part A: Blue survivor (3 AP) leaving zone with 2 Walkers -> costs 1 + 2 = 3 AP
  const sA = buildM1CScenario({
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'STREET_1' },
      { id: 'w2', type: 'walker', zone_id: 'STREET_1' },
    ],
  });
  sA.sm.selectActiveSurvivor('wanda');
  const move2 = sA.actions.move('wanda', 'STREET_2');
  console.log('  [Q1 Leave 2 Walkers (Blue 3 AP)]:', {
    from: move2.from_zone,
    to: move2.to_zone,
    zombies_in_start: move2.zombies_in_start,
    ap_cost: move2.ap_cost,
    ap_remaining: move2.ap_remaining,
  });
  assert.equal(move2.to_zone, 'STREET_2');
  assert.equal(move2.ap_cost, 3);
  assert.equal(move2.ap_remaining, 0);

  // Part B: Blue survivor (3 AP) leaving zone with 3 Walkers -> rejected (required: 4, available: 3)
  const sB = buildM1CScenario({
    zombies: [
      { id: 'w1', type: 'walker', zone_id: 'STREET_1' },
      { id: 'w2', type: 'walker', zone_id: 'STREET_1' },
      { id: 'w3', type: 'walker', zone_id: 'STREET_1' },
    ],
  });
  sB.sm.selectActiveSurvivor('wanda');
  let err3Walkers = null;
  try {
    sB.actions.move('wanda', 'STREET_2');
  } catch (err) {
    err3Walkers = err.message;
  }
  console.log('  [Q1 Leave 3 Walkers (Blue 3 AP) Rejection]:', err3Walkers);
  assert.ok(err3Walkers && err3Walkers.includes('required: 4, available: 3'));
  assert.equal(sB.state.getSurvivor('wanda').zone_id, 'STREET_1');
  assert.equal(sB.state.getSurvivor('wanda').ap_remaining, 3);

  // Part C (ADJ-17): Josh has Slippery -> leaves 3 Walkers for 1 AP (dragPenalty = 0)
  sB.sm.endActiveSurvivorActivation();
  sB.sm.selectActiveSurvivor('josh');
  const joshMove = sB.actions.move('josh', 'STREET_2');
  console.log('  [ADJ-17 Josh (Slippery) leaves 3 Walkers]:', {
    ap_cost: joshMove.ap_cost,
    ap_remaining: joshMove.ap_remaining,
    to: joshMove.to_zone,
  });
  assert.equal(joshMove.ap_cost, 1);
  assert.equal(joshMove.ap_remaining, 2);

  // Part D (ADJ-17 / Q18): Wanda (2 Zones per Move, NO Slippery) entering zombie zone stops immediately
  const sC = buildM1CScenario({
    zombies: [{ id: 'w_mid', type: 'walker', zone_id: 'STREET_2' }],
  });
  sC.sm.selectActiveSurvivor('wanda');
  const wandaStop = sC.actions.move('wanda', ['STREET_2', 'STREET_3']);
  console.log('  [ADJ-17 Wanda 2-zone move into zombie on STREET_2]:', {
    path_traversed: wandaStop.path_traversed,
    to_zone: wandaStop.to_zone,
    stopped_by_zombies: wandaStop.stopped_by_zombies,
  });
  assert.deepEqual(wandaStop.path_traversed, ['STREET_2']);
  assert.equal(wandaStop.to_zone, 'STREET_2');
  assert.equal(wandaStop.stopped_by_zombies, true);
});

// ---------------------------------------------------------------------------
// 3. Q3 Search Limit, Free Self-Reorganize, Q10 Unloaded Trade, Dual Reload & Reshuffle
// ---------------------------------------------------------------------------
runTest('T3.1 Q3 Search 1x/turn limit (even with free search), free self-reorganize, Q10 unloaded sawed_off_shotgun trade persistence, dual reload, and reshuffle exclusions', () => {
  const { state, sm, actions } = buildM1CScenario({
    equipmentDeck: ['katana', 'pistol'],
    shuffleDecks: false,
  });

  const ned = state.getSurvivor('ned'); // Ned has blue skill plus_1_free_search_action!
  const phil = state.getSurvivor('phil');

  // Give Ned a passive Flashlight in reserve (active_in_bag=true -> draws 2 cards!) and an unloaded Sawed-off Shotgun
  ned.reserve_slots.push(actions.createCardInstance('flashlight'));
  const unloadedSawedOff = actions.createCardInstance('sawed_off_shotgun');
  unloadedSawedOff.is_loaded = false;
  ned.hand_slots.push(unloadedSawedOff);

  sm.selectActiveSurvivor('ned');

  // 1st search using Ned's free Search Action (costs 0 AP, draws 2 cards due to reserve Flashlight!)
  const search1 = actions.search('ned', { useFreeSearch: true });
  console.log('  [Q3 1st Search (Ned free search + reserve Flashlight)]:', {
    ap_cost: search1.ap_cost,
    ap_remaining: search1.ap_remaining,
    searched_this_turn: search1.searched_this_turn,
    drawn: search1.drawn_cards.map((d) => `${d.card.card_id}(${d.placed_in})`),
  });
  assert.equal(search1.ap_cost, 0);
  assert.equal(search1.searched_this_turn, true);
  assert.equal(search1.drawn_cards.length, 2);

  // Attempt 2nd search in same turn -> REJECTED even if trying to spend AP or free search
  let secondSearchErr = null;
  try {
    actions.search('ned', { useFreeSearch: false });
  } catch (err) {
    secondSearchErr = err.message;
  }
  console.log('  [Q3 2nd Search Rejection]:', secondSearchErr);
  assert.ok(secondSearchErr && secondSearchErr.includes('already searched this turn'));

  // Free post-search self-reorganize (0 AP): move katana into hand_slots
  const katanaRef = ned.hand_slots.find((c) => c.card_id === 'katana') || ned.reserve_slots.find((c) => c.card_id === 'katana');
  const pistolRef = ned.hand_slots.find((c) => c.card_id === 'pistol') || ned.reserve_slots.find((c) => c.card_id === 'pistol');
  const flashRef = ned.reserve_slots.find((c) => c.card_id === 'flashlight');
  const freeReorg = actions.freeReorganizeAfterSearch('ned', {
    hand_slots: [unloadedSawedOff, katanaRef],
    reserve_slots: [flashRef, pistolRef],
  });
  console.log('  [Q3 Free Self-Reorganize after Search]:', {
    ap_cost: freeReorg.ap_cost,
    ap_remaining: freeReorg.ap_remaining,
    hands: freeReorg.hand_slots.map((c) => c.card_id),
    reserve: freeReorg.reserve_slots.map((c) => c.card_id),
  });
  assert.equal(freeReorg.ap_cost, 0);
  assert.equal(ned.ap_remaining, 3);

  // Q10 Trade unloaded sawed_off_shotgun to same-zone teammate Phil (costs 1 AP)
  const tradeRes = actions.reorganizeAndTrade('ned', {
    partnerId: 'phil',
    giveToPartner: [{ slotArea: 'hand', slotIndex: 0 }],
  });
  const philSawedOff = phil.hand_slots.find((c) => c.card_id === 'sawed_off_shotgun');
  console.log('  [Q10 Trade unloaded sawed_off_shotgun Ned -> Phil]:', {
    ap_cost: tradeRes.ap_cost,
    ned_ap_remaining: tradeRes.ap_remaining,
    phil_received: philSawedOff,
  });
  assert.equal(tradeRes.ap_cost, 1);
  assert.equal(ned.ap_remaining, 2);
  assert.ok(philSawedOff);
  assert.equal(philSawedOff.is_loaded, false); // Q10: MUST remain unloaded after trade!

  // Switch to Phil: trying to fire unloaded sawed_off_shotgun fails loudly; dual-wield reload reloads BOTH for 1 AP
  actions.doNothing('ned');
  sm.selectActiveSurvivor('phil');

  let fireUnloadedErr = null;
  try {
    actions.declareCombat('phil', { mode: 'ranged', weaponSlotIndices: [0], targetZoneId: 'ROOM_1' });
  } catch (err) {
    fireUnloadedErr = err.message;
  }
  console.log('  [Q10 Fire Unloaded Sawed-Off Rejection]:', fireUnloadedErr);
  assert.ok(fireUnloadedErr && fireUnloadedErr.includes('unloaded'));

  // Give Phil a 2nd unloaded sawed_off_shotgun and verify 1 AP reloads BOTH (NODE_H2_07)
  const secondSawedOff = actions.createCardInstance('sawed_off_shotgun');
  secondSawedOff.is_loaded = false;
  phil.hand_slots.push(secondSawedOff);
  const reloadRes = actions.reload('phil');
  console.log('  [NODE_H2_07 Dual Sawed-Off Reload (1 AP)]:', reloadRes);
  assert.equal(reloadRes.ap_cost, 1);
  assert.deepEqual(reloadRes.reloaded_weapons, ['sawed_off_shotgun', 'sawed_off_shotgun']);
  assert.equal(phil.hand_slots[0].is_loaded, true);
  assert.equal(phil.hand_slots[1].is_loaded, true);

  // Reshuffle exclusion check: discard contains excluded cards + 1 valid card (machete)
  state.equipment_deck = [];
  state.equipment_discard = ['wounded', 'pan', 'molotov', 'evil_twins', 'ma_shotgun', 'machete'];
  const philSearch = actions.search('phil');
  console.log('  [NODE_H2_02 Reshuffle Exclusion Draw]:', {
    drawn: philSearch.drawn_cards.map((d) => d.card.card_id),
    remaining_deck: state.equipment_deck,
  });
  assert.deepEqual(philSearch.drawn_cards.map((d) => d.card.card_id), ['machete']);
  assert.equal(state.equipment_deck.length, 0);
});

// ---------------------------------------------------------------------------
// 4. Q9 0-AP Crafting (Molotov & Sniper Rifle) + Wounded Never Discardable
// ---------------------------------------------------------------------------
runTest('T4.1 Q9 0-AP Crafting: glass_bottle + gasoline -> molotov (0 AP) and rifle + scope -> sniper_rifle (0 AP) with instant free equip + Wounded lock', () => {
  const { state, sm, actions } = buildM1CScenario();
  const phil = state.getSurvivor('phil');

  phil.hand_slots.push(actions.createCardInstance('glass_bottle'));
  phil.reserve_slots.push(actions.createCardInstance('gasoline'));
  phil.reserve_slots.push(actions.createCardInstance('rifle'));
  phil.reserve_slots.push(actions.createCardInstance('scope'));

  sm.selectActiveSurvivor('phil');
  const apBefore = phil.ap_remaining;

  const molotovRes = actions.craftItem('phil', 'craft_molotov', { equipToHand: true });
  const sniperRes = actions.craftItem('phil', 'craft_sniper_rifle', { equipToHand: true });

  console.log('  [Q9 Craft Molotov]:', {
    ap_cost: molotovRes.ap_cost,
    equipped_in: molotovRes.equipped_in,
    output: molotovRes.output_card.card_id,
    ap_remaining: molotovRes.ap_remaining,
  });
  console.log('  [Q9 Craft Sniper Rifle]:', {
    ap_cost: sniperRes.ap_cost,
    equipped_in: sniperRes.equipped_in,
    output: sniperRes.output_card.card_id,
    ap_remaining: sniperRes.ap_remaining,
  });
  console.log('  [Q9 Phil Hand Slots]:', phil.hand_slots.map((c) => c.card_id));

  assert.equal(molotovRes.ap_cost, 0);
  assert.equal(sniperRes.ap_cost, 0);
  assert.equal(phil.ap_remaining, apBefore);
  assert.deepEqual(phil.hand_slots.map((c) => c.card_id), ['molotov', 'sniper_rifle']);

  // Wounded card can NEVER be discarded
  phil.reserve_slots.push(actions.createCardInstance('wounded'));
  assert.throws(() => actions.discardCard('phil', 'reserve', 0), /Wounded cards can NEVER be discarded/);
});

// ---------------------------------------------------------------------------
// 5. ADJ-08 & ADJ-09 Car Rules (Pimpmobile Search, Police Car Aaahh!!, In-Car Whitelist & Drive Hook)
// ---------------------------------------------------------------------------
runTest('T5.1 ADJ-08 & ADJ-09 Car Rules: Pimpmobile search consumes searched_this_turn, Police Car Aaahh!! interrupt, in-car blocks SEARCH/TRADE/OBJECTIVE/DOOR, allows CHANGE_SEATS/DRIVE/GET_OUT', () => {
  const { bus, state, sm, actions } = buildM1CScenario({
    cars: [
      { car_id: 'pimp_1', car_type: 'pimpmobile', zone_id: 'STREET_1' },
      { car_id: 'police_1', car_type: 'police_car', zone_id: 'STREET_1' },
    ],
    equipmentDeck: ['canned_food', 'aaahh', 'shotgun'],
    shuffleDecks: false,
  });

  const carZoneEvents = [];
  bus.on(EVENTS.CAR_ZONE_ENTERED, (e) => carZoneEvents.push(e.payload));

  // Wanda searches Pimpmobile (ADJ-08: sets searched_this_turn = true & draws evil_twins or ma_shotgun)
  sm.selectActiveSurvivor('wanda');
  const pimpSearch = actions.search('wanda', { carId: 'pimp_1' });
  console.log('  [ADJ-08 Pimpmobile Search]:', {
    source: pimpSearch.source,
    searched_this_turn: pimpSearch.searched_this_turn,
    drawn: pimpSearch.drawn_cards.map((d) => d.card.card_id),
    remaining_pimpmobile_pool: state.pimpmobile_pool,
    car_searched_flag: state.getCar('pimp_1').searched_pimpmobile,
  });
  assert.equal(pimpSearch.searched_this_turn, true);
  assert.equal(state.getCar('pimp_1').searched_pimpmobile, true);
  assert.ok(['evil_twins', 'ma_shotgun'].includes(pimpSearch.drawn_cards[0].card.card_id));

  // Wanda cannot search again this turn (ADJ-08)
  assert.throws(() => actions.search('wanda', { carId: 'police_1' }), /already searched this turn/);

  // Wanda gets into Pimpmobile (costs 1 AP; 1 AP left) -> give her 4 AP (Yellow) to test multiple in-car actions
  actions.getInCar('wanda', 'pimp_1', { seat: CAR_SEATS.DRIVER });
  assert.equal(state.getSurvivor('wanda').in_car_id, 'pimp_1');
  assert.equal(state.getSurvivor('wanda').car_seat, CAR_SEATS.DRIVER);

  // ADJ-09 In-Car Whitelist: SEARCH, REORGANIZE_AND_TRADE, TAKE_OBJECTIVE, OPEN_DOOR MUST be blocked!
  const blockedActions = {};
  for (const [label, fn] of [
    ['SEARCH', () => actions.search('wanda', { carId: 'police_1' })],
    ['REORGANIZE_AND_TRADE', () => actions.reorganizeAndTrade('wanda')],
    ['TAKE_OBJECTIVE', () => actions.takeObjective('wanda', 'obj_1')],
    ['OPEN_DOOR', () => actions.openDoor('wanda', 'ROOM_1')],
  ]) {
    try {
      fn();
    } catch (err) {
      blockedActions[label] = err.message;
    }
  }
  console.log('  [ADJ-09 In-Car Blocked Actions]:', blockedActions);
  assert.ok(blockedActions.SEARCH.includes('ADJ-09'));
  assert.ok(blockedActions.REORGANIZE_AND_TRADE.includes('ADJ-09'));
  assert.ok(blockedActions.TAKE_OBJECTIVE.includes('ADJ-09'));
  assert.ok(blockedActions.OPEN_DOOR.includes('ADJ-09'));

  // ADJ-09 Allowed in car: DRIVE_A_CAR (1-2 street zones, emits step-by-step zone entry), CHANGE_SEATS, GET_OUT
  const driveRes = actions.driveCar('wanda', ['STREET_2', 'STREET_3']);
  console.log('  [ADJ-09 Drive Car 2 Zones]:', {
    from: driveRes.from_zone,
    to: driveRes.to_zone,
    zones_step_by_step: driveRes.zones_step_by_step,
    emitted_zone_steps: carZoneEvents.map((e) => `${e.step_index}:${e.zone_id}`),
  });
  assert.deepEqual(driveRes.zones_step_by_step, ['STREET_1', 'STREET_2', 'STREET_3']);
  assert.deepEqual(carZoneEvents.map((e) => e.zone_id), ['STREET_1', 'STREET_2', 'STREET_3']);
  assert.equal(state.getSurvivor('wanda').zone_id, 'STREET_3');

  // Give Wanda AP to test CHANGE_SEATS and GET_OUT
  state.getSurvivor('wanda').ap_remaining = 2;
  const seatRes = actions.changeSeats('wanda');
  const exitRes = actions.getOutOfCar('wanda');
  console.log('  [ADJ-09 In-Car Allowed Actions]:', {
    change_seats: `${seatRes.previous_seat} -> ${seatRes.new_seat}`,
    get_out_in_car_id: state.getSurvivor('wanda').in_car_id,
    get_out_zone: exitRes.zone_id,
  });
  assert.equal(seatRes.new_seat, CAR_SEATS.PASSENGER);
  assert.equal(state.getSurvivor('wanda').in_car_id, null);

  // Q19 Police Car Search: discards canned_food, hits aaahh -> spawns Walker & pushes INT_AAAHH_SPAWN immediately!
  sm.endActiveSurvivorActivation();
  sm.selectActiveSurvivor('josh');
  const policeRes = actions.search('josh', { carId: 'police_1' });
  console.log('  [Q19 Police Car Search -> Aaahh!! Interrupt]:', {
    discarded_non_weapons: policeRes.discarded_during_search,
    drawn_weapons: policeRes.drawn_cards,
    aaahh_interrupt: policeRes.aaahh_interrupt,
    interrupt_stack_top: state.interrupt_stack[state.interrupt_stack.length - 1]?.type,
    walkers_in_street_1: state.getZombieCountInZone('STREET_1'),
  });
  assert.deepEqual(policeRes.discarded_during_search, ['canned_food']);
  assert.equal(policeRes.drawn_cards.length, 0);
  assert.equal(state.interrupt_stack[0].type, INTERRUPT_TYPES.INT_AAAHH_SPAWN);
  assert.equal(state.getZombieCountInZone('STREET_1'), 1);
});

// ---------------------------------------------------------------------------
// 6. Mission 00 Door Open (Pan Rejected, Fire Axe +1 Noise + Reveal + INT_BUILDING_SPAWN, Crowbar +0 Noise)
// ---------------------------------------------------------------------------
runTest('T6.1 Mission 00 Door Open: Pan rejected; Fire Axe succeeds (+1 noise, building.is_revealed=true, INT_BUILDING_SPAWN); Crowbar succeeds (+0 noise); re-open never re-spawns', () => {
  const { state, sm, actions } = buildM1CScenario();
  const wanda = state.getSurvivor('wanda');
  wanda.zone_id = 'STREET_2';
  wanda.hand_slots.push(actions.createCardInstance('pan'));

  sm.selectActiveSurvivor('wanda');

  // Opening door with Pan -> REJECTED (can_open_door: false)
  let panErr = null;
  try {
    actions.openDoor('wanda', 'ROOM_TARGET');
  } catch (err) {
    panErr = err.message;
  }
  console.log('  [M00 Door Open with Pan Rejection]:', panErr);
  assert.ok(panErr && panErr.includes('can_open_door'));
  assert.equal(state.getBuilding('B_TARGET').is_revealed, false);

  // Equip Fire Axe -> opens door to ROOM_TARGET: +1 noise, building.is_revealed=true, INT_BUILDING_SPAWN pushed
  wanda.hand_slots = [actions.createCardInstance('fire_axe')];
  const noiseBeforeAxe = state.getZone('STREET_2').noise_tokens;
  const axeOpen = actions.openDoor('wanda', 'ROOM_TARGET');
  console.log('  [M00 Door Open with Fire Axe]:', {
    weapon: axeOpen.weapon_id,
    noise_added: axeOpen.noise_added,
    zone_noise_tokens: state.getZone('STREET_2').noise_tokens,
    zone_total_noise: getZoneNoise(state, 'STREET_2'),
    building_is_revealed: state.getBuilding('B_TARGET').is_revealed,
    interrupt_stack_top: state.interrupt_stack[state.interrupt_stack.length - 1]?.type,
  });
  assert.equal(axeOpen.noise_added, 1);
  assert.equal(state.getZone('STREET_2').noise_tokens, noiseBeforeAxe + 1);
  assert.equal(state.getBuilding('B_TARGET').is_revealed, true);
  assert.equal(state.interrupt_stack.length, 1);
  assert.equal(state.interrupt_stack[0].type, INTERRUPT_TYPES.INT_BUILDING_SPAWN);

  // Pop INT_BUILDING_SPAWN, re-lock door (simulating Lock it down), re-open -> MUST NOT re-spawn!
  sm.popInterrupt({ spawned: true });
  setDoorOpen(state, 'STREET_2', 'ROOM_TARGET', false);
  const reopen = actions.openDoor('wanda', 'ROOM_TARGET');
  console.log('  [NODE_H2_03 Re-open already revealed building]:', {
    building_revealed: reopen.building_revealed,
    interrupt_pushed: reopen.interrupt_pushed,
    interrupt_stack_depth: state.interrupt_stack.length,
  });
  assert.equal(reopen.building_revealed, null);
  assert.equal(reopen.interrupt_pushed, null);
  assert.equal(state.interrupt_stack.length, 0);

  // Equip Crowbar -> opens door to ROOM_SILENT: +0 noise (open_door_noisy: false)
  wanda.hand_slots = [actions.createCardInstance('crowbar')];
  const noiseBeforeCrowbar = state.getZone('STREET_2').noise_tokens;
  const crowbarOpen = actions.openDoor('wanda', 'ROOM_SILENT');
  console.log('  [M00 Door Open with Crowbar]:', {
    weapon: crowbarOpen.weapon_id,
    noise_added: crowbarOpen.noise_added,
    zone_noise_tokens_unchanged: state.getZone('STREET_2').noise_tokens === noiseBeforeCrowbar,
    building_is_revealed: state.getBuilding('B_SILENT').is_revealed,
    interrupt_pushed: crowbarOpen.interrupt_pushed,
  });
  assert.equal(crowbarOpen.noise_added, 0);
  assert.equal(state.getZone('STREET_2').noise_tokens, noiseBeforeCrowbar);
  assert.equal(state.getBuilding('B_SILENT').is_revealed, true);
  assert.ok(crowbarOpen.interrupt_pushed);
});

console.log(`=== SUMMARY: ${passedCount} passed, ${failedCount} failed ===`);
if (failedCount > 0) {
  process.exit(1);
}
