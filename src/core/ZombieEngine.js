/**
 * Zombicide V4 — HOOK-04 Zombies' Phase AI, Pathfinding, Splitting, Runner Act 2 & Spawning Engine
 *
 * Strictly implements SPEC_LOCK_V4.md HOOK-04 (NODE_H4_01..NODE_H4_04)
 * and Locked Adjudications ADJ-02, ADJ-03, ADJ-04, ADJ-13, ADJ-14, ADJ-15.
 * Zero DOM / browser dependencies. Fail-Loudly on illegal state or invalid inputs.
 */

import { EVENTS, EventBus } from './EventBus.js';
import {
  EDGE_TYPES,
  EQUIPMENT_RESHUFFLE_EXCLUDED_IDS,
  GameState,
  PHASES,
  normalizeEquipmentCard,
  shuffleArray,
} from './GameState.js';
import { getLoudestZones, getZoneNoise } from './NoiseEngine.js';
import {
  INTERRUPT_TYPES,
  PENDING_INPUT_TYPES,
  StateMachine,
} from './StateMachine.js';
import {
  canMoveBetween,
  getOutgoingEdges,
  hasLOS,
  isEdgePassable,
} from './TopologyEngine.js';

export class ZombieEngine {
  /**
   * @param {GameState} state
   * @param {StateMachine} stateMachine
   * @param {EventBus} eventBus
   * @param {object} options
   * @param {object} options.gameData Validated gameData bundle (containing `spawn.cardsById` or `cardsById`)
   * @param {() => number} [options.rng=Math.random] Injectable RNG for deterministic reshuffles
   */
  constructor(state, stateMachine, eventBus, { gameData = null, rng = Math.random } = {}) {
    if (!(state instanceof GameState)) {
      throw new Error('ZombieEngine: First argument must be an instance of GameState.');
    }
    if (!(stateMachine instanceof StateMachine)) {
      throw new Error('ZombieEngine: Second argument must be an instance of StateMachine.');
    }
    if (!(eventBus instanceof EventBus)) {
      throw new Error('ZombieEngine: Third argument must be an instance of EventBus.');
    }
    const cardsById = gameData?.spawn?.cardsById ?? gameData?.cardsById ?? null;
    if (!(cardsById instanceof Map)) {
      throw new Error(
        'ZombieEngine: Validated gameData (with spawn.cardsById) is required (browser-safe; no filesystem fallback).'
      );
    }

    this.state = state;
    this.stateMachine = stateMachine;
    this.eventBus = eventBus;
    this.rng = typeof rng === 'function' ? rng : Math.random;

    /** @type {Map<number, object>} */
    this.spawnCardsById = cardsById;

    /** @type {Array<object>} LIFO task stack enabling seamless PENDING_INPUT pause/resume and ADJ-14 nested chains */
    this._taskStack = [];
    this._zombieSeq = 0;

    /** @type {object} Rolling telemetry summary for the active/last execution run */
    this._runLog = this._createEmptyRunLog();
  }

  _createEmptyRunLog() {
    return {
      attacks: [],
      moves: [],
      splits: [],
      spawns: [],
      extra_activations: [],
      cards_drawn: [],
      reshuffles: [],
      building_spawns: [],
    };
  }

  _nextZombieId(zombieType, tag = 'spawn') {
    this._zombieSeq += 1;
    return `z_${zombieType}_${tag}_${this.state.turn_number}_${this._zombieSeq}`;
  }

  // =========================================================================
  // PURE PATHFINDING & TARGET SELECTION QUERIES (NODE_H4_02, Q11)
  // =========================================================================

  /**
   * NODE_H4_02 (Q11): Determine target zone(s) for zombies located in `originZoneId`.
   * 1. Visible alive survivors via TopologyEngine.hasLOS: pick visible survivor zone(s)
   *    with the HIGHEST total noise (ignoring distance!).
   * 2. Otherwise: pick the loudest zone(s) on the entire map via NoiseEngine.getLoudestZones.
   *
   * @param {string} originZoneId
   * @returns {{ reason: 'LOS'|'NOISE'|'NONE', target_zones: string[], max_noise: number }}
   */
  computeTargetZones(originZoneId) {
    this.state.getZone(originZoneId);

    // Priority 1: Visible zones containing at least 1 alive survivor (excluding originZoneId)
    const visibleSurvivorZoneIds = new Set();
    for (const survivor of this.state.getAliveSurvivors()) {
      if (survivor.zone_id === null || survivor.zone_id === originZoneId) continue;
      if (hasLOS(this.state, originZoneId, survivor.zone_id)) {
        visibleSurvivorZoneIds.add(survivor.zone_id);
      }
    }

    if (visibleSurvivorZoneIds.size > 0) {
      let maxNoise = -1;
      let bestZones = [];
      for (const zId of visibleSurvivorZoneIds) {
        const noise = getZoneNoise(this.state, zId);
        if (noise > maxNoise) {
          maxNoise = noise;
          bestZones = [zId];
        } else if (noise === maxNoise) {
          bestZones.push(zId);
        }
      }
      return {
        reason: 'LOS',
        target_zones: bestZones.sort(),
        max_noise: maxNoise,
      };
    }

    // Priority 2: Loudest zone(s) across the entire map
    const loudest = getLoudestZones(this.state);
    if (loudest.max_noise <= 0 || loudest.zone_ids.length === 0) {
      return { reason: 'NONE', target_zones: [], max_noise: 0 };
    }
    // If zombie is already at one of the loudest zones (distance 0), it does not move away
    if (loudest.zone_ids.includes(originZoneId)) {
      return { reason: 'NONE', target_zones: [], max_noise: loudest.max_noise };
    }

    return {
      reason: 'NOISE',
      target_zones: [...loudest.zone_ids].sort(),
      max_noise: loudest.max_noise,
    };
  }

  /**
   * BFS shortest-path next-step calculator preserving ALL tied equidistant first-step zones.
   *
   * @param {string} originZoneId
   * @param {string[]} targetZoneIds
   * @param {{ assumeDoorsOpen?: boolean }} [options]
   * @returns {{ reachable: boolean, distance: number, next_step_zones: string[], assumed_doors_open: boolean }}
   */
  findShortestNextSteps(originZoneId, targetZoneIds, { assumeDoorsOpen = false } = {}) {
    this.state.getZone(originZoneId);
    if (!Array.isArray(targetZoneIds) || targetZoneIds.length === 0) {
      return { reachable: false, distance: Infinity, next_step_zones: [], assumed_doors_open: assumeDoorsOpen };
    }

    const targetSet = new Set(targetZoneIds);
    /** @type {Map<string, number>} */
    const dist = new Map([[originZoneId, 0]]);
    /** @type {Map<string, Set<string>>} */
    const firstSteps = new Map([[originZoneId, new Set()]]);
    const queue = [originZoneId];

    while (queue.length > 0) {
      const current = queue.shift();
      const d = dist.get(current);
      const outgoing = getOutgoingEdges(this.state, current);

      for (const edge of outgoing) {
        const traversable = assumeDoorsOpen
          ? edge.edge_type !== EDGE_TYPES.WALL
          : isEdgePassable(edge);
        if (!traversable) continue;

        const next = edge.to;
        const nextDist = d + 1;
        const incomingFirstSteps =
          current === originZoneId ? new Set([next]) : firstSteps.get(current);

        if (!dist.has(next)) {
          dist.set(next, nextDist);
          firstSteps.set(next, new Set(incomingFirstSteps));
          queue.push(next);
        } else if (dist.get(next) === nextDist) {
          const existing = firstSteps.get(next);
          for (const step of incomingFirstSteps) {
            existing.add(step);
          }
        }
      }
    }

    let bestDist = Infinity;
    for (const t of targetSet) {
      if (dist.has(t) && dist.get(t) < bestDist) {
        bestDist = dist.get(t);
      }
    }

    if (bestDist === Infinity) {
      return { reachable: false, distance: Infinity, next_step_zones: [], assumed_doors_open: assumeDoorsOpen };
    }

    const unionSteps = new Set();
    for (const t of targetSet) {
      if (dist.get(t) === bestDist) {
        for (const step of firstSteps.get(t)) {
          unionSteps.add(step);
        }
      }
    }

    return {
      reachable: true,
      distance: bestDist,
      next_step_zones: Array.from(unionSteps).sort(),
      assumed_doors_open: assumeDoorsOpen,
    };
  }

