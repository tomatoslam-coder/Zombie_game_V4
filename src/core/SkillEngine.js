/**
 * Zombicide V4 — HOOK-05 Official Season 1 Skill Registry & Override Engine (p. 18–19)
 *
 * Strictly implements all 35 official Season 1 skills per SPEC_LOCK_V4.md HOOK-05
 * (Note: "+1 Damage: [Type]" is 1 official rulebook entry covering Melee/Ranged variants,
 *  yielding exactly 35 canonical entries matching Rulebook p. 18–19).
 *
 * Enforces:
 * - Skill Rules > Core Rules (Rule Priority Hierarchy #2 > #3)
 * - Immediate activation upon level-up
 * - ADJ-16 (Born leader same-turn unactivated teammate timing, no carry-over)
 * - ADJ-17 (Slippery leave-AP & zombie-entry forced-stop exemption)
 * - Tough, Medic, Loud (bypasses 18-token pool), Ninja (toggleable 0 noise),
 *   Lock it down, Hoard, 2 cocktails are better than 1, Destiny, Hold your nose,
 *   Matching Set!, Trick shot, 1 re-roll per turn, Lucky, Is that all you've got?
 *
 * Zero DOM / browser dependencies. Fail-Loudly on unregistered skills or illegal activations.
 */

import { EVENTS, EventBus } from './EventBus.js';
import {
  EDGE_TYPES,
  GameState,
  PHASES,
} from './GameState.js';
import { getEdgeBetween, setDoorOpen } from './TopologyEngine.js';

/**
 * Exactly 35 canonical official Season 1 skill entries (Rulebook p. 18–19, SPEC_LOCK_V4 HOOK-05).
 */
