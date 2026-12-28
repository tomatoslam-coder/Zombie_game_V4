/**
 * Zombicide V4 — Strict Synchronous EventBus (Headless Core)
 *
 * Enforces the Dumb UI Law & Fail-Loudly contract:
 * - Only explicitly registered event names may be subscribed to or emitted.
 * - Zero DOM / browser dependencies; 100% Node.js executable.
 */

export const EVENTS = Object.freeze({
  // Master State Machine & Turn Lifecycle
  GAME_SETUP_COMPLETED: 'game:setup_completed',
  PHASE_CHANGED: 'state:phase_changed',
  TURN_STARTED: 'turn:started',
  TURN_ENDED: 'turn:ended',
  WIN_LOSS_CHECKED: 'state:win_loss_checked',
  GAME_OVER: 'game:over',

  // Players Phase & Survivor SSOT Updates
  SURVIVOR_ACTIVATION_STARTED: 'survivor:activation_started',
  SURVIVOR_ACTIVATION_ENDED: 'survivor:activation_ended',
  SURVIVOR_AP_UPDATED: 'survivor:ap_updated',
  SURVIVOR_XP_UPDATED: 'survivor:xp_updated',
  SURVIVOR_DANGER_LEVEL_CHANGED: 'survivor:danger_level_changed',
  TEAM_MAX_DANGER_LEVEL_CHANGED: 'team:max_danger_level_changed',
  SURVIVOR_WOUNDED: 'survivor:wounded',
  SURVIVOR_DIED: 'survivor:died',

  // Zombie Phase & End Phase Lifecycle
  ZOMBIE_ACT_1_STARTED: 'zombie:act_1_started',
  ZOMBIE_ACT_1_COMPLETED: 'zombie:act_1_completed',
  RUNNER_ACT_2_STARTED: 'zombie:runner_act_2_started',
  RUNNER_ACT_2_COMPLETED: 'zombie:runner_act_2_completed',
  ZOMBIE_SPAWN_STARTED: 'zombie:spawn_started',
  ZOMBIE_SPAWN_COMPLETED: 'zombie:spawn_completed',
  NOISE_CLEARED: 'end_phase:noise_cleared',
  WEAPONS_AUTO_RELOADED: 'end_phase:weapons_auto_reloaded',

  // Interrupt Stack (LIFO) & PENDING_INPUT Pause/Resume
  INTERRUPT_PUSHED: 'interrupt:pushed',
  INTERRUPT_POPPED: 'interrupt:popped',
  PENDING_INPUT_REQUESTED: 'input:pending_requested',
  PENDING_INPUT_RESOLVED: 'input:pending_resolved',

  // Shared SSOT Resource Pools & Objectives
  MINIATURE_POOL_UPDATED: 'pool:miniature_updated',
  NOISE_POOL_UPDATED: 'pool:noise_updated',
  DECK_UPDATED: 'pool:deck_updated',
  OBJECTIVE_COMPLETED: 'mission:objective_completed',

  // HOOK-01 Spatial Topology
  DOOR_STATE_CHANGED: 'topology:door_state_changed',

  // HOOK-02 Players' Phase Actions, Inventory, Crafting, Cars & Reload
  SURVIVOR_MOVED: 'action:survivor_moved',
  SURVIVOR_SEARCHED: 'action:survivor_searched',
  DOOR_OPENED: 'action:door_opened',
  INVENTORY_REORGANIZED: 'action:inventory_reorganized',
  ITEMS_TRADED: 'action:items_traded',
  ITEM_DISCARDED: 'action:item_discarded',
  ITEM_CRAFTED: 'action:item_crafted',
  WEAPON_RELOADED: 'action:weapon_reloaded',
  CAR_ENTERED: 'action:car_entered',
  CAR_EXITED: 'action:car_exited',
  CAR_SEAT_CHANGED: 'action:car_seat_changed',
  CAR_DRIVEN: 'action:car_driven',
  CAR_ZONE_ENTERED: 'action:car_zone_entered',
  NOISE_MADE: 'action:noise_made',
  COMBAT_DECLARED: 'action:combat_declared',
  EQUIPMENT_DECK_RESHUFFLED: 'pool:equipment_deck_reshuffled',

  // HOOK-03 Combat, Car Attack, Molotov, Goalie Mask & XP Level-Up
  COMBAT_DICE_ROLLED: 'combat:dice_rolled',
  COMBAT_RESOLVED: 'combat:resolved',
  ZOMBIE_KILLED: 'combat:zombie_killed',
  MOLOTOV_DETONATED: 'combat:molotov_detonated',
  CAR_ATTACK_RESOLVED: 'combat:car_attack_resolved',
  GOALIE_MASK_USED: 'combat:goalie_mask_used',
  LEVEL_UP_SKILL_SELECTED: 'survivor:level_up_skill_selected',

  // HOOK-04 Zombies' Phase AI, Pathfinding, Splitting & Spawning
  ZOMBIE_ATTACKED: 'zombie:attacked',
  ZOMBIE_MOVED: 'zombie:moved',
  ZOMBIE_SPLIT: 'zombie:split',
  ZOMBIE_SPAWNED: 'zombie:spawned',
  ZOMBIE_CARD_DRAWN: 'zombie:card_drawn',
  ZOMBIE_DECK_RESHUFFLED: 'pool:zombie_deck_reshuffled',
  EXTRA_ACTIVATION_TRIGGERED: 'zombie:extra_activation_triggered',
  BUILDING_SPAWN_RESOLVED: 'zombie:building_spawn_resolved',
  EQUIPMENT_SNATCHED_ON_WOUND: 'survivor:equipment_snatched_on_wound',

  // HOOK-05 Official Skills & Mission Assembly
  SKILL_USED: 'skill:used',
  NINJA_TOGGLED: 'skill:ninja_toggled',
  SURVIVOR_HEALED: 'survivor:healed',
  DOOR_LOCKED: 'action:door_locked',
  MISSION_ASSEMBLED: 'mission:assembled',
});

