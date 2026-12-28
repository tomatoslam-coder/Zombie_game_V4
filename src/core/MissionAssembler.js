/**
 * Zombicide V4 — HOOK-06 Mission 00–10 Map Assembler & Setup Builder
 *
 * Strictly implements SPEC_LOCK_V4.md HOOK-06 & ADJ-05:
 * - Reads `data/zombicide_s1_tiles.json` and `data/missions/mission_s1_m00.json`..`m10.json`.
 * - Applies clockwise tile rotations (0, 90, 180, 270 deg) and `grid_pos` coordinates.
 * - Merges adjacent cross-tile street zones (`tile_ids`, summed `manhole_count`).
 * - Aligns cross-tile interior building openings (`EDGE_TYPES.OPENING`) and computes connected `buildings[]`.
 * - Emits strictly cardinal N/S/E/W edges (zero diagonals, zero self-loops, zero duplicates)
 *   verified by `TopologyEngine.validateTopology`.
 * - Populates doors (including color locks), vehicles, objectives, clockwise active spawn zones,
 *   permanent noise zones (e.g., M07), initial zombies, and Mission 00 special setup
 *   (`zombie_deck_ids: [1,2,3,4,41]`, `equipment_deck_top_stack: ['pistol','fire_axe','crowbar']`,
 *   Pans to all survivors + Phil's extra Pistol).
 *
 * Zero DOM / browser dependencies. Fail-Loudly on invalid tile, door, or mission references.
 */

import { buildSearchEquipmentDeck } from './DataValidator.js';
import {
  EDGE_TYPES,
  ZONE_TYPES,
  shuffleArray,
} from './GameState.js';
import { extractStartingEquipmentFromSkill } from './SkillEngine.js';

const CLOCKWISE_DIRS = Object.freeze(['N', 'E', 'S', 'W']);

/**
 * Rotate a cardinal direction clockwise by `rotationDeg` (0, 90, 180, 270).
 * @param {'N'|'E'|'S'|'W'} dir
 * @param {number} rotationDeg
 * @returns {'N'|'E'|'S'|'W'}
 */
export function rotateDirectionCW(dir, rotationDeg) {
  const idx = CLOCKWISE_DIRS.indexOf(dir);
  if (idx === -1) {
    throw new Error(`MissionAssembler.rotateDirectionCW: Invalid cardinal direction "${String(dir)}".`);
  }
  const steps = ((rotationDeg % 360) + 360) % 360;
  if (steps !== 0 && steps !== 90 && steps !== 180 && steps !== 270) {
    throw new Error(`MissionAssembler.rotateDirectionCW: Invalid rotation_deg "${String(rotationDeg)}". Must be 0, 90, 180, or 270.`);
  }
  return CLOCKWISE_DIRS[(idx + steps / 90) % 4];
}

/**
 * Rotate a normalized [x, y] point in [0, 1]^2 clockwise by `rotationDeg`.
 * Screen/board coordinates: x increases East, y increases South.
 * @param {[number, number]} pt
 * @param {number} rotationDeg
 * @returns {[number, number]}
 */
export function rotatePointCW(pt, rotationDeg) {
  const [x, y] = pt;
  const deg = ((rotationDeg % 360) + 360) % 360;
  switch (deg) {
    case 0:
      return [x, y];
    case 90:
      return [1 - y, x];
    case 180:
      return [1 - x, 1 - y];
    case 270:
      return [y, 1 - x];
    default:
      throw new Error(`MissionAssembler.rotatePointCW: Invalid rotation_deg "${String(rotationDeg)}".`);
  }
}

/**
 * Rotate a normalized bounding box [x1, y1, x2, y2] clockwise by `rotationDeg`.
 * @param {[number, number, number, number]} bbox
 * @param {number} rotationDeg
 * @returns {[number, number, number, number]}
 */
export function rotateBboxCW(bbox, rotationDeg) {
  const [x1, y1, x2, y2] = bbox;
  const p1 = rotatePointCW([x1, y1], rotationDeg);
  const p2 = rotatePointCW([x2, y2], rotationDeg);
  return [
    Math.min(p1[0], p2[0]),
    Math.min(p1[1], p2[1]),
    Math.max(p1[0], p2[0]),
    Math.max(p1[1], p2[1]),
  ];
}