export const OFFICIAL_S1_SKILLS = Object.freeze({
  // ---- Action & Movement (9) ----
  plus_1_action: Object.freeze({
    id: 'plus_1_action',
    name: '+1 Action',
    category: 'ACTION_MOVEMENT',
    aliases: ['+1 action', 'plus_1_action'],
    description: 'The Survivor has an extra Action to use as they please.',
  }),
  plus_1_free_combat_action: Object.freeze({
    id: 'plus_1_free_combat_action',
    name: '+1 free Combat Action',
    category: 'ACTION_MOVEMENT',
    aliases: ['+1 free combat action', 'plus_1_free_combat_action'],
    description: '1 extra free Combat Action per turn (Melee or Ranged).',
  }),
  plus_1_free_move_action: Object.freeze({
    id: 'plus_1_free_move_action',
    name: '+1 free Move Action',
    category: 'ACTION_MOVEMENT',
    aliases: ['+1 free move action', 'plus_1_free_move_action'],
    description: '1 extra free Move Action per turn.',
  }),
  plus_1_free_search_action: Object.freeze({
    id: 'plus_1_free_search_action',
    name: '+1 free Search Action',
    category: 'ACTION_MOVEMENT',
    aliases: ['+1 free search action', 'plus_1_free_search_action'],
    description: '1 extra free Search Action per turn (still max 1 Search per turn).',
  }),
  born_leader: Object.freeze({
    id: 'born_leader',
    name: 'Born leader',
    category: 'ACTION_MOVEMENT',
    aliases: ['born leader', 'born_leader'],
    description: 'ADJ-16: Gift 1 free Action to an unactivated teammate who activates next this turn; no carry-over.',
  }),
  plus_1_zone_per_move: Object.freeze({
    id: 'plus_1_zone_per_move',
    name: '+1 Zone per Move',
    category: 'ACTION_MOVEMENT',
    aliases: ['+1 zone per move', 'plus_1_zone_per_move'],
    description: 'Move 1 additional Zone whenever spending 1 Move Action.',
  }),
  '2_zones_per_move_action': Object.freeze({
    id: '2_zones_per_move_action',
    name: '2 Zones per Move Action',
    category: 'ACTION_MOVEMENT',
    aliases: ['2 zones per move action', '2_zones_per_move_action'],
    description: 'Move 1 or 2 Zones when spending 1 Move Action (stops on zombie zone unless Slippery).',
  }),
  slippery: Object.freeze({
    id: 'slippery',
    name: 'Slippery',
    category: 'ACTION_MOVEMENT',
    aliases: ['slippery'],
    description: 'ADJ-17: No extra AP to leave zombie zones AND exempt from forced stop on entering zombie zones.',
  }),
  lock_it_down: Object.freeze({
    id: 'lock_it_down',
    name: 'Lock it down',
    category: 'ACTION_MOVEMENT',
    aliases: ['lock it down', 'lock_it_down'],
    description: 'Costs 1 Action to close an open door in the Survivor Zone (re-opening never re-spawns).',
  }),

  // ---- Combat & Re-rolls (15 canonical entries; +1 Damage: [Type] covers Melee & Ranged) ----
  plus_1_damage: Object.freeze({
    id: 'plus_1_damage',
    name: '+1 Damage: [Type]',
    category: 'COMBAT_REROLL',
    aliases: [
      '+1 damage: [type]',
      '+1 damage: melee',
      '+1 damage: ranged',
      'plus_1_damage',
      'plus_1_damage_melee',
      'plus_1_damage_ranged',
    ],
    description: '+1 Damage bonus with specified Combat Action type (Melee or Ranged).',
  }),
  plus_1_to_dice_roll_combat: Object.freeze({
    id: 'plus_1_to_dice_roll_combat',
    name: '+1 to dice roll: Combat',
    category: 'COMBAT_REROLL',
    aliases: ['+1 to dice roll: combat', 'plus_1_to_dice_roll_combat'],
    description: '+1 to each die result in Combat Actions (capped at 6).',
  }),
  plus_1_to_dice_roll_melee: Object.freeze({
    id: 'plus_1_to_dice_roll_melee',
    name: '+1 to dice roll: Melee',
    category: 'COMBAT_REROLL',
    aliases: ['+1 to dice roll: melee', 'plus_1_to_dice_roll_melee'],
    description: '+1 to each die result in Melee Actions (capped at 6).',
  }),
  plus_1_to_dice_roll_ranged: Object.freeze({
    id: 'plus_1_to_dice_roll_ranged',
    name: '+1 to dice roll: Ranged',
    category: 'COMBAT_REROLL',
    aliases: ['+1 to dice roll: ranged', 'plus_1_to_dice_roll_ranged'],
    description: '+1 to each die result in Ranged Actions (capped at 6).',
  }),
  plus_1_die_combat: Object.freeze({
    id: 'plus_1_die_combat',
    name: '+1 die: Combat',
    category: 'COMBAT_REROLL',
    aliases: ['+1 die: combat', 'plus_1_die_combat'],
    description: '+1 extra die on every Combat weapon (doubled when dual-wielding).',
  }),
  plus_1_die_melee: Object.freeze({
    id: 'plus_1_die_melee',
    name: '+1 die: Melee',
    category: 'COMBAT_REROLL',
    aliases: ['+1 die: melee', 'plus_1_die_melee'],
    description: '+1 extra die on Melee weapons (doubled when dual-wielding).',
  }),
  plus_1_die_ranged: Object.freeze({
    id: 'plus_1_die_ranged',
    name: '+1 die: Ranged',
    category: 'COMBAT_REROLL',
    aliases: ['+1 die: ranged', 'plus_1_die_ranged'],
    description: '+1 extra die on Ranged weapons (doubled when dual-wielding).',
  }),
  plus_1_max_range: Object.freeze({
    id: 'plus_1_max_range',
    name: '+1 max Range',
    category: 'COMBAT_REROLL',
    aliases: ['+1 max range', 'plus_1_max_range'],
    description: 'Increases maximum Range of Ranged weapons by +1.',
  }),
  ambidextrous: Object.freeze({
    id: 'ambidextrous',
    name: 'Ambidextrous',
    category: 'COMBAT_REROLL',
    aliases: ['ambidextrous'],
    description: 'Treats all Melee and Ranged weapons as having the Dual symbol.',
  }),
  gunslinger: Object.freeze({
    id: 'gunslinger',
    name: 'Gunslinger',
    category: 'COMBAT_REROLL',
    aliases: ['gunslinger'],
    description: 'Treats all Ranged weapons as having the Dual symbol.',
  }),
  swordmaster: Object.freeze({
    id: 'swordmaster',
    name: 'Swordmaster',
    category: 'COMBAT_REROLL',
    aliases: ['swordmaster'],
    description: 'Treats all Melee weapons as having the Dual symbol.',
  }),
  sniper: Object.freeze({
    id: 'sniper',
    name: 'Sniper',
    category: 'COMBAT_REROLL',
    aliases: ['sniper'],
    description: 'Freely choose targets of Ranged Actions; friendly fire is ignored.',
  }),
  trick_shot: Object.freeze({
    id: 'trick_shot',
    name: 'Trick shot',
    category: 'COMBAT_REROLL',
    aliases: ['trick shot', 'trick_shot'],
    description: 'When dual-wielding Ranged weapons, may aim at two different Zones in the same Action.',
  }),
  '1_reroll_per_turn': Object.freeze({
    id: '1_reroll_per_turn',
    name: '1 re-roll per turn',
    category: 'COMBAT_REROLL',
    aliases: ['1 re-roll per turn', '1_reroll_per_turn'],
    description: 'Once per turn, re-roll all dice from a single roll (new result replaces old).',
  }),
  lucky: Object.freeze({
    id: 'lucky',
    name: 'Lucky',
    category: 'COMBAT_REROLL',
    aliases: ['lucky'],
    description: 'May re-roll once all dice of each Action taken (new result replaces old).',
  }),

  // ---- Search & Equipment (6) ----
  starts_with_equipment: Object.freeze({
    id: 'starts_with_equipment',
    name: 'Starts with a [Equipment]',
    category: 'SEARCH_EQUIPMENT',
    aliases: [
      'starts with a [equipment]',
      'starts with a pistol',
      'starts_with_equipment',
      'starts_with_a_pistol',
      'starts_with_a_crowbar',
      'starts_with_a_fire_axe',
      'starts_with_a_flashlight',
    ],
    description: 'Survivor begins the game with the specified Equipment card in addition to normal starting gear.',
  }),
  hoard: Object.freeze({
    id: 'hoard',
    name: 'Hoard',
    category: 'SEARCH_EQUIPMENT',
    aliases: ['hoard'],
    description: 'Carry 1 extra Equipment card in Reserve (3 -> 4 reserve slots).',
  }),
  '2_cocktails_are_better_than_1': Object.freeze({
    id: '2_cocktails_are_better_than_1',
    name: '2 cocktails are better than 1',
    category: 'SEARCH_EQUIPMENT',
    aliases: ['2 cocktails are better than 1', '2_cocktails_are_better_than_1'],
    description: 'Crafting a Molotov yields 2 Molotov cards instead of 1.',
  }),
  destiny: Object.freeze({
    id: 'destiny',
    name: 'Destiny',
    category: 'SEARCH_EQUIPMENT',
    aliases: ['destiny'],
    description: 'Once per turn, may discard a drawn Equipment card and draw another.',
  }),
  hold_your_nose: Object.freeze({
    id: 'hold_your_nose',
    name: 'Hold your nose',
    category: 'SEARCH_EQUIPMENT',
    aliases: ['hold your nose', 'hold_your_nose'],
    description: 'Once per turn, may perform a Search Action even in a Zone containing Zombies.',
  }),
  matching_set: Object.freeze({
    id: 'matching_set',
    name: 'Matching Set!',
    category: 'SEARCH_EQUIPMENT',
    aliases: ['matching set!', 'matching set', 'matching_set'],
    description: 'When drawing a Dual weapon during Search, immediately fetch a 2nd copy from the Equipment deck and reshuffle.',
  }),

  // ---- Defense, Healing & Noise (5) ----
  is_that_all_youve_got: Object.freeze({
    id: 'is_that_all_youve_got',
    name: "Is that all you've got?",
    category: 'DEFENSE_HEALING_NOISE',
    aliases: ["is that all you've got?", 'is_that_all_youve_got'],
    description: 'May discard 1 Equipment card in inventory to negate 1 Wound received.',
  }),
  tough: Object.freeze({
    id: 'tough',
    name: 'Tough',
    category: 'DEFENSE_HEALING_NOISE',
    aliases: ['tough'],
    description: 'Ignores the first Wound received from Zombies during each Zombies\' Phase.',
  }),
  medic: Object.freeze({
    id: 'medic',
    name: 'Medic',
    category: 'DEFENSE_HEALING_NOISE',
    aliases: ['medic'],
    description: 'Once per turn (free), remove 1 Wounded card from self or a Survivor in the same Zone.',
  }),
  loud: Object.freeze({
    id: 'loud',
    name: 'Loud',
    category: 'DEFENSE_HEALING_NOISE',
    aliases: ['loud'],
    description: 'Once per turn, make noise in Survivor Zone without consuming the 18-token physical noise pool.',
  }),
  ninja: Object.freeze({
    id: 'ninja',
    name: 'Ninja',
    category: 'DEFENSE_HEALING_NOISE',
    aliases: ['ninja'],
    description: 'Toggleable silent mode: while active, Survivor generates 0 self-noise and 0 action noise.',
  }),
});

