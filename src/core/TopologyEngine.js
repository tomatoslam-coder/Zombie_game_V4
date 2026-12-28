/**
 * Zombicide V4 — HOOK-01 Spatial Topology, LOS & Movement Connectivity Engine
 *
 * Strictly implements SPEC_LOCK_V4.md HOOK-01 (NODE_H1_01, NODE_H1_02, NODE_H1_03)
 * and Locked Adjudication ADJ-05 (cardinal N/S/E/W only; no diagonals, no corner turning).
 * Zero DOM / browser dependencies. Fail-Loudly on invalid topology or unknown zones.
 */

import { EVENTS, EventBus } from './EventBus.js';
import {
  EDGE_TYPES,
  GameState,
  VALID_DIRECTIONS,
  ZONE_TYPES,
} from './GameState.js';

export const OPPOSITE_DIRECTION = Object.freeze({
  N: 'S',
  S: 'N',
  E: 'W',
  W: 'E',
});

/**
 * Validate GameState instance.
 * @param {GameState} state
 */
function assertGameState(state) {
  if (!(state instanceof GameState)) {
    throw new Error('TopologyEngine: First argument must be an instance of GameState.');
  }
}

/**
 * Validate a cardinal direction per ADJ-05 (rejects diagonals / unknown strings).
 * @param {string} direction
 */
function assertCardinalDirection(direction) {
  if (!VALID_DIRECTIONS.includes(direction)) {
    throw new Error(
      `TopologyEngine (ADJ-05): Illegal direction "${String(direction)}". Only cardinal N, S, E, W are allowed.`
    );
  }
}

/**
 * Validate that an edge allows passage / Line of Sight.
 * WALL is always impassable and opaque; DOOR requires is_open === true;
 * OPEN and OPENING require is_open !== false.
 * @param {object} edge
 * @returns {boolean}
 */
export function isEdgePassable(edge) {
  if (!edge || typeof edge !== 'object') {
    throw new Error('TopologyEngine.isEdgePassable: edge object is required.');
  }
  if (edge.edge_type === EDGE_TYPES.WALL) {
    return false;
  }
  if (edge.edge_type === EDGE_TYPES.DOOR) {
    return edge.is_open === true;
  }
  if (edge.edge_type === EDGE_TYPES.OPEN || edge.edge_type === EDGE_TYPES.OPENING) {
    return edge.is_open !== false;
  }
  throw new Error(`TopologyEngine.isEdgePassable: Unknown edge_type "${String(edge.edge_type)}".`);
}

/**
 * Validate the full spatial topology graph of a GameState (NODE_H1_01, ADJ-05).
 * Throws explicit Error on self-loops, diagonal directions, unknown zones, or contradictory mirrored edges.
 * @param {GameState} state
 */
export function validateTopology(state) {
  assertGameState(state);

  const zoneMap = new Map();
  for (const zone of state.zones) {
    if (!zone || typeof zone.zone_id !== 'string' || zone.zone_id.trim().length === 0) {
      throw new Error('TopologyEngine.validateTopology: Zone with invalid zone_id detected.');
    }
    if (zoneMap.has(zone.zone_id)) {
      throw new Error(`TopologyEngine.validateTopology: Duplicate zone_id "${zone.zone_id}".`);
    }
    if (!Object.values(ZONE_TYPES).includes(zone.zone_type)) {
      throw new Error(
        `TopologyEngine.validateTopology: Zone "${zone.zone_id}" has invalid zone_type "${String(zone.zone_type)}".`
      );
    }
    zoneMap.set(zone.zone_id, zone);
  }

  /** @type {Map<string, object>} key = `${from}->${to}` */
  const pairIndex = new Map();
  for (const edge of state.edges) {
    if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') {
      throw new Error('TopologyEngine.validateTopology: Edge missing string from/to.');
    }
    if (edge.from === edge.to) {
      throw new Error(`TopologyEngine.validateTopology: Self-loop edge on zone "${edge.from}" is illegal.`);
    }
    if (!zoneMap.has(edge.from) || !zoneMap.has(edge.to)) {
      throw new Error(
        `TopologyEngine.validateTopology: Edge ${edge.from}->${edge.to} references an unknown zone.`
      );
    }
    assertCardinalDirection(edge.direction);
    if (!Object.values(EDGE_TYPES).includes(edge.edge_type)) {
      throw new Error(
        `TopologyEngine.validateTopology: Edge ${edge.from}->${edge.to} has unknown edge_type "${String(edge.edge_type)}".`
      );
    }
    if (edge.edge_type === EDGE_TYPES.WALL && edge.is_open === true) {
      throw new Error(
        `TopologyEngine.validateTopology: WALL edge ${edge.from}->${edge.to} cannot have is_open=true.`
      );
    }

    const key = `${edge.from}->${edge.to}`;
    if (pairIndex.has(key)) {
      throw new Error(`TopologyEngine.validateTopology: Duplicate directed edge "${key}".`);
    }
    pairIndex.set(key, edge);
  }

  // Verify explicitly mirrored pairs agree on opposite direction, type, open state, and color lock
  for (const edge of state.edges) {
    const reverseKey = `${edge.to}->${edge.from}`;
    const reverse = pairIndex.get(reverseKey);
    if (!reverse) continue;

    const expectedDir = OPPOSITE_DIRECTION[edge.direction];
    if (reverse.direction !== expectedDir) {
      throw new Error(
        `TopologyEngine.validateTopology (ADJ-05): Mirrored edge ${edge.from}->${edge.to} (${edge.direction}) conflicts with ${reverse.from}->${reverse.to} (${reverse.direction}; expected ${expectedDir}).`
      );
    }
    if (
      reverse.edge_type !== edge.edge_type ||
      reverse.is_open !== edge.is_open ||
      (reverse.color_lock ?? null) !== (edge.color_lock ?? null)
    ) {
      throw new Error(
        `TopologyEngine.validateTopology: Mirrored edges ${edge.from}<->${edge.to} have mismatched properties.`
      );
    }
  }
}