  /**
   * Two-phase Zombicide S1 pathfinding (Q11 Case B):
   * 1. Shortest OPEN path (walls & closed doors block).
   * 2. ONLY if no open path exists to ANY target zone, compute shortest path assuming all closed doors are open.
   *
   * @param {string} originZoneId
   */
  computeMovePlan(originZoneId) {
    const targetInfo = this.computeTargetZones(originZoneId);
    if (targetInfo.target_zones.length === 0) {
      return {
        origin_zone: originZoneId,
        target_reason: targetInfo.reason,
        target_zones: [],
        reachable: false,
        distance: Infinity,
        next_step_zones: [],
        assumed_doors_open: false,
      };
    }

    const openPath = this.findShortestNextSteps(originZoneId, targetInfo.target_zones, {
      assumeDoorsOpen: false,
    });
    if (openPath.reachable) {
      return {
        origin_zone: originZoneId,
        target_reason: targetInfo.reason,
        target_zones: targetInfo.target_zones,
        ...openPath,
      };
    }

    const closedDoorFallback = this.findShortestNextSteps(originZoneId, targetInfo.target_zones, {
      assumeDoorsOpen: true,
    });
    return {
      origin_zone: originZoneId,
      target_reason: targetInfo.reason,
      target_zones: targetInfo.target_zones,
      ...closedDoorFallback,
    };
  }

  // =========================================================================
  // PUBLIC PHASE & INTERRUPT ENTRY POINTS
  // =========================================================================

  /**
   * STATE_03A_ZOMBIE_ACT_1 (NODE_H4_01 + NODE_H4_02):
   * All zombies on board execute Attack Pass (with Feeding Frenzy), then non-attacking zombies execute Move & Split Pass.
   */
  executeZombieAct1() {
    this._assertReadyToStart('executeZombieAct1');
    if (this.state.current_phase !== PHASES.STATE_03A_ZOMBIE_ACT_1) {
      throw new Error(
        `ZombieEngine.executeZombieAct1: Expected STATE_03A_ZOMBIE_ACT_1 (current=${this.state.current_phase}).`
      );
    }

    this._runLog = this._createEmptyRunLog();
    const allZombieIds = this.state.zombies.map((z) => z.id);
    this._pushActivationTasks(allZombieIds, 'ACT_1');
    return this._drainTaskStack();
  }

  /**
   * STATE_03B_RUNNER_ACT_2 (NODE_H4_03):
   * All surviving Runners execute a 2nd full activation (Attack Pass -> Move & Split Pass).
   */
  executeRunnerAct2() {
    this._assertReadyToStart('executeRunnerAct2');
    if (this.state.current_phase !== PHASES.STATE_03B_RUNNER_ACT_2) {
      throw new Error(
        `ZombieEngine.executeRunnerAct2: Expected STATE_03B_RUNNER_ACT_2 (current=${this.state.current_phase}).`
      );
    }

    this._runLog = this._createEmptyRunLog();
    const runnerIds = this.state.zombies
      .filter((z) => z.type === 'runner')
      .map((z) => z.id);
    this._pushActivationTasks(runnerIds, 'RUNNER_ACT_2');
    return this._drainTaskStack();
  }

  /**
   * STATE_03C_ZOMBIE_SPAWN (NODE_H4_04, ADJ-04, ADJ-14, ADJ-15):
   * Traverse active spawn zones in fixed clockwise order, drawing and resolving 1 Zombie card per zone.
   * @param {string[] | null} [spawnZonesOverride=null]
   */
  executeSpawnPhase(spawnZonesOverride = null) {
    this._assertReadyToStart('executeSpawnPhase');
    if (this.state.current_phase !== PHASES.STATE_03C_ZOMBIE_SPAWN) {
      throw new Error(
        `ZombieEngine.executeSpawnPhase: Expected STATE_03C_ZOMBIE_SPAWN (current=${this.state.current_phase}).`
      );
    }

    this._runLog = this._createEmptyRunLog();
    const zones = Array.isArray(spawnZonesOverride)
      ? [...spawnZonesOverride]
      : [...this.state.mission.spawn_zones_clockwise];

    // Push in reverse order so LIFO stack processes them strictly clockwise!
    for (let i = zones.length - 1; i >= 0; i--) {
      this._taskStack.push({
        kind: 'DRAW_AND_RESOLVE_SPAWN_ZONE',
        spawn_zone_id: zones[i],
        source: 'SPAWN_PHASE',
      });
    }

    return this._drainTaskStack();
  }

  /**
   * INT_BUILDING_SPAWN (NODE_H2_03 / NODE_H4_04):
   * Resolve an active INT_BUILDING_SPAWN interrupt by drawing 1 Zombie card per connected room
   * in player-chosen room order (pauses on BUILDING_SPAWN_ROOM_ORDER if >1 room and order omitted).
   * @param {string[] | null} [roomOrder=null]
   */
  resolveBuildingSpawn(roomOrder = null) {
    if (this.state.pending_input !== null) {
      throw new Error(
        `ZombieEngine.resolveBuildingSpawn: Cannot start while PENDING_INPUT "${this.state.pending_input.prompt_type}" is active.`
      );
    }
    const top =
      this.state.interrupt_stack.length > 0
        ? this.state.interrupt_stack[this.state.interrupt_stack.length - 1]
        : null;
    if (!top || top.type !== INTERRUPT_TYPES.INT_BUILDING_SPAWN) {
      throw new Error(
        'ZombieEngine.resolveBuildingSpawn: Top of interrupt_stack must be INT_BUILDING_SPAWN.'
      );
    }

    this._runLog = this._createEmptyRunLog();
    const roomIds = [...(top.payload?.room_zone_ids ?? [])];
    const buildingId = top.payload?.building_id ?? null;

    if (roomOrder === null && roomIds.length > 1) {
      this._taskStack.push({
        kind: 'AWAIT_BUILDING_ROOM_ORDER',
        building_id: buildingId,
        room_zone_ids: roomIds,
      });
      const req = this.stateMachine.requestPendingInput(
        PENDING_INPUT_TYPES.BUILDING_SPAWN_ROOM_ORDER,
        {
          building_id: buildingId,
          room_zone_ids: [...roomIds],
        }
      );
      return {
        status: 'PENDING_INPUT',
        pending_input: structuredClone(req),
        log: structuredClone(this._runLog),
      };
    }

    const orderedRooms = roomOrder !== null ? this._validateRoomOrder(roomIds, roomOrder) : roomIds;
    this._scheduleBuildingRoomDraws(buildingId, orderedRooms);
    return this._drainTaskStack();
  }