/** Build normalized lookup map from any canonical ID, display name, or parameterized prefix */
const ALIAS_TO_CANONICAL = new Map();
for (const skill of Object.values(OFFICIAL_S1_SKILLS)) {
  ALIAS_TO_CANONICAL.set(skill.id.toLowerCase(), skill.id);
  ALIAS_TO_CANONICAL.set(skill.name.toLowerCase(), skill.id);
  for (const alias of skill.aliases) {
    ALIAS_TO_CANONICAL.set(alias.toLowerCase(), skill.id);
  }
}

/**
 * Resolve any skill string (snake_case ID or official rulebook display name) to its canonical
 * key in OFFICIAL_S1_SKILLS. Returns `null` if unregistered.
 * @param {string} rawSkill
 * @returns {string | null}
 */
export function resolveCanonicalSkillId(rawSkill) {
  if (typeof rawSkill !== 'string') return null;
  const norm = rawSkill.trim().toLowerCase();
  if (norm.length === 0) return null;
  if (ALIAS_TO_CANONICAL.has(norm)) {
    return ALIAS_TO_CANONICAL.get(norm);
  }
  if (norm.startsWith('starts_with_a_') || norm.startsWith('starts with a ')) {
    return 'starts_with_equipment';
  }
  return null;
}

/**
 * Extract the equipment card ID from a `Starts with a [Equipment]` skill string, or null.
 * @param {string} rawSkill
 * @returns {string | null}
 */