/**
 * Compute cardinal direction (N, S, E, W) from world point A to world point B.
 * Strictly cardinal (ADJ-05, never returns diagonals).
 * @param {[number, number]} a
 * @param {[number, number]} b
 * @returns {'N'|'S'|'E'|'W'}
 */
function computeCardinalDirection(a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'E' : 'W';
  }
  return dy >= 0 ? 'S' : 'N';
}

/**
 * Simple Union-Find structure for merging adjacent cross-tile street sub-zones.
 */
class DisjointSet {
  constructor(keys) {
    /** @type {Map<string, string>} */
    this.parent = new Map();
    for (const k of keys) {
      this.parent.set(k, k);
    }
  }

  find(k) {
    let root = k;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root);
    }
    let curr = k;
    while (curr !== root) {
      const next = this.parent.get(curr);
      this.parent.set(curr, root);
      curr = next;
    }
    return root;
  }

  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (ra < rb) {
      this.parent.set(rb, ra);
    } else {
      this.parent.set(ra, rb);
    }
  }
}

/**
 * Assemble the complete spatial topology, entities, and metadata for a single mission JSON.
 *
 * @param {object} mission Validated mission JSON (m00..m10)
 * @param {object} tilesData Output of `DataLoader.loadTiles()` (containing `.tiles` map)
 */