/**
 * Return all normalized outgoing cardinal edges from `zoneId`, synthesizing reverse edges
 * when a mission only declared one side of an undirected border.
 * @param {GameState} state
 * @param {string} zoneId
 * @returns {Array<{ from: string, to: string, direction: string, edge_type: string, is_open: boolean, color_lock: string | null }>}
 */
export function getOutgoingEdges(state, zoneId) {
  assertGameState(state);
  state.getZone(zoneId); // fail loudly if unknown zone

  /** @type {Map<string, object>} keyed by target zone_id */
  const byTarget = new Map();

  for (const edge of state.edges) {
    assertCardinalDirection(edge.direction);
    if (edge.from === zoneId) {
      byTarget.set(edge.to, {
        from: edge.from,
        to: edge.to,
        direction: edge.direction,
        edge_type: edge.edge_type,
        is_open: edge.is_open,
        color_lock: edge.color_lock ?? null,
      });
    }
  }

  for (const edge of state.edges) {
    if (edge.to === zoneId) {
      const reversed = {
        from: zoneId,
        to: edge.from,
        direction: OPPOSITE_DIRECTION[edge.direction],
        edge_type: edge.edge_type,
        is_open: edge.is_open,
        color_lock: edge.color_lock ?? null,
      };
      const existing = byTarget.get(edge.from);
      if (existing) {
        if (
          existing.direction !== reversed.direction ||
          existing.edge_type !== reversed.edge_type ||
          existing.is_open !== reversed.is_open ||
          existing.color_lock !== reversed.color_lock
        ) {
          throw new Error(
            `TopologyEngine: Contradictory bidirectional edge definition between "${zoneId}" and "${edge.from}".`
          );
        }
      } else {
        byTarget.set(edge.from, reversed);
      }
    }
  }

  return Array.from(byTarget.values());
}

/**
 * Return the directed edge from `fromZoneId` to `toZoneId`, or `null` if not cardinally adjacent.
 * @param {GameState} state
 * @param {string} fromZoneId
 * @param {string} toZoneId
 * @returns {object | null}
 */
export function getEdgeBetween(state, fromZoneId, toZoneId) {
  assertGameState(state);
  state.getZone(fromZoneId);
  state.getZone(toZoneId);

  if (fromZoneId === toZoneId) {
    return null;
  }

  const outgoing = getOutgoingEdges(state, fromZoneId);
  return outgoing.find((e) => e.to === toZoneId) ?? null;
}

/**
 * Update a DOOR edge's `is_open` flag (syncing both directions if mirrored).
 * Pure topology state primitive (does NOT execute HOOK-02 player actions or building spawns).
 * @param {GameState} state
 * @param {string} zoneA
 * @param {string} zoneB
 * @param {boolean} isOpen
 * @param {EventBus | null} [eventBus=null]
 */