  /**
   * Resume execution after resolving any ZombieEngine PENDING_INPUT:
   * - WOUND_ALLOCATION (ADJ-02): `{ choice: survivorId, useGoalieMask?: boolean }` or `survivorId`
   * - EQUIPMENT_DISCARD_ON_WOUND (ADJ-13): `{ choice: cardIdOrSlotKey }` or `cardIdOrSlotKey`
   * - ABOMINATION_SPLIT_CHOICE (ADJ-03): `{ choice: nextZoneId }` or `nextZoneId`
   * - BUILDING_SPAWN_ROOM_ORDER (NODE_H2_03): `{ room_order: string[] }` or `string[]`
   *
   * @param {string | string[] | object} input
   */
  resolvePendingInput(input) {
    if (this.state.pending_input === null) {
      throw new Error('ZombieEngine.resolvePendingInput: No active PENDING_INPUT to resolve.');
    }

    const promptType = this.state.pending_input.prompt_type;
    const promptPayload = this.state.pending_input.payload;

    if (promptType === PENDING_INPUT_TYPES.WOUND_ALLOCATION) {
      const choice = typeof input === 'string' ? input : input?.choice;
      const useGoalieMask = typeof input === 'object' && input !== null && input.useGoalieMask !== undefined
        ? Boolean(input.useGoalieMask)
        : true;
      const negateWithSlotKey =
        typeof input === 'object' && input !== null && input.negateWithSlotKey !== undefined
          ? input.negateWithSlotKey
          : null;
      this.stateMachine.resolvePendingInput({ choice });
      const topTask = this._taskStack[this._taskStack.length - 1];
      if (!topTask || topTask.kind !== 'ATTACK_ZONE') {
        throw new Error('ZombieEngine.resolvePendingInput: Expected ATTACK_ZONE task on stack.');
      }
      topTask.selected_target_id = choice;
      topTask.use_goalie_mask = useGoalieMask;
      topTask.negate_with_slot_key = negateWithSlotKey;
      return this._drainTaskStack();
    }

    if (promptType === PENDING_INPUT_TYPES.EQUIPMENT_DISCARD_ON_WOUND) {
      const rawChoice = typeof input === 'string' ? input : input?.choice;
      // Allow caller to specify either exact slot_key ("hand:0") or card_id ("pistol")
      let resolvedSlotKey = rawChoice;
      if (!promptPayload.allowed_choices.includes(resolvedSlotKey)) {
        const matched = (promptPayload.cards || []).find((c) => c.card_id === rawChoice);
        if (matched) {
          resolvedSlotKey = matched.slot_key;
        }
      }
      this.stateMachine.resolvePendingInput({ choice: resolvedSlotKey });

      const topTask = this._taskStack[this._taskStack.length - 1];
      if (!topTask || topTask.kind !== 'APPLY_WOUND_EQUIPMENT_SNATCH') {
        throw new Error('ZombieEngine.resolvePendingInput: Expected APPLY_WOUND_EQUIPMENT_SNATCH task on stack.');
      }
      topTask.chosen_slot_key = resolvedSlotKey;
      return this._drainTaskStack();
    }

    if (promptType === PENDING_INPUT_TYPES.IS_THAT_ALL_NEGATE_CHOICE) {
      const rawChoice = typeof input === 'string' ? input : input?.choice;
      let resolvedChoice = rawChoice;
      if (resolvedChoice !== 'SKIP' && !promptPayload.allowed_choices.includes(resolvedChoice)) {
        const matched = (promptPayload.cards || []).find((c) => c.card_id === rawChoice);
        if (matched) {
          resolvedChoice = matched.slot_key;
        }
      }
      this.stateMachine.resolvePendingInput({ choice: resolvedChoice });

      const topTask = this._taskStack[this._taskStack.length - 1];
      if (!topTask || topTask.kind !== 'ATTACK_ZONE') {
        throw new Error('ZombieEngine.resolvePendingInput: Expected ATTACK_ZONE task on stack.');
      }
      topTask.is_that_all_decided = true;
      topTask.negate_with_slot_key = resolvedChoice === 'SKIP' ? null : resolvedChoice;
      return this._drainTaskStack();
    }

    if (
      promptType === PENDING_INPUT_TYPES.ABOMINATION_SPLIT_CHOICE ||
      promptType === PENDING_INPUT_TYPES.ABOMINATION_PATH_CHOICE
    ) {
      const choice = typeof input === 'string' ? input : input?.choice;
      this.stateMachine.resolvePendingInput({ choice });
      const topTask = this._taskStack[this._taskStack.length - 1];
      if (!topTask || topTask.kind !== 'MOVE_ABOMINATION_CHOICE') {
        throw new Error('ZombieEngine.resolvePendingInput: Expected MOVE_ABOMINATION_CHOICE task on stack.');
      }
      topTask.chosen_next_zone = choice;
      return this._drainTaskStack();
    }

    if (promptType === PENDING_INPUT_TYPES.BUILDING_SPAWN_ROOM_ORDER) {
      const roomOrder = Array.isArray(input) ? input : input?.room_order;
      const topTask = this._taskStack[this._taskStack.length - 1];
      if (!topTask || topTask.kind !== 'AWAIT_BUILDING_ROOM_ORDER') {
        throw new Error('ZombieEngine.resolvePendingInput: Expected AWAIT_BUILDING_ROOM_ORDER task on stack.');
      }
      const validated = this._validateRoomOrder(topTask.room_zone_ids, roomOrder);
      this.stateMachine.resolvePendingInput({ room_order: validated });
      this._taskStack.pop();
      this._scheduleBuildingRoomDraws(topTask.building_id, validated);
      return this._drainTaskStack();
    }

    throw new Error(
      `ZombieEngine.resolvePendingInput: Unsupported prompt_type "${String(promptType)}".`
    );
  }

  /**
   * Bug #7 (ADJ-04): Public entry point to execute an immediate INT_EXTRA_ACTIVATION for `zombieType`
   * (e.g. triggered when Aaahh!! hits Walker miniature pool exhaustion during Players' Phase).
   * @param {'walker'|'runner'|'fatty'|'abomination'} zombieType
   * @param {string} [reason='AAAHH_POOL_EXHAUSTED']
   */
  triggerExtraActivation(zombieType, reason = 'AAAHH_POOL_EXHAUSTED') {
    if (this.state.current_phase === PHASES.STATE_99_GAME_OVER) {
      return { status: 'GAME_OVER', game_over: structuredClone(this.state.game_over) };
    }
    const wasEmpty = this._taskStack.length === 0;
    if (wasEmpty) {
      this._runLog = this._createEmptyRunLog();
    }
    this._queueExtraActivation(zombieType, reason);
    if (wasEmpty) {
      return this._drainTaskStack();
    }
    return { status: 'QUEUED' };
  }

  /**
   * Direct spawn utility (also used internally by card resolution & tests) honoring:
   * - Fatty +2 Walker escorts (unless disabled, e.g., on split)
   * - Abomination duplicate replacement -> 1 Fatty + 2 Walkers (p. 9, 14)
   * - Miniature pool exhaustion -> INT_EXTRA_ACTIVATION (ADJ-04, ADJ-14)
   *
   * @param {string} zoneId
   * @param {'walker'|'runner'|'fatty'|'abomination'} zombieType
   * @param {number} count
   * @param {{ withFattyEscorts?: boolean, reason?: string }} [options]
   */
  spawnZombies(zoneId, zombieType, count, { withFattyEscorts = true, reason = 'SPAWN' } = {}) {
    this.state.getZone(zoneId);
    if (!Number.isInteger(count) || count < 0) {
      throw new Error(`ZombieEngine.spawnZombies: count must be non-negative integer, received ${count}.`);
    }
    if (count === 0 || this.state.current_phase === PHASES.STATE_99_GAME_OVER) {
      return { status: 'RESOLVED', spawned: [], extra_activations_triggered: [] };
    }

    const wasEmpty = this._taskStack.length === 0;
    if (wasEmpty) {
      this._runLog = this._createEmptyRunLog();
    }

    this._performSpawnIntoZone(zoneId, zombieType, count, { withFattyEscorts, reason });

    if (wasEmpty) {
      return this._drainTaskStack();
    }
    return { status: 'QUEUED' };
  }