export const REGISTERED_EVENT_NAMES = Object.freeze(Object.values(EVENTS));

export class EventBus {
  /**
   * @param {string[]} [extraRegisteredEvents] Optional additional event names for future Hook modules.
   */
  constructor(extraRegisteredEvents = []) {
    if (!Array.isArray(extraRegisteredEvents)) {
      throw new Error('EventBus: extraRegisteredEvents must be an array of strings.');
    }

    this._registry = new Set(REGISTERED_EVENT_NAMES);
    for (const name of extraRegisteredEvents) {
      if (typeof name !== 'string' || name.trim().length === 0) {
        throw new Error(`EventBus: invalid extra event name "${String(name)}".`);
      }
      this._registry.add(name);
    }

    /** @type {Map<string, Set<Function>>} */
    this._listeners = new Map();
    for (const name of this._registry) {
      this._listeners.set(name, new Set());
    }
  }

  /**
   * Fail loudly if an event name is not in the strict registry.
   * @param {string} eventName
   */
  _assertRegistered(eventName) {
    if (typeof eventName !== 'string' || !this._registry.has(eventName)) {
      throw new Error(
        `EventBus: Unregistered event "${String(eventName)}". ` +
        `Register event names in EVENTS before subscribing or emitting.`
      );
    }
  }

  /**
   * Fail loudly if a handler is not callable.
   * @param {unknown} handler
   */
  _assertHandler(handler) {
    if (typeof handler !== 'function') {
      throw new Error(`EventBus: Listener must be a function, received ${typeof handler}.`);
    }
  }

  /**
   * Subscribe synchronously to a registered event.
   * @param {string} eventName
   * @param {Function} handler
   * @returns {Function} Unsubscribe callback.
   */
  on(eventName, handler) {
    this._assertRegistered(eventName);
    this._assertHandler(handler);
    this._listeners.get(eventName).add(handler);
    return () => this.off(eventName, handler);
  }

  /**
   * Subscribe synchronously for a single emission.
   * @param {string} eventName
   * @param {Function} handler
   * @returns {Function} Unsubscribe callback.
   */
  once(eventName, handler) {
    this._assertRegistered(eventName);
    this._assertHandler(handler);
    const wrapped = (payload) => {
      this.off(eventName, wrapped);
      handler(payload);
    };
    return this.on(eventName, wrapped);
  }

  /**
   * Unsubscribe a listener from a registered event.
   * @param {string} eventName
   * @param {Function} handler
   */
  off(eventName, handler) {
    this._assertRegistered(eventName);
    this._assertHandler(handler);
    this._listeners.get(eventName).delete(handler);
  }

  /**
   * Emit a registered event synchronously to all current listeners.
   * @param {string} eventName
   * @param {object} [payload]
   * @returns {number} Number of listeners invoked.
   */
  emit(eventName, payload = {}) {
    this._assertRegistered(eventName);
    const snapshot = Array.from(this._listeners.get(eventName));
    const envelope = Object.freeze({
      event: eventName,
      payload,
    });
    for (const listener of snapshot) {
      listener(envelope);
    }
    return snapshot.length;
  }

  /**
   * Remove all listeners for a specific registered event, or all events if omitted.
   * @param {string} [eventName]
   */
  clear(eventName) {
    if (eventName !== undefined) {
      this._assertRegistered(eventName);
      this._listeners.get(eventName).clear();
      return;
    }
    for (const set of this._listeners.values()) {
      set.clear();
    }
  }

  /**
   * Count active listeners on a registered event.
   * @param {string} eventName
   * @returns {number}
   */
  listenerCount(eventName) {
    this._assertRegistered(eventName);
    return this._listeners.get(eventName).size;
  }

  /**
   * Return an immutable list of all registered event names.
   * @returns {readonly string[]}
   */
  getRegisteredEvents() {
    return Object.freeze(Array.from(this._registry));
  }
}