export function setDoorOpen(state, zoneA, zoneB, isOpen, eventBus = null) {
  assertGameState(state);
  state.getZone(zoneA);
  state.getZone(zoneB);

  if (typeof isOpen !== 'boolean') {
    throw new Error('TopologyEngine.setDoorOpen: isOpen must be a boolean.');
  }

  const matchingEdges = state.edges.filter(
    (e) =>
      (e.from === zoneA && e.to === zoneB) ||
      (e.from === zoneB && e.to === zoneA)
  );

  if (matchingEdges.length === 0) {
    throw new Error(
      `TopologyEngine.setDoorOpen: No edge exists between "${zoneA}" and "${zoneB}".`
    );
  }

  for (const edge of matchingEdges) {
    if (edge.edge_type !== EDGE_TYPES.DOOR) {
      throw new Error(
        `TopologyEngine.setDoorOpen: Edge between "${zoneA}" and "${zoneB}" is "${edge.edge_type}", not DOOR.`
      );
    }
  }

  const previousOpen = matchingEdges[0].is_open;
  for (const edge of matchingEdges) {
    edge.is_open = isOpen;
  }

  const result = {
    zone_a: zoneA,
    zone_b: zoneB,
    previous_is_open: previousOpen,
    is_open: isOpen,
    color_lock: matchingEdges[0].color_lock ?? null,
  };

  if (eventBus !== null) {
    if (!(eventBus instanceof EventBus)) {
      throw new Error('TopologyEngine.setDoorOpen: eventBus must be an EventBus instance or null.');
    }
    eventBus.emit(EVENTS.DOOR_STATE_CHANGED, result);
  }

  return result;
}

/**
 * NODE_H1_03: Return all legal 1-step adjacent zones reachable via movement from `zoneId`.
 * Cardinal edges only; walls and closed doors block movement.
 * @param {GameState} state
 * @param {string} zoneId
 * @returns {string[]}
 */
export function getAdjacentMovableZones(state, zoneId) {
  const outgoing = getOutgoingEdges(state, zoneId);
  return outgoing
    .filter((edge) => isEdgePassable(edge))
    .map((edge) => edge.to);
}

/**
 * NODE_H1_03: Check whether direct 1-step movement from `fromZoneId` to `toZoneId` is legal.
 * @param {GameState} state
 * @param {string} fromZoneId
 * @param {string} toZoneId
 * @returns {boolean}
 */
export function canMoveBetween(state, fromZoneId, toZoneId) {
  assertGameState(state);
  state.getZone(fromZoneId);
  state.getZone(toZoneId);

  if (fromZoneId === toZoneId) {
    return false;
  }

  const edge = getEdgeBetween(state, fromZoneId, toZoneId);
  return edge !== null && isEdgePassable(edge);
}

/**
 * NODE_H1_02 & ADJ-05: Compute all zones visible via Line of Sight from `fromZoneId`.
 *
 * Rules strictly enforced:
 * - Same zone: always visible (distance 0).
 * - Single fixed cardinal direction N/S/E/W per ray (no diagonals, no corner turns).
 * - Closed doors and walls block LOS immediately.
 * - Street-to-Street: unlimited straight line along single direction.
 * - Indoor-to-Indoor: max 1 zone through an open doorway/opening (cannot see Room C through Room B).
 * - Street-to-Building / Building-to-Street: straight line on street, penetrating at most 1 indoor zone
 *   through an open door (symmetric; cannot see 2nd room deep or across a building).
 *
 * @param {GameState} state
 * @param {string} fromZoneId
 * @returns {Array<{ zone_id: string, distance: number, direction: string | null, path: string[] }>}
 */
export function getVisibleZones(state, fromZoneId) {
  assertGameState(state);
  const originZone = state.getZone(fromZoneId);
  const originIsBuilding = originZone.zone_type === ZONE_TYPES.BUILDING;

  /** @type {Map<string, { zone_id: string, distance: number, direction: string | null, path: string[] }>} */
  const visible = new Map();
  visible.set(fromZoneId, {
    zone_id: fromZoneId,
    distance: 0,
    direction: null,
    path: [fromZoneId],
  });

  /**
   * Trace straight ray along one fixed cardinal direction `dir`.
   * @param {string} currentZoneId
   * @param {string} dir
   * @param {number} distance
   * @param {string[]} path
   * @param {boolean} enteredBuilding
   */
  const traceRay = (currentZoneId, dir, distance, path, enteredBuilding) => {
    const outgoing = getOutgoingEdges(state, currentZoneId).filter(
      (edge) => edge.direction === dir && isEdgePassable(edge)
    );

    for (const edge of outgoing) {
      const nextZoneId = edge.to;
      if (path.includes(nextZoneId)) {
        continue; // guard against malformed cyclic graphs
      }

      const nextZone = state.getZone(nextZoneId);
      const nextDistance = distance + 1;
      const nextPath = [...path, nextZoneId];

      if (nextZone.zone_type === ZONE_TYPES.BUILDING) {
        if (originIsBuilding) {
          // Indoor -> Indoor is ONLY legal at step 1 (sharing an opening/open door).
          // If distance > 0, we already stepped out of origin building onto a street,
          // so entering another building across the street would cross > 1 indoor zone.
          if (distance === 0) {
            recordVisible(visible, nextZoneId, nextDistance, dir, nextPath);
          }
          // Always stop upon hitting/entering a building zone (cannot see Room C through Room B).
          continue;
        }

        // Origin is STREET: may penetrate at most 1 indoor zone through an open door, then STOP.
        if (!enteredBuilding) {
          recordVisible(visible, nextZoneId, nextDistance, dir, nextPath);
        }
        continue;
      }

      // nextZone.zone_type === ZONE_TYPES.STREET
      if (enteredBuilding) {
        // Cannot look out the far side of a building we already penetrated from street
        continue;
      }

      recordVisible(visible, nextZoneId, nextDistance, dir, nextPath);
      traceRay(nextZoneId, dir, nextDistance, nextPath, false);
    }
  };

  for (const dir of VALID_DIRECTIONS) {
    traceRay(fromZoneId, dir, 0, [fromZoneId], false);
  }

  return Array.from(visible.values());
}