  /**
   * Draw 1 Zombie card ID obeying ADJ-15:
   * Reshuffles zombie_discard immediately when zombie_deck is empty;
   * caller is responsible for pushing cardId into zombie_discard ONLY after resolution completes.
   * @returns {number | null}
   */
  drawZombieCard() {
    if (this.state.zombie_deck.length === 0) {
      if (this.state.zombie_discard.length === 0) {
        return null;
      }
      this.state.zombie_deck = shuffleArray(this.state.zombie_discard, this.rng);
      this.state.zombie_discard = [];
      const reshuffleInfo = {
        new_deck_size: this.state.zombie_deck.length,
        turn_number: this.state.turn_number,
      };
      this._runLog.reshuffles.push(reshuffleInfo);
      this.eventBus.emit(EVENTS.ZOMBIE_DECK_RESHUFFLED, reshuffleInfo);
    }

    const cardId = this.state.zombie_deck.shift();
    if (cardId === undefined) return null;

    this.eventBus.emit(EVENTS.ZOMBIE_CARD_DRAWN, {
      card_id: cardId,
      remaining_deck: this.state.zombie_deck.length,
      discard_count: this.state.zombie_discard.length,
    });
    return cardId;
  }

  // =========================================================================
  // INTERNAL LIFO TASK ENGINE (SEAMLESS PAUSE / RESUME / ADJ-14 CHAINS)
  // =========================================================================

  _assertReadyToStart(methodName) {
    if (this.state.current_phase === PHASES.STATE_99_GAME_OVER) {
      throw new Error(`ZombieEngine.${methodName}: Game is already over (STATE_99_GAME_OVER).`);
    }
    if (this.state.pending_input !== null) {
      throw new Error(
        `ZombieEngine.${methodName}: Cannot start while PENDING_INPUT "${this.state.pending_input.prompt_type}" is active.`
      );
    }
    if (this._taskStack.length > 0) {
      throw new Error(`ZombieEngine.${methodName}: Previous zombie task stack is still pending.`);
    }
  }

  /**
   * Push Attack Pass + Move Pass for a cohort of activating zombies onto the LIFO stack.
   * Snapshot Attack vs Move partition upfront to strictly enforce Feeding Frenzy (Q13)!
   * @param {string[]} cohortZombieIds
   * @param {string} activationLabel
   */
  _pushActivationTasks(cohortZombieIds, activationLabel) {
    // Snapshot cohort alive zombies right now
    const cohortZombies = this.state.zombies.filter((z) => cohortZombieIds.includes(z.id));
    if (cohortZombies.length === 0) return;

    const aliveSurvivorZones = new Set(
      this.state.getAliveSurvivors().map((s) => s.zone_id)
    );

    /** @type {Map<string, string[]>} zone_id -> attacking zombie IDs */
    const attackingByZone = new Map();
    /** @type {string[]} zombie IDs that did NOT attack and will execute Move Pass */
    const movingZombieIds = [];

    for (const z of cohortZombies) {
      if (aliveSurvivorZones.has(z.zone_id)) {
        // Feeding Frenzy: ALL activating zombies in a survivor's zone commit their action to Attack!
        if (!attackingByZone.has(z.zone_id)) {
          attackingByZone.set(z.zone_id, []);
        }
        attackingByZone.get(z.zone_id).push(z.id);
      } else {
        movingZombieIds.push(z.id);
      }
    }

    // Push MOVE_PASS underneath ATTACK_ZONE tasks (so ALL attacks finish before ANY zombie moves!)
    if (movingZombieIds.length > 0) {
      this._taskStack.push({
        kind: 'PREPARE_MOVE_PASS',
        zombie_ids: movingZombieIds,
        activation_label: activationLabel,
      });
    }

    const attackZones = Array.from(attackingByZone.keys()).sort();
    for (let i = attackZones.length - 1; i >= 0; i--) {
      const zoneId = attackZones[i];
      this._taskStack.push({
        kind: 'ATTACK_ZONE',
        zone_id: zoneId,
        attacking_zombie_ids: attackingByZone.get(zoneId),
        wounds_remaining: attackingByZone.get(zoneId).length,
        activation_label: activationLabel,
        selected_target_id: null,
        use_goalie_mask: true,
      });
    }
  }

  /**
   * Drain the LIFO _taskStack until empty, paused on PENDING_INPUT, or STATE_99_GAME_OVER.
   */
  _drainTaskStack() {
    while (
      this._taskStack.length > 0 &&
      this.state.pending_input === null &&
      this.state.current_phase !== PHASES.STATE_99_GAME_OVER
    ) {
      const task = this._taskStack[this._taskStack.length - 1];

      switch (task.kind) {
        case 'ATTACK_ZONE':
          this._stepAttackZone(task);
          break;
        case 'APPLY_WOUND_EQUIPMENT_SNATCH':
          this._stepEquipmentSnatchWound(task);
          break;
        case 'PREPARE_MOVE_PASS':
          this._taskStack.pop();
          this._expandMovePass(task);
          break;
        case 'MOVE_ZONE_COHORT':
          this._taskStack.pop();
          this._stepMoveZoneCohort(task);
          break;
        case 'MOVE_ABOMINATION_CHOICE':
          this._stepMoveAbominationChoice(task);
          break;
        case 'START_EXTRA_ACTIVATION':
          this._taskStack.pop();
          this._startExtraActivation(task);
          break;
        case 'START_EXTRA_ACTIVATION_ACTION':
          this._taskStack.pop();
          this._startExtraActivationAction(task);
          break;
        case 'POP_EXTRA_ACTIVATION':
          this._taskStack.pop();
          this.stateMachine.popInterrupt({
            zombie_type: task.zombie_type,
            completed: true,
          });
          break;
        case 'DRAW_AND_RESOLVE_SPAWN_ZONE':
          this._taskStack.pop();
          this._stepDrawAndResolveSpawnZone(task);
          break;
        case 'DISCARD_ZOMBIE_CARD':
          this._taskStack.pop();
          // ADJ-15: Card enters zombie_discard ONLY after full resolution finishes!
          this.state.zombie_discard.push(task.card_id);
          break;
        case 'FINISH_BUILDING_SPAWN':
          this._taskStack.pop();
          this.eventBus.emit(EVENTS.BUILDING_SPAWN_RESOLVED, {
            building_id: task.building_id,
            rooms_spawned: task.rooms_spawned,
          });
          this._runLog.building_spawns.push({
            building_id: task.building_id,
            rooms_spawned: task.rooms_spawned,
          });
          this.stateMachine.popInterrupt({
            building_id: task.building_id,
            rooms_spawned: task.rooms_spawned,
          });
          break;
        default:
          throw new Error(`ZombieEngine._drainTaskStack: Unknown task kind "${String(task.kind)}".`);
      }
    }

    if (this.state.current_phase === PHASES.STATE_99_GAME_OVER) {
      this._taskStack = [];
      return {
        status: 'GAME_OVER',
        game_over: structuredClone(this.state.game_over),
        log: structuredClone(this._runLog),
      };
    }

    if (this.state.pending_input !== null) {
      return {
        status: 'PENDING_INPUT',
        pending_input: structuredClone(this.state.pending_input),
        log: structuredClone(this._runLog),
      };
    }

    return {
      status: 'RESOLVED',
      log: structuredClone(this._runLog),
    };
  }

  // -------------------------------------------------------------------------
  // ATTACK PASS EXECUTION (NODE_H4_01, ADJ-02, ADJ-13)
  // -------------------------------------------------------------------------