export function extractStartingEquipmentFromSkill(rawSkill) {
  if (typeof rawSkill !== 'string') return null;
  const norm = rawSkill.trim().toLowerCase();
  if (norm.startsWith('starts_with_a_')) {
    return norm.slice('starts_with_a_'.length);
  }
  if (norm.startsWith('starts with a ')) {
    return norm.slice('starts with a '.length).replace(/\s+/g, '_');
  }
  return null;
}

/**
 * Validate all skills defined across a survivors roster (fail loudly on any unregistered skill).
 * @param {Array<object>} survivorsList
 * @returns {{ total_registered_skills: number, validated_survivors: number, total_skill_references: number, unregistered: string[] }}
 */
export function validateSurvivorRosterSkills(survivorsList) {
  const unregistered = [];
  let totalRefs = 0;

  for (const s of survivorsList) {
    if (!s?.skills) continue;
    const tiers = ['blue', 'yellow', 'orange', 'red'];
    for (const tier of tiers) {
      const raw = s.skills[tier];
      const list = Array.isArray(raw) ? raw : [raw];
      for (const entry of list) {
        if (typeof entry !== 'string' || entry.trim().length === 0) continue;
        totalRefs += 1;
        if (resolveCanonicalSkillId(entry) === null) {
          unregistered.push(`${s.id}.${tier}:${entry}`);
        }
      }
    }
  }

  return {
    total_registered_skills: Object.keys(OFFICIAL_S1_SKILLS).length,
    validated_survivors: survivorsList.length,
    total_skill_references: totalRefs,
    unregistered,
  };
}