/**
 * Helper to record shortest visible ray entry per zone_id.
 */
function recordVisible(visibleMap, zoneId, distance, direction, path) {
  const existing = visibleMap.get(zoneId);
  if (!existing || distance < existing.distance) {
    visibleMap.set(zoneId, {
      zone_id: zoneId,
      distance,
      direction,
      path,
    });
  }
}

/**
 * NODE_H1_02 & ADJ-05: Return true iff `fromZoneId` has legal Line of Sight to `toZoneId`.
 * @param {GameState} state
 * @param {string} fromZoneId
 * @param {string} toZoneId
 * @returns {boolean}
 */
export function hasLOS(state, fromZoneId, toZoneId) {
  assertGameState(state);
  state.getZone(fromZoneId);
  state.getZone(toZoneId);

  const visible = getVisibleZones(state, fromZoneId);
  return visible.some((entry) => entry.zone_id === toZoneId);
}

/**
 * Return straight-line LOS distance (0 for same zone, >=1 along cardinal ray), or null if no LOS.
 * @param {GameState} state
 * @param {string} fromZoneId
 * @param {string} toZoneId
 * @returns {number | null}
 */
export function getLOSDistance(state, fromZoneId, toZoneId) {
  assertGameState(state);
  state.getZone(fromZoneId);
  state.getZone(toZoneId);

  const entry = getVisibleZones(state, fromZoneId).find((v) => v.zone_id === toZoneId);
  return entry ? entry.distance : null;
}

/**
 * NODE_H1_01: Return the tile_ids occupied by a zone (supports multi-tile Street zones).
 * @param {GameState} state
 * @param {string} zoneId
 * @returns {string[]}
 */
export function getZoneTiles(state, zoneId) {
  assertGameState(state);
  const zone = state.getZone(zoneId);
  return [...zone.tile_ids];
}

/**
 * NODE_H1_01: Return all zone_ids residing on (or spanning across) a given tileId.
 * @param {GameState} state
 * @param {string} tileId
 * @returns {string[]}
 */
export function getZonesOnTile(state, tileId) {
  assertGameState(state);
  if (typeof tileId !== 'string' || tileId.trim().length === 0) {
    throw new Error('TopologyEngine.getZonesOnTile: tileId must be a non-empty string.');
  }
  return state.zones
    .filter((z) => z.tile_ids.includes(tileId))
    .map((z) => z.zone_id);
}

/**
 * Stateful convenience wrapper binding a GameState and optional EventBus.
 */
export class TopologyEngine {
  /**
   * @param {GameState} state
   * @param {EventBus | null} [eventBus=null]
   */
  constructor(state, eventBus = null) {
    assertGameState(state);
    if (eventBus !== null && !(eventBus instanceof EventBus)) {
      throw new Error('TopologyEngine: eventBus must be an EventBus instance or null.');
    }
    this.state = state;
    this.eventBus = eventBus;
  }

  validateTopology() {
    return validateTopology(this.state);
  }

  getOutgoingEdges(zoneId) {
    return getOutgoingEdges(this.state, zoneId);
  }

  getEdgeBetween(fromZoneId, toZoneId) {
    return getEdgeBetween(this.state, fromZoneId, toZoneId);
  }

  setDoorOpen(zoneA, zoneB, isOpen) {
    return setDoorOpen(this.state, zoneA, zoneB, isOpen, this.eventBus);
  }

  getAdjacentMovableZones(zoneId) {
    return getAdjacentMovableZones(this.state, zoneId);
  }

  canMoveBetween(fromZoneId, toZoneId) {
    return canMoveBetween(this.state, fromZoneId, toZoneId);
  }

  getVisibleZones(fromZoneId) {
    return getVisibleZones(this.state, fromZoneId);
  }

  hasLOS(fromZoneId, toZoneId) {
    return hasLOS(this.state, fromZoneId, toZoneId);
  }

  getLOSDistance(fromZoneId, toZoneId) {
    return getLOSDistance(this.state, fromZoneId, toZoneId);
  }

  getZoneTiles(zoneId) {
    return getZoneTiles(this.state, zoneId);
  }

  getZonesOnTile(tileId) {
    return getZonesOnTile(this.state, tileId);
  }
}