  _stepAttackZone(task) {
    while (task.wounds_remaining > 0 && this.state.current_phase !== PHASES.STATE_99_GAME_OVER) {
      const aliveTargets = this.state.survivors.filter(
        (s) => s.is_alive && s.zone_id === task.zone_id
      );

      // Feeding Frenzy overkill: all survivors in zone already dead; remaining zombies already spent action!
      if (aliveTargets.length === 0) {
        task.wounds_remaining = 0;
        break;
      }

      let targetSurvivor = null;
      if (task.pending_target_id) {
        targetSurvivor = this.state.getSurvivor(task.pending_target_id);
        task.pending_target_id = null;
      } else if (task.selected_target_id !== null) {
        targetSurvivor = this.state.getSurvivor(task.selected_target_id);
        task.selected_target_id = null;
      } else if (aliveTargets.length > 1) {
        // ADJ-02: Multiple alive survivors in zone -> pause for manual wound allocation
        this.stateMachine.requestPendingInput(PENDING_INPUT_TYPES.WOUND_ALLOCATION, {
          zone_id: task.zone_id,
          wounds_remaining: task.wounds_remaining,
          allowed_choices: aliveTargets.map((s) => s.id),
        });
        return; // stays on top of _taskStack until resolved
      } else {
        targetSurvivor = aliveTargets[0];
      }

      // HOOK-05: Tough — ignores the FIRST zombie wound received during each Zombies' Phase (free; no prompt needed)
      if (
        this.state.survivorHasSkill(targetSurvivor, ['tough', 'Tough']) &&
        !targetSurvivor.tough_used_this_zombie_phase
      ) {
        task.wounds_remaining -= 1;
        task.use_goalie_mask = true;
        task.negate_with_slot_key = null;
        task.is_that_all_decided = false;
        targetSurvivor.tough_used_this_zombie_phase = true;
        this.eventBus.emit(EVENTS.SKILL_USED, {
          skill_id: 'tough',
          survivor_id: targetSurvivor.id,
          zone_id: task.zone_id,
          activation_label: task.activation_label,
        });
        const rec = {
          zone_id: task.zone_id,
          target_survivor_id: targetSurvivor.id,
          ignored_by_tough: true,
          negated_by_goalie_mask: false,
          killed: false,
          activation_label: task.activation_label,
        };
        this._runLog.attacks.push(rec);
        this.eventBus.emit(EVENTS.ZOMBIE_ATTACKED, rec);
        continue;
      }

      // Bug #6 (HOOK-05): Offer "Is that all you've got?" prompt (even for a lone survivor!)
      // when survivor holds >= 1 non-wound equipment card and has not yet decided for this wound.
      const hasIsThatAll = this.state.survivorHasSkill(targetSurvivor, [
        'is_that_all_youve_got',
        "Is that all you've got?",
      ]);
      if (hasIsThatAll && !task.is_that_all_decided && (task.negate_with_slot_key ?? null) === null) {
        const negatableCards = this._listNonWoundCards(targetSurvivor);
        if (negatableCards.length > 0) {
          task.pending_target_id = targetSurvivor.id;
          this.stateMachine.requestPendingInput(PENDING_INPUT_TYPES.IS_THAT_ALL_NEGATE_CHOICE, {
            survivor_id: targetSurvivor.id,
            zone_id: task.zone_id,
            wounds_remaining: task.wounds_remaining,
            allowed_choices: ['SKIP', ...negatableCards.map((c) => c.slot_key)],
            cards: negatableCards.map((c) => ({
              slot_key: c.slot_key,
              slot_area: c.slot_area,
              slot_index: c.slot_index,
              card_id: c.card.card_id,
            })),
          });
          return; // pauses cleanly; resumes with is_that_all_decided=true
        }
      }

      // Consume 1 zombie attack wound
      task.wounds_remaining -= 1;
      const useMask = task.use_goalie_mask !== false;
      task.use_goalie_mask = true;
      const negateSlotKey = task.negate_with_slot_key ?? null;
      task.negate_with_slot_key = null;
      task.is_that_all_decided = false;

      // HOOK-05: Is that all you've got? — optional discard of 1 equipment card to negate 1 wound
      if (negateSlotKey !== null && hasIsThatAll) {
        const [area, idxStr] = String(negateSlotKey).split(':');
        const idx = Number(idxStr);
        const arr = area === 'hand' ? targetSurvivor.hand_slots : targetSurvivor.reserve_slots;
        if (!arr || !Number.isInteger(idx) || idx < 0 || idx >= arr.length || arr[idx].is_wound) {
          throw new Error(
            `ZombieEngine (Is that all you've got?): Invalid non-wound slot key "${negateSlotKey}".`
          );
        }
        const [discarded] = arr.splice(idx, 1);
        if (!EQUIPMENT_RESHUFFLE_EXCLUDED_IDS.includes(discarded.card_id)) {
          this.state.equipment_discard.push(discarded.card_id);
        }
        this.eventBus.emit(EVENTS.SKILL_USED, {
          skill_id: 'is_that_all_youve_got',
          survivor_id: targetSurvivor.id,
          discarded_card_id: discarded.card_id,
        });
        const rec = {
          zone_id: task.zone_id,
          target_survivor_id: targetSurvivor.id,
          negated_by_is_that_all: discarded.card_id,
          negated_by_goalie_mask: false,
          killed: false,
          activation_label: task.activation_label,
        };
        this._runLog.attacks.push(rec);
        this.eventBus.emit(EVENTS.ZOMBIE_ATTACKED, rec);
        continue;
      }

      // Check Goalie Mask negation (ADJ-11)
      if (useMask) {
        const maskLoc = this._findCardInSurvivor(targetSurvivor, 'goalie_mask');
        if (maskLoc) {
          const arr = maskLoc.area === 'hand' ? targetSurvivor.hand_slots : targetSurvivor.reserve_slots;
          arr.splice(maskLoc.index, 1);
          this.state.equipment_discard.push('goalie_mask');
          this.eventBus.emit(EVENTS.GOALIE_MASK_USED, {
            survivor_id: targetSurvivor.id,
            negated_source: 'ZOMBIE_ATTACK',
            wounds_count: targetSurvivor.wounds_count,
          });
          const rec = {
            zone_id: task.zone_id,
            target_survivor_id: targetSurvivor.id,
            negated_by_goalie_mask: true,
            killed: false,
            activation_label: task.activation_label,
          };
          this._runLog.attacks.push(rec);
          this.eventBus.emit(EVENTS.ZOMBIE_ATTACKED, rec);
          continue;
        }
      }

      // 2nd wound -> LETHAL: INT_SURVIVOR_DEATH + discard all gear + CHECK_WIN_LOSS
      if (targetSurvivor.wounds_count >= 1) {
        this.stateMachine.pushInterrupt(INTERRUPT_TYPES.INT_SURVIVOR_DEATH, {
          survivor_id: targetSurvivor.id,
          zone_id: task.zone_id,
          cause: 'ZOMBIE_ATTACK',
        });
        this.stateMachine.killSurvivor(targetSurvivor.id, 'ZOMBIE_ATTACK');
        if (this.state.current_phase !== PHASES.STATE_99_GAME_OVER) {
          this.stateMachine.popInterrupt({
            survivor_id: targetSurvivor.id,
            died: true,
          });
        }
        const rec = {
          zone_id: task.zone_id,
          target_survivor_id: targetSurvivor.id,
          negated_by_goalie_mask: false,
          killed: true,
          activation_label: task.activation_label,
        };
        this._runLog.attacks.push(rec);
        this.eventBus.emit(EVENTS.ZOMBIE_ATTACKED, rec);
        continue;
      }

      // 1st wound -> ADJ-13 Equipment Snatch rule (p. 12):
      // If survivor holds ANY non-Wounded equipment card (even with empty slots!),
      // MUST pause to discard 1 equipment card before placing Wounded card.
      const nonWoundCards = this._listNonWoundCards(targetSurvivor);
      if (nonWoundCards.length > 0) {
        this._taskStack.push({
          kind: 'APPLY_WOUND_EQUIPMENT_SNATCH',
          survivor_id: targetSurvivor.id,
          zone_id: task.zone_id,
          activation_label: task.activation_label,
          chosen_slot_key: null,
        });
        this.stateMachine.requestPendingInput(PENDING_INPUT_TYPES.EQUIPMENT_DISCARD_ON_WOUND, {
          survivor_id: targetSurvivor.id,
          zone_id: task.zone_id,
          allowed_choices: nonWoundCards.map((c) => c.slot_key),
          cards: nonWoundCards.map((c) => ({
            slot_key: c.slot_key,
            slot_area: c.slot_area,
            slot_index: c.slot_index,
            card_id: c.card.card_id,
          })),
        });
        return; // pauses cleanly; once resolved, resumes ATTACK_ZONE for remaining wounds!
      }

      // No equipment held -> directly add Wounded card
      this._placeWoundedCardOnSurvivor(targetSurvivor, task.zone_id, task.activation_label, null);
    }

    if (task.wounds_remaining <= 0) {
      this._taskStack.pop();
    }
  }