export function assembleMissionMap(mission, tilesData) {
  if (!mission || !Array.isArray(mission.layout) || mission.layout.length === 0) {
    throw new Error('MissionAssembler.assembleMissionMap: Valid mission with non-empty layout is required.');
  }
  const tilesMap = tilesData?.tiles ?? tilesData;
  if (!tilesMap || typeof tilesMap !== 'object') {
    throw new Error('MissionAssembler.assembleMissionMap: Valid tiles map is required.');
  }

  /** @type {Map<string, object>} gridKey "col,row" -> placed tile record */
  const placedByGrid = new Map();
  /** @type {Map<string, object>} tile_id -> placed tile record */
  const placedByTileId = new Map();
  /** @type {Map<string, object>} subKey "tile_id:local_zone_id" -> rotated sub-zone record */
  const subZones = new Map();

  for (const placement of mission.layout) {
    const { tile_id: tileId, grid_pos: gridPos, rotation_deg: rotDeg = 0 } = placement;
    const tileDef = tilesMap[tileId];
    if (!tileDef) {
      throw new Error(`MissionAssembler: Unknown tile_id "${String(tileId)}" in mission "${mission.mission_id}".`);
    }
    if (!Array.isArray(gridPos) || gridPos.length !== 2) {
      throw new Error(`MissionAssembler: Invalid grid_pos on tile "${tileId}" in mission "${mission.mission_id}".`);
    }
    const [col, row] = gridPos;
    const gridKey = `${col},${row}`;
    if (placedByGrid.has(gridKey)) {
      throw new Error(`MissionAssembler: Duplicate tile placement at grid_pos [${gridKey}] in mission "${mission.mission_id}".`);
    }

    // Count manholes per local zone
    const manholeCountByLocal = new Map();
    if (Array.isArray(tileDef.manholes) && tileDef.manholes.length > 0) {
      for (const mh of tileDef.manholes) {
        manholeCountByLocal.set(mh.zone_id, (manholeCountByLocal.get(mh.zone_id) || 0) + 1);
      }
    }

    const tileSubZones = [];
    for (const z of tileDef.zones) {
      const subKey = `${tileId}:${z.id}`;
      const rotatedEdges = (z.tile_edges || []).map((d) => rotateDirectionCW(d, rotDeg));
      const rotatedBbox = rotateBboxCW(z.bbox_norm, rotDeg);
      const rotatedCenter = rotatePointCW(z.center_norm, rotDeg);
      const worldCenter = [col + rotatedCenter[0], row + rotatedCenter[1]];
      const worldBbox = [
        col + rotatedBbox[0],
        row + rotatedBbox[1],
        col + rotatedBbox[2],
        row + rotatedBbox[3],
      ];

      const mhCount = manholeCountByLocal.has(z.id)
        ? manholeCountByLocal.get(z.id)
        : (z.has_manhole ? 1 : 0);

      const subRecord = {
        sub_key: subKey,
        tile_id: tileId,
        local_id: z.id,
        zone_type: z.type === 'building' ? ZONE_TYPES.BUILDING : ZONE_TYPES.STREET,
        building_group: z.building_group ? `${tileId}_${z.building_group}` : null,
        rotated_edges: rotatedEdges,
        rotated_bbox: rotatedBbox,
        rotated_center: rotatedCenter,
        world_center: worldCenter,
        world_bbox: worldBbox,
        manhole_count: mhCount,
      };
      subZones.set(subKey, subRecord);
      tileSubZones.push(subRecord);
    }

    // Rotate tile_edge_openings
    const rotatedOpenings = (tileDef.tile_edge_openings || []).map((op) => ({
      sub_key: `${tileId}:${op.zone_id}`,
      tile_id: tileId,
      local_zone_id: op.zone_id,
      edge: rotateDirectionCW(op.edge, rotDeg),
      pos_norm: rotatePointCW(op.pos_norm, rotDeg),
    }));

    const placedTile = {
      tile_id: tileId,
      col,
      row,
      rotation_deg: rotDeg,
      tileDef,
      subZones: tileSubZones,
      openings: rotatedOpenings,
    };
    placedByGrid.set(gridKey, placedTile);
    placedByTileId.set(tileId, placedTile);
  }

  // ---- STEP 1: Merge adjacent cross-tile street zones via DisjointSet ----
  const ds = new DisjointSet(subZones.keys());

  const tryMergeAcrossBorder = (tileA, tileB, dirFromA, dirFromB, seamAxis) => {
    const streetsA = tileA.subZones.filter(
      (s) => s.zone_type === ZONE_TYPES.STREET && s.rotated_edges.includes(dirFromA)
    );
    const streetsB = tileB.subZones.filter(
      (s) => s.zone_type === ZONE_TYPES.STREET && s.rotated_edges.includes(dirFromB)
    );

    for (const sA of streetsA) {
      const [aMin, aMax] =
        seamAxis === 'y'
          ? [sA.rotated_bbox[1], sA.rotated_bbox[3]]
          : [sA.rotated_bbox[0], sA.rotated_bbox[2]];
      for (const sB of streetsB) {
        const [bMin, bMax] =
          seamAxis === 'y'
            ? [sB.rotated_bbox[1], sB.rotated_bbox[3]]
            : [sB.rotated_bbox[0], sB.rotated_bbox[2]];
        const overlap = Math.min(aMax, bMax) - Math.max(aMin, bMin);
        if (overlap > 0.08) {
          ds.union(sA.sub_key, sB.sub_key);
        }
      }
    }
  };

  for (const tileA of placedByGrid.values()) {
    const eastTile = placedByGrid.get(`${tileA.col + 1},${tileA.row}`);
    if (eastTile) {
      tryMergeAcrossBorder(tileA, eastTile, 'E', 'W', 'y');
    }
    const southTile = placedByGrid.get(`${tileA.col},${tileA.row + 1}`);
    if (southTile) {
      tryMergeAcrossBorder(tileA, southTile, 'S', 'N', 'x');
    }
  }

  // Group sub-zones by Union-Find root into logical zones
  /** @type {Map<string, Array<object>>} */
  const groups = new Map();
  for (const sub of subZones.values()) {
    const root = ds.find(sub.sub_key);
    if (!groups.has(root)) {
      groups.set(root, []);
    }
    groups.get(root).push(sub);
  }

  /** @type {Map<string, string>} "tile_id:local_id" -> logical zone_id */
  const localToLogical = new Map();
  /** @type {Array<object>} */
  const logicalZones = [];
  /** @type {Map<string, object>} */
  const logicalZoneById = new Map();
  /** @type {Map<string, Set<string>>} logical building zone_id -> tile building_group tags (e.g. "7B_b1") */
  const buildingGroupTagsByZone = new Map();
  /** @type {Record<string, { world_center: [number, number], world_bbox: [number, number, number, number], sub_zones: Array<{ tile_id: string, local_id: string, world_bbox: [number, number, number, number], world_center: [number, number] }> }>} */
  const zoneGeometry = {};

  for (const members of groups.values()) {
    members.sort((a, b) => a.sub_key.localeCompare(b.sub_key));
    const logicalId = members.length === 1 ? members[0].sub_key : members.map((m) => m.sub_key).join('+');
    const tileIds = Array.from(new Set(members.map((m) => m.tile_id))).sort();
    const manholeCount = members.reduce((sum, m) => sum + m.manhole_count, 0);
    const zoneType = members[0].zone_type;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let sumCx = 0;
    let sumCy = 0;

    for (const m of members) {
      localToLogical.set(m.sub_key, logicalId);
      if (m.building_group) {
        if (!buildingGroupTagsByZone.has(logicalId)) {
          buildingGroupTagsByZone.set(logicalId, new Set());
        }
        buildingGroupTagsByZone.get(logicalId).add(m.building_group);
      }
      if (m.world_bbox[0] < minX) minX = m.world_bbox[0];
      if (m.world_bbox[1] < minY) minY = m.world_bbox[1];
      if (m.world_bbox[2] > maxX) maxX = m.world_bbox[2];
      if (m.world_bbox[3] > maxY) maxY = m.world_bbox[3];
      sumCx += m.world_center[0];
      sumCy += m.world_center[1];
    }

    zoneGeometry[logicalId] = {
      world_center: [sumCx / members.length, sumCy / members.length],
      world_bbox: [minX, minY, maxX, maxY],
      sub_zones: members.map((m) => ({
        tile_id: m.tile_id,
        local_id: m.local_id,
        world_bbox: [...m.world_bbox],
        world_center: [...m.world_center],
      })),
    };

    const zObj = {
      zone_id: logicalId,
      zone_type: zoneType,
      building_id: null,
      tile_ids: tileIds,
      manhole_count: manholeCount,
      noise_tokens: 0,
      permanent_noise_tokens: 0,
      virtual_noise_tokens: 0,
    };
    logicalZones.push(zObj);
    logicalZoneById.set(logicalId, zObj);
  }

  /**
   * Resolve a (tile_id, zone_id) reference from mission JSON to its assembled logical zone_id.
   */
  const resolveZoneRef = (tileId, localZoneId, contextLabel) => {
    const key = `${tileId}:${localZoneId}`;
    const logical = localToLogical.get(key);
    if (!logical) {
      throw new Error(
        `MissionAssembler (${mission.mission_id}): ${contextLabel} references unknown tile/zone "${key}".`
      );
    }
    return logical;
  };

  // ---- STEP 2: Assemble strictly cardinal undirected edges (ADJ-05) ----
  /** @type {Map<string, { edge: object, priority: number }>} */
  const edgeByPair = new Map();

  const registerEdge = (fromLogical, toLogical, direction, edgeType, isOpen, colorLock, priority) => {
    if (fromLogical === toLogical) return; // merged street self-edge dropped
    const pairKey =
      fromLogical < toLogical
        ? `${fromLogical}||${toLogical}`
        : `${toLogical}||${fromLogical}`;

    const existing = edgeByPair.get(pairKey);
    if (existing && existing.priority > priority) {
      return;
    }

    edgeByPair.set(pairKey, {
      priority,
      edge: {
        from: fromLogical,
        to: toLogical,
        direction,
        edge_type: edgeType,
        is_open: Boolean(isOpen),
        color_lock: colorLock ?? null,
      },
    });
  };

  // 2a. Intra-tile internal_connections
  for (const placed of placedByGrid.values()) {
    const { tile_id: tileId, tileDef } = placed;
    for (const conn of tileDef.internal_connections || []) {
      const subA = subZones.get(`${tileId}:${conn.from}`);
      const subB = subZones.get(`${tileId}:${conn.to}`);
      if (!subA || !subB) {
        throw new Error(
          `MissionAssembler: Tile "${tileId}" internal_connection references missing zone "${conn.from}" or "${conn.to}".`
        );
      }
      const logA = localToLogical.get(subA.sub_key);
      const logB = localToLogical.get(subB.sub_key);
      if (logA === logB) continue;

      const dir = computeCardinalDirection(subA.world_center, subB.world_center);
      const edgeType = conn.type === 'fixed_opening' ? EDGE_TYPES.OPENING : EDGE_TYPES.OPEN;
      const priority = conn.type === 'fixed_opening' ? 2 : 1;
      registerEdge(logA, logB, dir, edgeType, true, null, priority);
    }
  }

  // 2b. Cross-tile building openings (aligned tile_edge_openings across adjacent tile borders)
  const alignCrossTileOpenings = (tileA, tileB, dirFromA, dirFromB, seamAxis) => {
    const opsA = tileA.openings.filter((op) => op.edge === dirFromA);
    const opsB = tileB.openings.filter((op) => op.edge === dirFromB);
    for (const opA of opsA) {
      const subA = subZones.get(opA.sub_key);
      if (!subA || subA.zone_type !== ZONE_TYPES.BUILDING) continue;
      const coordA = seamAxis === 'y' ? opA.pos_norm[1] : opA.pos_norm[0];

      for (const opB of opsB) {
        const subB = subZones.get(opB.sub_key);
        if (!subB || subB.zone_type !== ZONE_TYPES.BUILDING) continue;
        const coordB = seamAxis === 'y' ? opB.pos_norm[1] : opB.pos_norm[0];
        if (Math.abs(coordA - coordB) <= 0.18) {
          const logA = localToLogical.get(subA.sub_key);
          const logB = localToLogical.get(subB.sub_key);
          registerEdge(logA, logB, dirFromA, EDGE_TYPES.OPENING, true, null, 5);
        }
      }
    }
  };

  for (const tileA of placedByGrid.values()) {
    const eastTile = placedByGrid.get(`${tileA.col + 1},${tileA.row}`);
    if (eastTile) {
      alignCrossTileOpenings(tileA, eastTile, 'E', 'W', 'y');
    }
    const southTile = placedByGrid.get(`${tileA.col},${tileA.row + 1}`);
    if (southTile) {
      alignCrossTileOpenings(tileA, southTile, 'S', 'N', 'x');
    }
  }

  // 2c. Mission doors (priority 10 — authoritative over auto edges)
  const assembledDoors = [];
  for (const door of mission.doors || []) {
    const fromSub = subZones.get(`${door.tile_id}:${door.from_zone}`);
    const toSub = subZones.get(`${door.tile_id}:${door.to_zone}`);
    if (!fromSub || !toSub) {
      throw new Error(
        `MissionAssembler (${mission.mission_id}): Door "${door.id}" references unknown zone "${door.tile_id}:${door.from_zone}" or "${door.tile_id}:${door.to_zone}".`
      );
    }
    const logFrom = localToLogical.get(fromSub.sub_key);
    const logTo = localToLogical.get(toSub.sub_key);
    const dir = computeCardinalDirection(fromSub.world_center, toSub.world_center);
    const isOpen = door.state === 'open';
    const colorLock = door.color && door.color !== 'standard' ? door.color : null;
    const worldPos = [
      (fromSub.world_center[0] + toSub.world_center[0]) / 2,
      (fromSub.world_center[1] + toSub.world_center[1]) / 2,
    ];

    registerEdge(logFrom, logTo, dir, EDGE_TYPES.DOOR, isOpen, colorLock, 10);
    assembledDoors.push({
      id: door.id,
      from: logFrom,
      to: logTo,
      direction: dir,
      is_open: isOpen,
      color_lock: colorLock,
      world_pos: worldPos,
    });
  }

  const edges = Array.from(edgeByPair.values()).map((entry) => entry.edge);

  // ---- STEP 3: Compute connected Buildings[] from BUILDING zones linked by OPENING edges ----
  /** @type {Map<string, string[]>} */
  const buildingAdj = new Map();
  for (const z of logicalZones) {
    if (z.zone_type === ZONE_TYPES.BUILDING) {
      buildingAdj.set(z.zone_id, []);
    }
  }
  for (const e of edges) {
    if (e.edge_type === EDGE_TYPES.OPENING) {
      if (buildingAdj.has(e.from) && buildingAdj.has(e.to)) {
        buildingAdj.get(e.from).push(e.to);
        buildingAdj.get(e.to).push(e.from);
      }
    }
  }

  const playerStartZoneId = resolveZoneRef(
    mission.player_start.tile_id,
    mission.player_start.zone_id,
    'player_start'
  );
  const preOpenedTags = new Set(mission.special_rules?.pre_opened_buildings || []);

  const visitedBuildingZones = new Set();
  const buildings = [];
  let bldgSeq = 0;

  for (const z of logicalZones) {
    if (z.zone_type !== ZONE_TYPES.BUILDING || visitedBuildingZones.has(z.zone_id)) continue;
    bldgSeq += 1;
    const buildingId = `bldg_${String(bldgSeq).padStart(2, '0')}`;
    const component = [];
    const queue = [z.zone_id];
    visitedBuildingZones.add(z.zone_id);

    while (queue.length > 0) {
      const curr = queue.shift();
      component.push(curr);
      for (const nxt of buildingAdj.get(curr) || []) {
        if (!visitedBuildingZones.has(nxt)) {
          visitedBuildingZones.add(nxt);
          queue.push(nxt);
        }
      }
    }
    component.sort();

    // Building is initially revealed if survivors start inside, an open door leads into it,
    // or mission special_rules.pre_opened_buildings names one of its tile building groups.
    const containsStart = component.includes(playerStartZoneId);
    const hasOpenDoor = edges.some(
      (e) =>
        e.edge_type === EDGE_TYPES.DOOR &&
        e.is_open === true &&
        (component.includes(e.from) || component.includes(e.to))
    );
    const hasPreOpenedTag = component.some((zId) => {
      const tags = buildingGroupTagsByZone.get(zId);
      if (!tags) return false;
      for (const t of tags) {
        if (preOpenedTags.has(t)) return true;
      }
      return false;
    });

    for (const zId of component) {
      logicalZoneById.get(zId).building_id = buildingId;
    }

    buildings.push({
      building_id: buildingId,
      zone_ids: component,
      is_revealed: Boolean(containsStart || hasOpenDoor || hasPreOpenedTag),
    });
  }

  // ---- STEP 4: Apply Permanent Noise Zones (e.g., M07 Grindhouse) ----
  for (const pnz of mission.permanent_noise_zones || []) {
    const zId = resolveZoneRef(pnz.tile_id, pnz.zone_id, 'permanent_noise_zones');
    logicalZoneById.get(zId).permanent_noise_tokens += pnz.noise_tokens;
  }

  // ---- STEP 5: Populate Spawn Zones (clockwise), Vehicles, Objectives & Initial Zombies ----
  const activeSpawnZonesClockwise = [];
  const allSpawnZones = [];
  for (const sz of mission.spawn_zones || []) {
    const zId = resolveZoneRef(sz.tile_id, sz.zone_id, `spawn_zone ${sz.id}`);
    allSpawnZones.push({
      id: sz.id,
      zone_id: zId,
      color: sz.color ?? 'red',
      active: sz.active !== false,
    });
    if (sz.active !== false) {
      activeSpawnZonesClockwise.push(zId);
    }
  }

  const cars = (mission.vehicles || []).map((v) => ({
    car_id: v.id,
    car_type: v.type,
    zone_id: resolveZoneRef(v.tile_id, v.zone_id, `vehicle ${v.id}`),
    capacity: 4,
    drivable: v.drivable !== false,
    searched_pimpmobile: false,
  }));

  const objectives = (mission.objectives || []).map((o) => ({
    id: o.id,
    zone_id: resolveZoneRef(o.tile_id, o.zone_id, `objective ${o.id}`),
    completed: false,
    type: o.color ?? 'STANDARD',
    xp_reward: Number.isInteger(o.xp_reward) ? o.xp_reward : 5,
    required_for_win: o.required_for_win !== false,
    unlocks_door_color: o.unlocks_door_color ?? null,
  }));

  const initialZombies = [];
  let zIdx = 0;
  for (const iz of mission.initial_zombies || []) {
    const zId = resolveZoneRef(iz.tile_id, iz.zone_id, 'initial_zombies');
    const count = iz.count ?? 1;
    for (let i = 0; i < count; i++) {
      zIdx += 1;
      initialZombies.push({
        id: `init_${iz.zombie_type}_${zIdx}`,
        type: iz.zombie_type,
        zone_id: zId,
      });
    }
  }

  const exitZoneId = mission.exit_zone
    ? resolveZoneRef(mission.exit_zone.tile_id, mission.exit_zone.zone_id, 'exit_zone')
    : null;

  const layoutTiles = Array.from(placedByGrid.values()).map((p) => ({
    tile_id: p.tile_id,
    col: p.col,
    row: p.row,
    rotation_deg: p.rotation_deg,
    image_file: p.tileDef.image_file ?? `${p.tile_id}.jpg`,
  }));

  return {
    mission_id: mission.mission_id,
    name: mission.name,
    difficulty: mission.difficulty ?? 'standard',
    player_start_zone_id: playerStartZoneId,
    exit_zone_id: exitZoneId,
    layout_tiles: layoutTiles,
    zone_geometry: zoneGeometry,
    zones: logicalZones,
    edges,
    doors: assembledDoors,
    buildings,
    cars,
    zombies: initialZombies,
    spawn_zones: allSpawnZones,
    spawn_zones_clockwise: activeSpawnZonesClockwise,
    objectives,
    local_to_logical: Object.fromEntries(localToLogical.entries()),
    special_rules: mission.special_rules ? structuredClone(mission.special_rules) : {},
    ultrared_enabled: Boolean(mission.ultrared_enabled ?? false),
    summary: {
      mission_id: mission.mission_id,
      name: mission.name,
      tile_count: mission.layout.length,
      zone_count: logicalZones.length,
      edge_count: edges.length,
      door_count: assembledDoors.length,
      building_count: buildings.length,
      spawn_zone_count: activeSpawnZonesClockwise.length,
      vehicle_count: cars.length,
      initial_zombie_count: initialZombies.length,
    },
  };
}