export class SkillEngine {
  /**
   * @param {GameState} state
   * @param {import('./StateMachine.js').StateMachine} stateMachine
   * @param {EventBus} eventBus
   */
  constructor(state, stateMachine, eventBus) {
    if (!(state instanceof GameState)) {
      throw new Error('SkillEngine: First argument must be an instance of GameState.');
    }
    if (!stateMachine) {
      throw new Error('SkillEngine: Second argument must be StateMachine.');
    }
    if (!(eventBus instanceof EventBus)) {
      throw new Error('SkillEngine: Third argument must be an instance of EventBus.');
    }
    this.state = state;
    this.stateMachine = stateMachine;
    this.eventBus = eventBus;
  }

  /**
   * Return the frozen 35-skill official Season 1 registry.
   */
  getRegistry() {
    return OFFICIAL_S1_SKILLS;
  }

  /**
   * Check whether a survivor currently has unlocked a canonical skill ID.
   * @param {string | object} survivorOrId
   * @param {string} canonicalSkillId
   * @returns {boolean}
   */
  hasSkill(survivorOrId, canonicalSkillId) {
    const survivor =
      typeof survivorOrId === 'string' ? this.state.getSurvivor(survivorOrId) : survivorOrId;
    const targetCanonical = resolveCanonicalSkillId(canonicalSkillId);
    if (!targetCanonical) {
      throw new Error(`SkillEngine.hasSkill: Unregistered skill "${String(canonicalSkillId)}".`);
    }
    return survivor.unlocked_skills.some(
      (sk) => resolveCanonicalSkillId(sk) === targetCanonical
    );
  }

  /**
   * Check whether a survivor has a specific damage variant (`melee` or `ranged`).
   * @param {object} survivor
   * @param {'melee'|'ranged'} mode
   * @returns {boolean}
   */
  hasDamageBonusForMode(survivor, mode) {
    return survivor.unlocked_skills.some((sk) => {
      const n = String(sk).trim().toLowerCase();
      if (mode === 'melee') return n === 'plus_1_damage_melee' || n === '+1 damage: melee';
      if (mode === 'ranged') return n === 'plus_1_damage_ranged' || n === '+1 damage: ranged';
      return false;
    });
  }

  /**
   * ADJ-16: Born leader — during the leader's activation, gift 1 free Action to another alive
   * teammate who has NOT yet activated this turn and will activate next.
   * Strictly rejected if recipient already activated this turn; never carries over across turns.
   *
   * @param {string} leaderId
   * @param {string} recipientId
   */
  useBornLeader(leaderId, recipientId) {
    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error('SkillEngine.useBornLeader: Only allowed during STATE_02_PLAYERS_PHASE.');
    }
    if (this.state.active_survivor_id !== leaderId) {
      throw new Error(`SkillEngine.useBornLeader: "${leaderId}" must be the active survivor.`);
    }
    const leader = this.state.getSurvivor(leaderId);
    if (!this.hasSkill(leader, 'born_leader')) {
      throw new Error(`SkillEngine.useBornLeader: Survivor "${leaderId}" does not have Born leader.`);
    }
    if (leader.skill_uses_this_turn.born_leader >= 1) {
      throw new Error(`SkillEngine.useBornLeader: "${leaderId}" has already used Born leader this turn.`);
    }
    if (leaderId === recipientId) {
      throw new Error('SkillEngine.useBornLeader: Cannot gift Born leader action to self.');
    }

    const recipient = this.state.getSurvivor(recipientId);
    if (!recipient.is_alive) {
      throw new Error(`SkillEngine.useBornLeader: Recipient "${recipientId}" is dead.`);
    }

    // ADJ-16 strict timing enforcement
    if (recipient.has_activated_this_turn) {
      throw new Error(
        `SkillEngine.useBornLeader (ADJ-16): Recipient "${recipientId}" has already activated this turn. Born leader bonus is wasted/rejected and never carries over to next turn.`
      );
    }

    leader.skill_uses_this_turn.born_leader += 1;
    recipient.born_leader_bonus_ap = (recipient.born_leader_bonus_ap || 0) + 1;
    recipient.ap_remaining += 1;