  _stepEquipmentSnatchWound(task) {
    if (task.chosen_slot_key === null) {
      throw new Error('ZombieEngine._stepEquipmentSnatchWound: chosen_slot_key not resolved.');
    }

    const survivor = this.state.getSurvivor(task.survivor_id);
    const [slotArea, idxStr] = task.chosen_slot_key.split(':');
    const slotIndex = Number(idxStr);
    const arr = slotArea === 'hand' ? survivor.hand_slots : survivor.reserve_slots;
    if (!arr || !Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= arr.length) {
      throw new Error(`ZombieEngine._stepEquipmentSnatchWound: Invalid slot key "${task.chosen_slot_key}".`);
    }

    const [discardedCard] = arr.splice(slotIndex, 1);
    if (discardedCard.is_wound) {
      throw new Error('ZombieEngine._stepEquipmentSnatchWound (ADJ-13): Cannot discard a Wounded card.');
    }
    if (!EQUIPMENT_RESHUFFLE_EXCLUDED_IDS.includes(discardedCard.card_id)) {
      this.state.equipment_discard.push(discardedCard.card_id);
    }

    this.eventBus.emit(EVENTS.EQUIPMENT_SNATCHED_ON_WOUND, {
      survivor_id: survivor.id,
      discarded_card_id: discardedCard.card_id,
      slot_key: task.chosen_slot_key,
    });

    this._placeWoundedCardOnSurvivor(survivor, task.zone_id, task.activation_label, discardedCard.card_id);
    this._taskStack.pop();
  }

  _placeWoundedCardOnSurvivor(survivor, zoneId, activationLabel, snatchedCardId) {
    const woundCard = normalizeEquipmentCard('wounded');
    const reserveCap = this.state.getReserveCapacity(survivor);
    if (survivor.reserve_slots.length < reserveCap) {
      survivor.reserve_slots.push(woundCard);
    } else if (survivor.hand_slots.length < 2) {
      survivor.hand_slots.push(woundCard);
    } else {
      // Should never occur after ADJ-13 snatch unless somehow holding 0 non-wound cards at full capacity
      survivor.reserve_slots.push(woundCard);
    }

    survivor.wounds_count += 1;
    this.eventBus.emit(EVENTS.SURVIVOR_WOUNDED, {
      survivor_id: survivor.id,
      wounds_count: survivor.wounds_count,
      source: 'ZOMBIE_ATTACK',
      snatched_card_id: snatchedCardId,
    });

    const rec = {
      zone_id: zoneId,
      target_survivor_id: survivor.id,
      negated_by_goalie_mask: false,
      snatched_card_id: snatchedCardId,
      wounds_count: survivor.wounds_count,
      killed: false,
      activation_label: activationLabel,
    };
    this._runLog.attacks.push(rec);
    this.eventBus.emit(EVENTS.ZOMBIE_ATTACKED, rec);
  }

  _listNonWoundCards(survivor) {
    const list = [];
    survivor.hand_slots.forEach((card, idx) => {
      if (!card.is_wound && card.card_id !== 'wounded') {
        list.push({ slot_key: `hand:${idx}`, slot_area: 'hand', slot_index: idx, card });
      }
    });
    survivor.reserve_slots.forEach((card, idx) => {
      if (!card.is_wound && card.card_id !== 'wounded') {
        list.push({ slot_key: `reserve:${idx}`, slot_area: 'reserve', slot_index: idx, card });
      }
    });
    return list;
  }