/**
 * Build a complete `GameState.initializeSetup(config)` payload for a given mission and survivor roster,
 * applying Mission 00 special setup (`zombie_deck_ids`, `equipment_deck_top_stack`, Pans + Phil's Pistol)
 * and `Starts with a [Equipment]` blue skills for all missions.
 *
 * @param {string | number} missionId e.g. '00' .. '10'
 * @param {string[]} survivorIds 2..6 survivor IDs from `survivors_s1.json`
 * @param {object} options
 * @param {object} options.gameData Validated gameData bundle (from `DataLoader.loadAll()` or `validateAllGameData()`)
 * @param {() => number} [options.rng=Math.random]
 */
export function buildMissionSetupConfig(
  missionId,
  survivorIds,
  { gameData, rng = Math.random } = {}
) {
  if (!gameData || !gameData.missionsById || !gameData.tiles || !gameData.equipment || !gameData.survivors || !gameData.spawn) {
    throw new Error(
      'MissionAssembler.buildMissionSetupConfig: Validated gameData is required (pass DataLoader.loadAll() in Node or validateAllGameData() in Browser).'
    );
  }
  const data = gameData;
  const paddedId = String(missionId).padStart(2, '0');
  const mission = data.missionsById.get(paddedId);
  if (!mission) {
    throw new Error(`MissionAssembler.buildMissionSetupConfig: Unknown mission_id "${String(missionId)}".`);
  }
  if (!Array.isArray(survivorIds) || survivorIds.length < 2 || survivorIds.length > 6) {
    throw new Error(
      `MissionAssembler.buildMissionSetupConfig: survivorIds must contain 2..6 survivor IDs (received ${survivorIds?.length ?? 0}).`
    );
  }

  const assembled = assembleMissionMap(mission, data.tiles);
  const special = assembled.special_rules || {};

  // ---- Build Decks ----
  let zombieDeck;
  if (Array.isArray(special.zombie_deck_ids) && special.zombie_deck_ids.length > 0) {
    // Mission 00 Tutorial uses exact 5-card subset [1,2,3,4,41]
    zombieDeck = [...special.zombie_deck_ids];
  } else {
    zombieDeck = shuffleArray(
      data.spawn.cards.map((c) => c.id),
      rng
    );
  }

  let equipmentDeck = shuffleArray(buildSearchEquipmentDeck(data.equipment), rng);

  // Mission 00 top-of-deck stack (e.g. ["pistol", "fire_axe", "crowbar"])
  if (Array.isArray(special.equipment_deck_top_stack) && special.equipment_deck_top_stack.length > 0) {
    for (const topCardId of special.equipment_deck_top_stack) {
      const idx = equipmentDeck.indexOf(topCardId);
      if (idx !== -1) {
        equipmentDeck.splice(idx, 1);
      }
    }
    equipmentDeck = [...special.equipment_deck_top_stack, ...equipmentDeck];
  }

  // ---- Build Survivors & Starting Gear ----
  const isTutorialPanMode =
    Array.isArray(special.exclude_from_starting_equipment) &&
    special.exclude_from_starting_equipment.length > 0 &&
    special.deal_pans_as_usual === true;

  // Standard starting weapon pool (p. 4 + ADJ-07 for 2 survivors)
  const coreWeapons = ['fire_axe', 'crowbar', 'pistol'];
  let standardStartingAssignments = [];
  if (!isTutorialPanMode) {
    if (survivorIds.length === 2) {
      const shuffledCore = shuffleArray(coreWeapons, rng);
      standardStartingAssignments = shuffledCore.slice(0, 2);
      equipmentDeck.push(shuffledCore[2]);
      equipmentDeck = shuffleArray(equipmentDeck, rng);
    } else {
      const pool = [...coreWeapons];
      while (pool.length < survivorIds.length) {
        pool.push('pan');
      }
      standardStartingAssignments = shuffleArray(pool, rng);
    }
  }

  const survivors = survivorIds.map((sId, idx) => {
    const def = data.survivors.survivorsById.get(sId);
    if (!def) {
      throw new Error(`MissionAssembler.buildMissionSetupConfig: Unknown survivor_id "${String(sId)}".`);
    }

    const blueSkills = Array.isArray(def.skills?.blue)
      ? def.skills.blue
      : [def.skills?.blue].filter(Boolean);

    const startingGear = [];
    if (Array.isArray(def.starting_equipment_override) && def.starting_equipment_override.length > 0) {
      startingGear.push(...def.starting_equipment_override);
    } else if (isTutorialPanMode) {
      // Mission 00: every survivor starts with a Pan
      startingGear.push('pan');
    } else {
      startingGear.push(standardStartingAssignments[idx]);
    }

    // HOOK-05: Apply "Starts with a [Equipment]" blue skill (e.g. Phil starts with an extra Pistol!)
    for (const bSkill of blueSkills) {
      const bonusEquip = extractStartingEquipmentFromSkill(bSkill);
      if (bonusEquip) {
        startingGear.push(bonusEquip);
      }
    }

    return {
      ...structuredClone(def),
      zone_id: assembled.player_start_zone_id,
      starting_equipment_override: startingGear,
    };
  });

  return {
    assembled,
    setupConfig: {
      survivors,
      zones: assembled.zones,
      edges: assembled.edges,
      buildings: assembled.buildings,
      cars: assembled.cars,
      zombies: assembled.zombies,
      zombie_deck: zombieDeck,
      equipment_deck: equipmentDeck,
      shuffle_decks: false, // Decks already ordered/shuffled accurately above
      deal_starting_equipment: true,
      mission: {
        mission_id: assembled.mission_id,
        ultrared_enabled: assembled.ultrared_enabled,
        spawn_zones_clockwise: assembled.spawn_zones_clockwise,
        objectives: assembled.objectives,
        unlocked_door_colors: [],
        special_rules_hooks: Object.keys(special),
      },
      rng,
    },
  };
}

export class MissionAssembler {
  /**
   * @param {object} gameData Validated gameData bundle (from `DataLoader.loadAll()` or `validateAllGameData()`)
   */
  constructor(gameData) {
    if (!gameData || !gameData.missionsById || !gameData.tiles) {
      throw new Error(
        'MissionAssembler: Validated gameData is required (pass DataLoader.loadAll() in Node or validateAllGameData() in Browser).'
      );
    }
    this.gameData = gameData;
  }

  assembleMap(missionId) {
    const paddedId = String(missionId).padStart(2, '0');
    const mission = this.gameData.missionsById.get(paddedId);
    if (!mission) {
      throw new Error(`MissionAssembler.assembleMap: Unknown mission_id "${String(missionId)}".`);
    }
    return assembleMissionMap(mission, this.gameData.tiles);
  }

  assembleAllMaps() {
    return this.gameData.missions.map((m) => assembleMissionMap(m, this.gameData.tiles));
  }

  buildSetupConfig(missionId, survivorIds, { rng = Math.random } = {}) {
    return buildMissionSetupConfig(missionId, survivorIds, {
      gameData: this.gameData,
      rng,
    });
  }
}