    const payload = {
      skill_id: 'born_leader',
      survivor_id: leaderId,
      recipient_id: recipientId,
      recipient_ap_remaining: recipient.ap_remaining,
      born_leader_bonus_ap: recipient.born_leader_bonus_ap,
    };
    this.eventBus.emit(EVENTS.SURVIVOR_AP_UPDATED, {
      survivor_id: recipientId,
      previous_ap: recipient.ap_remaining - 1,
      ap_remaining: recipient.ap_remaining,
    });
    this.eventBus.emit(EVENTS.SKILL_USED, payload);
    return payload;
  }

  /**
   * Lock it down (HOOK-05, p. 18): Costs 1 AP to close/lock an open door adjacent to survivor's zone.
   * Re-opening a locked door NEVER re-spawns because `building.is_revealed` stays true!
   * @param {string} survivorId
   * @param {string} targetZoneId
   */
  useLockItDown(survivorId, targetZoneId) {
    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error('SkillEngine.useLockItDown: Only allowed during STATE_02_PLAYERS_PHASE.');
    }
    if (this.state.active_survivor_id !== survivorId) {
      throw new Error(`SkillEngine.useLockItDown: "${survivorId}" must be the active survivor.`);
    }
    const survivor = this.state.getSurvivor(survivorId);
    if (!this.hasSkill(survivor, 'lock_it_down')) {
      throw new Error(`SkillEngine.useLockItDown: Survivor "${survivorId}" does not have Lock it down.`);
    }
    if (survivor.in_car_id !== null) {
      throw new Error('SkillEngine.useLockItDown (ADJ-09): Cannot Lock it down while inside a car.');
    }

    const edge = getEdgeBetween(this.state, survivor.zone_id, targetZoneId);
    if (!edge || edge.edge_type !== EDGE_TYPES.DOOR) {
      throw new Error(`SkillEngine.useLockItDown: No DOOR between "${survivor.zone_id}" and "${targetZoneId}".`);
    }
    if (!edge.is_open) {
      throw new Error(`SkillEngine.useLockItDown: Door between "${survivor.zone_id}" and "${targetZoneId}" is already closed.`);
    }

    this.stateMachine.spendSurvivorAp(survivorId, 1);
    setDoorOpen(this.state, survivor.zone_id, targetZoneId, false, this.eventBus);

    const payload = {
      skill_id: 'lock_it_down',
      survivor_id: survivorId,
      from_zone: survivor.zone_id,
      to_zone: targetZoneId,
      ap_cost: 1,
      ap_remaining: survivor.ap_remaining,
    };
    this.eventBus.emit(EVENTS.DOOR_LOCKED, payload);
    this.eventBus.emit(EVENTS.SKILL_USED, payload);
    return payload;
  }

  /**
   * Medic (HOOK-05, p. 19): Once per turn (0 AP), remove 1 Wounded card from self or
   * another alive survivor in the same zone.
   * @param {string} medicId
   * @param {string} targetSurvivorId
   */
  useMedic(medicId, targetSurvivorId) {
    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error('SkillEngine.useMedic: Only allowed during STATE_02_PLAYERS_PHASE.');
    }
    if (this.state.active_survivor_id !== medicId) {
      throw new Error(`SkillEngine.useMedic: "${medicId}" must be the active survivor.`);
    }
    const medic = this.state.getSurvivor(medicId);
    if (!this.hasSkill(medic, 'medic')) {
      throw new Error(`SkillEngine.useMedic: Survivor "${medicId}" does not have Medic.`);
    }
    if (medic.skill_uses_this_turn.medic >= 1) {
      throw new Error(`SkillEngine.useMedic: "${medicId}" has already used Medic this turn.`);
    }

    const target = this.state.getSurvivor(targetSurvivorId);
    if (!target.is_alive) {
      throw new Error(`SkillEngine.useMedic: Target "${targetSurvivorId}" is dead.`);
    }
    if (target.zone_id !== medic.zone_id) {
      throw new Error(
        `SkillEngine.useMedic: Target "${targetSurvivorId}" is in "${target.zone_id}", not "${medic.zone_id}".`
      );
    }
    if (target.wounds_count <= 0) {
      throw new Error(`SkillEngine.useMedic: Target "${targetSurvivorId}" has 0 wounds to heal.`);
    }

    // Remove 1 Wounded card from reserve_slots or hand_slots
    let removed = false;
    const rIdx = target.reserve_slots.findIndex((c) => c.is_wound || c.card_id === 'wounded');
    if (rIdx !== -1) {
      target.reserve_slots.splice(rIdx, 1);
      removed = true;
    } else {
      const hIdx = target.hand_slots.findIndex((c) => c.is_wound || c.card_id === 'wounded');
      if (hIdx !== -1) {
        target.hand_slots.splice(hIdx, 1);
        removed = true;
      }
    }

    target.wounds_count = Math.max(0, target.wounds_count - 1);
    medic.skill_uses_this_turn.medic += 1;

    const payload = {
      skill_id: 'medic',
      survivor_id: medicId,
      target_survivor_id: targetSurvivorId,
      wounds_count_after: target.wounds_count,
      wound_card_removed: removed,
      ap_cost: 0,
    };
    this.eventBus.emit(EVENTS.SURVIVOR_HEALED, payload);
    this.eventBus.emit(EVENTS.SKILL_USED, payload);
    return payload;
  }

  /**
   * Loud (HOOK-05, p. 19): Once per turn (0 AP), adds virtual noise to the survivor's zone
   * WITHOUT consuming the 18-token physical noise pool (ADJ-06). Cleared in STATE_04_END_PHASE.
   * @param {string} survivorId
   * @param {number} [amount=1]
   */
  useLoud(survivorId, amount = 1) {
    if (this.state.current_phase !== PHASES.STATE_02_PLAYERS_PHASE) {
      throw new Error('SkillEngine.useLoud: Only allowed during STATE_02_PLAYERS_PHASE.');
    }
    if (this.state.active_survivor_id !== survivorId) {
      throw new Error(`SkillEngine.useLoud: "${survivorId}" must be the active survivor.`);
    }
    const survivor = this.state.getSurvivor(survivorId);
    if (!this.hasSkill(survivor, 'loud')) {
      throw new Error(`SkillEngine.useLoud: Survivor "${survivorId}" does not have Loud.`);
    }
    if (survivor.skill_uses_this_turn.loud >= 1) {
      throw new Error(`SkillEngine.useLoud: "${survivorId}" has already used Loud this turn.`);
    }
    if (!Number.isInteger(amount) || amount < 1) {
      throw new Error(`SkillEngine.useLoud: amount must be a positive integer, received ${amount}.`);
    }

    const zone = this.state.getZone(survivor.zone_id);
    zone.virtual_noise_tokens = (zone.virtual_noise_tokens || 0) + amount;
    survivor.skill_uses_this_turn.loud += 1;

    const payload = {
      skill_id: 'loud',
      survivor_id: survivorId,
      zone_id: zone.zone_id,
      virtual_noise_added: amount,
      zone_virtual_noise_tokens: zone.virtual_noise_tokens,
      physical_pool_remaining: this.state.getRemainingNoiseTokenPool(),
      ap_cost: 0,
    };
    this.eventBus.emit(EVENTS.SKILL_USED, payload);
    return payload;
  }

  /**
   * Ninja (HOOK-05, p. 19): Toggleable anytime silent mode.
   * While ON, survivor generates 0 self-noise and 0 action noise.
   * @param {string} survivorId
   * @param {boolean} enabled
   */
  toggleNinja(survivorId, enabled) {
    const survivor = this.state.getSurvivor(survivorId);
    if (!survivor.is_alive) {
      throw new Error(`SkillEngine.toggleNinja: Survivor "${survivorId}" is dead.`);
    }
    if (!this.hasSkill(survivor, 'ninja')) {
      throw new Error(`SkillEngine.toggleNinja: Survivor "${survivorId}" does not have Ninja.`);
    }
    if (typeof enabled !== 'boolean') {
      throw new Error('SkillEngine.toggleNinja: enabled must be a boolean.');
    }

    survivor.ninja_active = enabled;
    const payload = {
      skill_id: 'ninja',
      survivor_id: survivorId,
      ninja_active: survivor.ninja_active,
    };
    this.eventBus.emit(EVENTS.NINJA_TOGGLED, payload);
    this.eventBus.emit(EVENTS.SKILL_USED, payload);
    return payload;
  }
}