  _findCardInSurvivor(survivor, cardId) {
    for (let i = 0; i < survivor.hand_slots.length; i++) {
      if (survivor.hand_slots[i].card_id === cardId) {
        return { area: 'hand', index: i, card: survivor.hand_slots[i] };
      }
    }
    for (let i = 0; i < survivor.reserve_slots.length; i++) {
      if (survivor.reserve_slots[i].card_id === cardId) {
        return { area: 'reserve', index: i, card: survivor.reserve_slots[i] };
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // MOVE & SPLIT PASS EXECUTION (NODE_H4_02, ADJ-03, ADJ-04, ADJ-14)
  // -------------------------------------------------------------------------

  _expandMovePass(task) {
    // Snapshot moving zombies grouped by origin zone BEFORE any zombie changes zone!
    const aliveMoving = this.state.zombies.filter((z) => task.zombie_ids.includes(z.id));
    /** @type {Map<string, string[]>} */
    const byOriginZone = new Map();
    for (const z of aliveMoving) {
      if (!byOriginZone.has(z.zone_id)) {
        byOriginZone.set(z.zone_id, []);
      }
      byOriginZone.get(z.zone_id).push(z.id);
    }

    const originZones = Array.from(byOriginZone.keys()).sort();
    for (let i = originZones.length - 1; i >= 0; i--) {
      const originZone = originZones[i];
      this._taskStack.push({
        kind: 'MOVE_ZONE_COHORT',
        origin_zone: originZone,
        zombie_ids: byOriginZone.get(originZone),
        activation_label: task.activation_label,
      });
    }
  }

  _stepMoveZoneCohort(task) {
    const plan = this.computeMovePlan(task.origin_zone);
    if (!plan.reachable || plan.next_step_zones.length === 0) {
      return; // No reachable target or already at loudest zone -> stay put
    }

    const cohort = this.state.zombies.filter(
      (z) => task.zombie_ids.includes(z.id) && z.zone_id === task.origin_zone
    );
    if (cohort.length === 0) return;

    const branches = plan.next_step_zones;
    const k = branches.length;

    // Single unambiguous next step -> move all zombies in cohort if edge is passable (closed door stops them!)
    if (k === 1) {
      const nextZone = branches[0];
      const blockedByClosedDoor = !canMoveBetween(this.state, task.origin_zone, nextZone);
      if (blockedByClosedDoor) {
        const stayRec = {
          from_zone: task.origin_zone,
          to_zone: task.origin_zone,
          intended_next_zone: nextZone,
          blocked_by_closed_door: true,
          zombie_ids: cohort.map((z) => z.id),
          target_reason: plan.target_reason,
          activation_label: task.activation_label,
        };
        this._runLog.moves.push(stayRec);
        this.eventBus.emit(EVENTS.ZOMBIE_MOVED, stayRec);
        return;
      }

      for (const z of cohort) {
        z.zone_id = nextZone;
      }
      const moveRec = {
        from_zone: task.origin_zone,
        to_zone: nextZone,
        blocked_by_closed_door: false,
        zombie_ids: cohort.map((z) => z.id),
        target_reason: plan.target_reason,
        activation_label: task.activation_label,
      };
      this._runLog.moves.push(moveRec);
      this.eventBus.emit(EVENTS.ZOMBIE_MOVED, moveRec);
      return;
    }

    // ---- TIED EQUIDISTANT PATHS (k > 1): SPLITTING + ADJ-03 ABOMINATION CHOICE ----
    const splittableTypes = ['walker', 'runner', 'fatty'];
    /** @type {string[]} Track any miniature shortages to trigger INT_EXTRA_ACTIVATION (ADJ-04 / ADJ-14) */
    const extraActivationsNeeded = [];

    for (const zType of splittableTypes) {
      const group = cohort.filter((z) => z.type === zType);
      if (group.length === 0) continue;

      const perBranch = Math.ceil(group.length / k);
      const totalNeeded = perBranch * k;
      const extrasNeeded = totalNeeded - group.length;

      const addedZombies = [];
      if (extrasNeeded > 0) {
        // Draw extra miniatures from miniature_pool WITHOUT Fatty escort Walkers (p. 12 / Q12)!
        const poolRes = this.state.takeFromMiniaturePool(zType, extrasNeeded);
        for (let i = 0; i < poolRes.taken; i++) {
          const newZombie = {
            id: this._nextZombieId(zType, 'split'),
            type: zType,
            zone_id: task.origin_zone,
          };
          this.state.zombies.push(newZombie);
          addedZombies.push(newZombie);
        }
        this.eventBus.emit(EVENTS.MINIATURE_POOL_UPDATED, {
          zombie_type: zType,
          remaining: poolRes.remaining,
          shortage: poolRes.shortage,
        });
        if (poolRes.shortage > 0) {
          extraActivationsNeeded.push(zType);
        }
      }

      const fullPool = [...group, ...addedZombies];
      const distribution = branches.map((bZone) => ({ zone_id: bZone, zombie_ids: [] }));

      // Distribute round-robin evenly across all k branches
      fullPool.forEach((z, idx) => {
        const branchIdx = idx % k;
        const targetBranchZone = branches[branchIdx];
        const canStep = canMoveBetween(this.state, task.origin_zone, targetBranchZone);
        if (canStep) {
          z.zone_id = targetBranchZone;
        }
        distribution[branchIdx].zombie_ids.push(z.id);
      });

      const splitRec = {
        from_zone: task.origin_zone,
        zombie_type: zType,
        original_count: group.length,
        added_from_pool: addedZombies.length,
        extras_needed: extrasNeeded,
        branches: distribution,
        activation_label: task.activation_label,
      };
      this._runLog.splits.push(splitRec);
      this.eventBus.emit(EVENTS.ZOMBIE_SPLIT, splitRec);

      for (const distEntry of distribution) {
        if (distEntry.zombie_ids.length === 0) continue;
        const blocked = !canMoveBetween(this.state, task.origin_zone, distEntry.zone_id);
        const moveRec = {
          from_zone: task.origin_zone,
          to_zone: blocked ? task.origin_zone : distEntry.zone_id,
          intended_next_zone: distEntry.zone_id,
          blocked_by_closed_door: blocked,
          zombie_ids: [...distEntry.zombie_ids],
          target_reason: plan.target_reason,
          activation_label: task.activation_label,
        };
        this._runLog.moves.push(moveRec);
        this.eventBus.emit(EVENTS.ZOMBIE_MOVED, moveRec);
      }
    }

    // Push any Extra Activations triggered by split pool shortages (ADJ-04 / ADJ-14)
    for (let i = extraActivationsNeeded.length - 1; i >= 0; i--) {
      this._queueExtraActivation(extraActivationsNeeded[i], 'SPLIT_POOL_EXHAUSTED');
    }

    // ADJ-03: Abominations NEVER split — queue PENDING_INPUT choice for each Abomination!
    const abominations = cohort.filter((z) => z.type === 'abomination');
    for (let i = abominations.length - 1; i >= 0; i--) {
      this._taskStack.push({
        kind: 'MOVE_ABOMINATION_CHOICE',
        zombie_id: abominations[i].id,
        from_zone: task.origin_zone,
        allowed_choices: [...branches],
        target_reason: plan.target_reason,
        activation_label: task.activation_label,
        chosen_next_zone: null,
      });
    }
  }

  _stepMoveAbominationChoice(task) {
    if (task.chosen_next_zone === null) {
      // ADJ-03: Pause for manual Abomination direction choice
      this.stateMachine.requestPendingInput(PENDING_INPUT_TYPES.ABOMINATION_SPLIT_CHOICE, {
        zombie_id: task.zombie_id,
        from_zone: task.from_zone,
        allowed_choices: [...task.allowed_choices],
      });
      return; // Remains on top of _taskStack until resolved
    }

    const abom = this.state.zombies.find((z) => z.id === task.zombie_id);
    if (abom && abom.zone_id === task.from_zone) {
      const blocked = !canMoveBetween(this.state, task.from_zone, task.chosen_next_zone);
      if (!blocked) {
        abom.zone_id = task.chosen_next_zone;
      }
      const moveRec = {
        from_zone: task.from_zone,
        to_zone: blocked ? task.from_zone : task.chosen_next_zone,
        intended_next_zone: task.chosen_next_zone,
        blocked_by_closed_door: blocked,
        zombie_ids: [abom.id],
        target_reason: task.target_reason,
        activation_label: task.activation_label,
        abomination_player_choice: task.chosen_next_zone,
      };
      this._runLog.moves.push(moveRec);
      this.eventBus.emit(EVENTS.ZOMBIE_MOVED, moveRec);
    }

    this._taskStack.pop();
  }

  // -------------------------------------------------------------------------
  // EXTRA ACTIVATION (INT_EXTRA_ACTIVATION, ADJ-04, ADJ-14)
  // -------------------------------------------------------------------------

  _queueExtraActivation(zombieType, reason) {
    this._taskStack.push({
      kind: 'START_EXTRA_ACTIVATION',
      zombie_type: zombieType,
      reason,
      // Runners get 2 actions per Extra Activation; Walkers / Fatties / Abominations get 1 action
      actions_count: zombieType === 'runner' ? 2 : 1,
    });
  }

  _startExtraActivation(task) {
    const frame = this.stateMachine.pushInterrupt(INTERRUPT_TYPES.INT_EXTRA_ACTIVATION, {
      zombie_type: task.zombie_type,
      reason: task.reason,
      actions_count: task.actions_count,
    });

    const record = {
      interrupt_id: frame.id,
      zombie_type: task.zombie_type,
      reason: task.reason,
      actions_count: task.actions_count,
    };
    this._runLog.extra_activations.push(record);
    this.eventBus.emit(EVENTS.EXTRA_ACTIVATION_TRIGGERED, record);

    // Push POP underneath the action pass(es) (LIFO!)
    this._taskStack.push({
      kind: 'POP_EXTRA_ACTIVATION',
      zombie_type: task.zombie_type,
      interrupt_id: frame.id,
    });

    // Push actions_count passes in reverse order (for Runner: Action 2 underneath Action 1)
    for (let step = task.actions_count; step >= 1; step--) {
      this._taskStack.push({
        kind: 'START_EXTRA_ACTIVATION_ACTION',
        zombie_type: task.zombie_type,
        action_index: step,
        reason: task.reason,
      });
    }
  }

  _startExtraActivationAction(task) {
    const matchingIds = this.state.zombies
      .filter((z) => z.type === task.zombie_type)
      .map((z) => z.id);
    if (matchingIds.length === 0) return;
    this._pushActivationTasks(
      matchingIds,
      `EXTRA_ACTIVATION_${task.zombie_type.toUpperCase()}_ACT_${task.action_index}`
    );
  }

  // -------------------------------------------------------------------------
  // SPAWNING, MANHOLE, FATTY ESCORTS, ABOMINATION DUPLICATE & BUILDING SPAWN
  // -------------------------------------------------------------------------

  _stepDrawAndResolveSpawnZone(task) {
    const cardId = this.drawZombieCard();
    if (cardId === null) return;

    const card = this.spawnCardsById.get(cardId);
    if (!card) {
      throw new Error(`ZombieEngine: Drawn unknown zombie card id "${String(cardId)}".`);
    }

    const tierKey = this.state.team_max_danger_level.toLowerCase();
    const entry = card.levels[tierKey];
    if (!entry) {
      throw new Error(`ZombieEngine: Card ${cardId} missing danger tier "${tierKey}".`);
    }

    this._runLog.cards_drawn.push({
      card_id: cardId,
      category: card.category,
      spawn_zone_id: task.spawn_zone_id,
      danger_level: this.state.team_max_danger_level,
      entry: structuredClone(entry),
      source: task.source,
    });

    // ADJ-15: Schedule discard UNDERNEATH all resolution/extra-activation tasks of this card!
    this._taskStack.push({
      kind: 'DISCARD_ZOMBIE_CARD',
      card_id: cardId,
    });

    if (entry.type === 'none') {
      return; // e.g., Extra Activation card at BLUE -> no effect
    }

    if (entry.type === 'extra_activation') {
      this._queueExtraActivation(entry.zombie_type, 'ZOMBIE_CARD_EXTRA_ACTIVATION');
      return;
    }

    if (card.category === 'manhole' || card.spawn_condition === 'manhole') {
      // Manhole Card (Q15): NO spawn at spawnZoneId; spawn on every manhole on tiles with >=1 alive survivor!
      const occupiedTileIds = new Set();
      for (const survivor of this.state.getAliveSurvivors()) {
        if (!survivor.zone_id) continue;
        const z = this.state.getZone(survivor.zone_id);
        for (const tileId of z.tile_ids) {
          occupiedTileIds.add(tileId);
        }
      }

      const manholeZones = this.state.zones.filter(
        (z) => z.manhole_count > 0 && z.tile_ids.some((tid) => occupiedTileIds.has(tid))
      );

      for (const mz of manholeZones) {
        const spawnCount = entry.count * mz.manhole_count;
        if (spawnCount > 0) {
          this._performSpawnIntoZone(mz.zone_id, entry.zombie_type, spawnCount, {
            withFattyEscorts: true,
            reason: 'MANHOLE_SPAWN',
          });
        }
      }
      return;
    }

    if (entry.type === 'spawn') {
      this._performSpawnIntoZone(task.spawn_zone_id, entry.zombie_type, entry.count, {
        withFattyEscorts: true,
        reason: task.source,
      });
    }
  }

  /**
   * Perform miniature placement for a spawn event:
   * - 2nd Abomination -> replaced by 1 Fatty + 2 Walkers (p. 9, 14)
   * - Fatty -> +2 Walkers escort per Fatty spawned (p. 9, 14)
   * - Miniature shortage -> place remaining + queue INT_EXTRA_ACTIVATION (ADJ-04, ADJ-14)
   */
  _performSpawnIntoZone(zoneId, zombieType, count, { withFattyEscorts = true, reason = 'SPAWN' } = {}) {
    if (count <= 0) return;

    if (zombieType === 'abomination') {
      for (let i = 0; i < count; i++) {
        const abomAlreadyOnBoard =
          this.state.miniature_pool.abomination === 0 ||
          this.state.zombies.some((z) => z.type === 'abomination');

        if (abomAlreadyOnBoard) {
          // Official rule p. 9 / Q17: 2nd Abomination is replaced by 1 Fatty + 2 Walkers!
          this._performSpawnIntoZone(zoneId, 'fatty', 1, {
            withFattyEscorts: true,
            reason: `${reason}_ABOMINATION_REPLACEMENT`,
          });
        } else {
          const poolRes = this.state.takeFromMiniaturePool('abomination', 1);
          const created = [];
          if (poolRes.taken === 1) {
            const z = { id: this._nextZombieId('abomination', 'spawn'), type: 'abomination', zone_id: zoneId };
            this.state.zombies.push(z);
            created.push(z.id);
          }
          this.eventBus.emit(EVENTS.MINIATURE_POOL_UPDATED, {
            zombie_type: 'abomination',
            remaining: poolRes.remaining,
            shortage: poolRes.shortage,
          });
          const rec = { zone_id: zoneId, zombie_type: 'abomination', requested: 1, spawned_ids: created, reason };
          this._runLog.spawns.push(rec);
          this.eventBus.emit(EVENTS.ZOMBIE_SPAWNED, rec);
        }
      }
      return;
    }

    const poolRes = this.state.takeFromMiniaturePool(zombieType, count);
    const createdIds = [];
    for (let i = 0; i < poolRes.taken; i++) {
      const z = { id: this._nextZombieId(zombieType, 'spawn'), type: zombieType, zone_id: zoneId };
      this.state.zombies.push(z);
      createdIds.push(z.id);
    }

    this.eventBus.emit(EVENTS.MINIATURE_POOL_UPDATED, {
      zombie_type: zombieType,
      remaining: poolRes.remaining,
      shortage: poolRes.shortage,
    });

    const spawnRec = {
      zone_id: zoneId,
      zombie_type: zombieType,
      requested: count,
      spawned_ids: createdIds,
      shortage: poolRes.shortage,
      reason,
    };
    this._runLog.spawns.push(spawnRec);
    this.eventBus.emit(EVENTS.ZOMBIE_SPAWNED, spawnRec);

    const extraActivationsToQueue = [];
    if (poolRes.shortage > 0) {
      extraActivationsToQueue.push(zombieType);
    }

    // Standard Fatty spawn brings +2 Walker escorts per Fatty spawned (p. 9, 14)
    if (zombieType === 'fatty' && withFattyEscorts && poolRes.taken > 0) {
      const escortWalkers = poolRes.taken * 2;
      const walkerPoolRes = this.state.takeFromMiniaturePool('walker', escortWalkers);
      const escortIds = [];
      for (let i = 0; i < walkerPoolRes.taken; i++) {
        const w = { id: this._nextZombieId('walker', 'escort'), type: 'walker', zone_id: zoneId };
        this.state.zombies.push(w);
        escortIds.push(w.id);
      }
      this.eventBus.emit(EVENTS.MINIATURE_POOL_UPDATED, {
        zombie_type: 'walker',
        remaining: walkerPoolRes.remaining,
        shortage: walkerPoolRes.shortage,
      });
      const escortRec = {
        zone_id: zoneId,
        zombie_type: 'walker',
        requested: escortWalkers,
        spawned_ids: escortIds,
        shortage: walkerPoolRes.shortage,
        reason: `${reason}_FATTY_ESCORTS`,
      };
      this._runLog.spawns.push(escortRec);
      this.eventBus.emit(EVENTS.ZOMBIE_SPAWNED, escortRec);

      if (walkerPoolRes.shortage > 0) {
        extraActivationsToQueue.push('walker');
      }
    }

    for (let i = extraActivationsToQueue.length - 1; i >= 0; i--) {
      this._queueExtraActivation(extraActivationsToQueue[i], 'SPAWN_POOL_EXHAUSTED');
    }
  }

  _validateRoomOrder(expectedRooms, providedOrder) {
    if (!Array.isArray(providedOrder) || providedOrder.length !== expectedRooms.length) {
      throw new Error(
        `ZombieEngine: roomOrder must contain every room exactly once (expected [${expectedRooms.join(', ')}]).`
      );
    }
    const expectedSet = new Set(expectedRooms);
    const seen = new Set();
    for (const r of providedOrder) {
      if (!expectedSet.has(r) || seen.has(r)) {
        throw new Error(`ZombieEngine: Invalid or duplicate room "${String(r)}" in roomOrder.`);
      }
      seen.add(r);
    }
    return [...providedOrder];
  }

  _scheduleBuildingRoomDraws(buildingId, orderedRooms) {
    // Push FINISH_BUILDING_SPAWN underneath room draws (LIFO!)
    this._taskStack.push({
      kind: 'FINISH_BUILDING_SPAWN',
      building_id: buildingId,
      rooms_spawned: [...orderedRooms],
    });
    for (let i = orderedRooms.length - 1; i >= 0; i--) {
      this._taskStack.push({
        kind: 'DRAW_AND_RESOLVE_SPAWN_ZONE',
        spawn_zone_id: orderedRooms[i],
        source: 'BUILDING_SPAWN',
      });
    }
  }

  /**
   * M3: Export ZombieEngine LIFO _taskStack and _zombieSeq counter for mid-interrupt save/load.
   */
  serializeRuntime() {
    return structuredClone({
      task_stack: this._taskStack,
      zombie_seq: this._zombieSeq,
    });
  }

  /**
   * M3: Restore ZombieEngine LIFO _taskStack and _zombieSeq counter.
   * @param {object} data
   */
  deserializeRuntime(data) {
    if (!data || typeof data !== 'object') {
      throw new Error('ZombieEngine.deserializeRuntime: Invalid runtime payload.');
    }
    const cloned = structuredClone(data);
    this._taskStack = Array.isArray(cloned.task_stack) ? cloned.task_stack : [];
    this._zombieSeq = Number.isInteger(cloned.zombie_seq) ? cloned.zombie_seq : 0;
  }
}
