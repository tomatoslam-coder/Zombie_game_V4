/**
 * Zombicide V4 — M2A Visual Map, Zone, Cross-Tile Stitching & LOS Inspector
 *
 * Diagnostic verification tool proving MissionAssembler & TopologyEngine alignment
 * against all 18 official Season 1 tile artworks across Mission 00 through Mission 10.
 *
 * Zero duplicated rotation math: reads tile layout, zone geometry, and door coordinates
 * directly from `engine.getSnapshot().mission_meta`.
 */

import { GameEngine } from '../core/GameEngine.js';
import { EDGE_TYPES, ZONE_TYPES } from '../core/GameState.js';
import {
  getAdjacentMovableZones,
  getOutgoingEdges,
  setDoorOpen,
} from '../core/TopologyEngine.js';
import { BrowserDataLoader } from './BrowserDataLoader.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const TILE_PX = 500;
const STANDARD_SURVIVORS = ['wanda', 'amy', 'josh', 'phil'];

const missionSelectEl = document.getElementById('mission-select');
const toggleTileArtEl = document.getElementById('toggle-tile-art');
const toggleZoneBoxesEl = document.getElementById('toggle-zone-boxes');
const toggleMergeBadgesEl = document.getElementById('toggle-merge-badges');
const toggleEdgesEl = document.getElementById('toggle-edges');
const toggleMarkersEl = document.getElementById('toggle-markers');
const btnZoomIn = document.getElementById('btn-zoom-in');
const btnZoomOut = document.getElementById('btn-zoom-out');
const btnResetView = document.getElementById('btn-reset-view');
const zoomReadoutEl = document.getElementById('zoom-readout');

const mapStageEl = document.getElementById('map-stage');
const boardWorldEl = document.getElementById('board-world');
const tilesLayerEl = document.getElementById('tiles-layer');
const overlaySvgEl = document.getElementById('overlay-svg');

const errorEl = document.getElementById('inspector-error');
const missionSummaryEl = document.getElementById('mission-summary');
const selectedZoneInfoEl = document.getElementById('selected-zone-info');
const outgoingEdgesEl = document.getElementById('outgoing-edges-container');
const movableZonesEl = document.getElementById('movable-zones-container');
const losZonesEl = document.getElementById('los-zones-container');

/** Viewport-only inspector UI controls (never stores core game state) */
const viewState = {
  scale: 1,
  panX: 0,
  panY: 0,
  boardWidthPx: TILE_PX,
  boardHeightPx: TILE_PX,
  selectedZoneId: null,
  isDragging: false,
  dragStartX: 0,
  dragStartY: 0,
  dragOriginPanX: 0,
  dragOriginPanY: 0,
};

let loadedGameData = null;
let engine = null;

function showError(message) {
  errorEl.textContent = String(message);
  errorEl.classList.add('visible');
}

function clearError() {
  errorEl.textContent = '';
  errorEl.classList.remove('visible');
}

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function applyTransform() {
  boardWorldEl.style.transform = `translate(${viewState.panX}px, ${viewState.panY}px) scale(${viewState.scale})`;
  zoomReadoutEl.textContent = `${Math.round(viewState.scale * 100)}%`;
}

function fitBoardToStage() {
  const rect = mapStageEl.getBoundingClientRect();
  const pad = 28;
  const availW = Math.max(100, rect.width - pad * 2);
  const availH = Math.max(100, rect.height - pad * 2);
  const scale = Math.min(availW / viewState.boardWidthPx, availH / viewState.boardHeightPx, 1.5);
  viewState.scale = Math.max(0.15, scale);
  viewState.panX = (rect.width - viewState.boardWidthPx * viewState.scale) / 2;
  viewState.panY = (rect.height - viewState.boardHeightPx * viewState.scale) / 2;
  applyTransform();
}

function zoomBy(factor, pivotClientX = null, pivotClientY = null) {
  const rect = mapStageEl.getBoundingClientRect();
  const px = pivotClientX !== null ? pivotClientX - rect.left : rect.width / 2;
  const py = pivotClientY !== null ? pivotClientY - rect.top : rect.height / 2;
  const prevScale = viewState.scale;
  const nextScale = Math.min(3.0, Math.max(0.15, prevScale * factor));
  const worldX = (px - viewState.panX) / prevScale;
  const worldY = (py - viewState.panY) / prevScale;
  viewState.scale = nextScale;
  viewState.panX = px - worldX * nextScale;
  viewState.panY = py - worldY * nextScale;
  applyTransform();
}

/**
 * Look up live edge between two logical zones in `snap.edges`.
 */
function findSnapshotEdge(snap, zoneA, zoneB) {
  return (
    snap.edges.find(
      (e) => (e.from === zoneA && e.to === zoneB) || (e.from === zoneB && e.to === zoneA)
    ) || null
  );
}

/**
 * Count cross-tile interior building openings (OPENING edge connecting rooms on different tiles).
 */
function countCrossTileOpenings(snap) {
  const zoneById = new Map(snap.zones.map((z) => [z.zone_id, z]));
  let count = 0;
  for (const e of snap.edges) {
    if (e.edge_type !== EDGE_TYPES.OPENING) continue;
    const zA = zoneById.get(e.from);
    const zB = zoneById.get(e.to);
    if (!zA || !zB) continue;
    const tilesA = new Set(zA.tile_ids);
    const sharesTile = zB.tile_ids.some((t) => tilesA.has(t));
    if (!sharesTile) count += 1;
  }
  return count;
}

/**
 * Render static tile artwork images purely from `snap.mission_meta.layout_tiles`.
 */
function renderTilesLayer(snap) {
  tilesLayerEl.innerHTML = '';
  const layoutTiles = snap.mission_meta?.layout_tiles || [];
  let maxCol = 0;
  let maxRow = 0;
  for (const t of layoutTiles) {
    if (t.col > maxCol) maxCol = t.col;
    if (t.row > maxRow) maxRow = t.row;
  }

  viewState.boardWidthPx = (maxCol + 1) * TILE_PX;
  viewState.boardHeightPx = (maxRow + 1) * TILE_PX;
  boardWorldEl.style.width = `${viewState.boardWidthPx}px`;
  boardWorldEl.style.height = `${viewState.boardHeightPx}px`;
  tilesLayerEl.style.width = `${viewState.boardWidthPx}px`;
  tilesLayerEl.style.height = `${viewState.boardHeightPx}px`;
  overlaySvgEl.setAttribute('width', String(viewState.boardWidthPx));
  overlaySvgEl.setAttribute('height', String(viewState.boardHeightPx));
  overlaySvgEl.setAttribute('viewBox', `0 0 ${viewState.boardWidthPx} ${viewState.boardHeightPx}`);

  for (const tile of layoutTiles) {
    const img = document.createElement('img');
    img.className = 'tile-img';
    img.src = `./assets/tiles/${tile.image_file}`;
    img.alt = `Tile ${tile.tile_id} (${tile.rotation_deg} deg)`;
    img.dataset.tileId = tile.tile_id;
    img.style.left = `${tile.col * TILE_PX}px`;
    img.style.top = `${tile.row * TILE_PX}px`;
    img.style.width = `${TILE_PX}px`;
    img.style.height = `${TILE_PX}px`;
    img.style.transform = `rotate(${tile.rotation_deg}deg)`;
    tilesLayerEl.appendChild(img);
  }
}

/**
 * Render all SVG diagnostic overlays & right-side telemetry purely from live SSOT snapshot + TopologyEngine queries.
 */
function renderOverlaysAndTelemetry() {
  if (!engine) return;
  const snap = engine.getSnapshot();
  const meta = snap.mission_meta;
  const zoneGeometry = meta?.zone_geometry || {};
  const zoneById = new Map(snap.zones.map((z) => [z.zone_id, z]));

  tilesLayerEl.style.display = toggleTileArtEl.checked ? 'block' : 'none';
  overlaySvgEl.innerHTML = '';

  // Compute selected zone highlights via TopologyEngine / GameEngine
  const selectedId = viewState.selectedZoneId;
  const movableSet = new Set();
  const movableDirByZone = new Map();
  const losByZone = new Map();

  if (selectedId && zoneById.has(selectedId)) {
    const movableIds = getAdjacentMovableZones(engine._state, selectedId);
    const outgoing = getOutgoingEdges(engine._state, selectedId);
    for (const mId of movableIds) {
      movableSet.add(mId);
      const edge = outgoing.find((e) => e.to === mId);
      if (edge) movableDirByZone.set(mId, edge.direction);
    }
    const visibleList = engine.getVisibleZones(selectedId);
    for (const v of visibleList) {
      if (v.zone_id !== selectedId) {
        losByZone.set(v.zone_id, v);
      }
    }
  }

  // ---- LAYER 1: ZONE BOXES & HIGHLIGHTS ----
  if (toggleZoneBoxesEl.checked) {
    const zonesGroup = createSvgEl('g', { id: 'layer-zones' });

    for (const zone of snap.zones) {
      const geom = zoneGeometry[zone.zone_id];
      if (!geom) continue;

      const isSelected = zone.zone_id === selectedId;
      const isMovable = movableSet.has(zone.zone_id);
      const losInfo = losByZone.get(zone.zone_id) || null;
      const isStreet = zone.zone_type === ZONE_TYPES.STREET;

      let fill = isStreet ? 'rgba(59, 130, 246, 0.22)' : 'rgba(249, 115, 22, 0.24)';
      let stroke = isStreet ? '#3b82f6' : '#f97316';
      let strokeWidth = 2.5;
      let strokeDash = '';

      if (losInfo) {
        fill = 'rgba(132, 204, 22, 0.34)';
        stroke = '#84cc16';
        strokeWidth = 4.5;
      }
      if (isMovable && !losInfo) {
        fill = 'rgba(6, 182, 212, 0.28)';
        stroke = '#06b6d4';
        strokeWidth = 4.5;
      }
      if (isSelected) {
        fill = 'rgba(250, 204, 21, 0.44)';
        stroke = '#facc15';
        strokeWidth = 6;
      }

      const zoneG = createSvgEl('g', {
        class: 'zone-hit',
        'data-zone-id': zone.zone_id,
      });

      for (const sub of geom.sub_zones) {
        const [x1, y1, x2, y2] = sub.world_bbox;
        const rect = createSvgEl('rect', {
          x: x1 * TILE_PX + 2,
          y: y1 * TILE_PX + 2,
          width: Math.max(4, (x2 - x1) * TILE_PX - 4),
          height: Math.max(4, (y2 - y1) * TILE_PX - 4),
          rx: 5,
          fill,
          stroke,
          'stroke-width': strokeWidth,
        });
        if (strokeDash) rect.setAttribute('stroke-dasharray', strokeDash);
        zoneG.appendChild(rect);

        // If BOTH LOS-visible and 1-step movable, add a crisp Cyan dashed inner frame so both show clearly
        if (isMovable && losInfo) {
          zoneG.appendChild(
            createSvgEl('rect', {
              x: x1 * TILE_PX + 7,
              y: y1 * TILE_PX + 7,
              width: Math.max(4, (x2 - x1) * TILE_PX - 14),
              height: Math.max(4, (y2 - y1) * TILE_PX - 14),
              rx: 3,
              fill: 'none',
              stroke: '#06b6d4',
              'stroke-width': 3.5,
              'stroke-dasharray': '10 6',
            })
          );
        }
      }

      // Label buildings with building_id & local room_id
      const cx = geom.world_center[0] * TILE_PX;
      const cy = geom.world_center[1] * TILE_PX;

      if (!isStreet) {
        const localRoom = geom.sub_zones[0]?.local_id || zone.zone_id;
        const label = `${zone.building_id || ''} · ${localRoom}`;
        const labelW = Math.max(88, label.length * 7.2 + 12);
        zoneG.appendChild(
          createSvgEl('rect', {
            x: cx - labelW / 2,
            y: cy - 11,
            width: labelW,
            height: 22,
            rx: 4,
            fill: 'rgba(18, 18, 22, 0.82)',
            stroke: isSelected ? '#facc15' : '#f97316',
            'stroke-width': 1.2,
          })
        );
        const textEl = createSvgEl('text', {
          x: cx,
          y: cy + 4,
          'text-anchor': 'middle',
          fill: '#ffedd5',
          'font-size': 12,
          'font-weight': 700,
          'font-family': 'ui-monospace, monospace',
        });
        textEl.textContent = label;
        zoneG.appendChild(textEl);
      }

      // Highlight badges for Selected / Movable (N/S/E/W) / LOS (d=N)
      if (isSelected) {
        zoneG.appendChild(
          createSvgEl('rect', {
            x: cx - 34,
            y: cy - 34,
            width: 68,
            height: 20,
            rx: 4,
            fill: '#facc15',
          })
        );
        const selText = createSvgEl('text', {
          x: cx,
          y: cy - 20,
          'text-anchor': 'middle',
          fill: '#121212',
          'font-size': 11,
          'font-weight': 800,
          'font-family': 'ui-monospace, monospace',
        });
        selText.textContent = 'ORIGIN';
        zoneG.appendChild(selText);
      } else if (isMovable || losInfo) {
        const parts = [];
        if (isMovable) parts.push(movableDirByZone.get(zone.zone_id) || 'MOVE');
        if (losInfo) parts.push(`d=${losInfo.distance}`);
        const badgeText = parts.join(' · ');
        const bw = Math.max(46, badgeText.length * 7.8 + 12);
        zoneG.appendChild(
          createSvgEl('rect', {
            x: cx - bw / 2,
            y: cy - (isStreet ? 11 : 35),
            width: bw,
            height: 22,
            rx: 4,
            fill: isMovable && !losInfo ? '#0891b2' : '#4d7c0f',
            stroke: isMovable ? '#67e8f9' : '#bef264',
            'stroke-width': 1.8,
          })
        );
        const txt = createSvgEl('text', {
          x: cx,
          y: cy - (isStreet ? -4 : 20),
          'text-anchor': 'middle',
          fill: '#ffffff',
          'font-size': 12,
          'font-weight': 800,
          'font-family': 'ui-monospace, monospace',
        });
        txt.textContent = badgeText;
        zoneG.appendChild(txt);
      }

      zoneG.addEventListener('click', (ev) => {
        ev.stopPropagation();
        viewState.selectedZoneId = zone.zone_id;
        renderOverlaysAndTelemetry();
      });

      zonesGroup.appendChild(zoneG);
    }

    overlaySvgEl.appendChild(zonesGroup);
  }

  // ---- LAYER 2: CROSS-TILE MERGE BADGES ----
  if (toggleMergeBadgesEl.checked) {
    const mergeGroup = createSvgEl('g', { id: 'layer-merges', 'pointer-events': 'none' });

    for (const zone of snap.zones) {
      if (zone.tile_ids.length <= 1) continue;
      const geom = zoneGeometry[zone.zone_id];
      if (!geom || geom.sub_zones.length < 2) continue;

      // Dashed cyan-blue connector linking merged sub-zone centers
      for (let i = 0; i < geom.sub_zones.length - 1; i++) {
        const a = geom.sub_zones[i].world_center;
        const b = geom.sub_zones[i + 1].world_center;
        mergeGroup.appendChild(
          createSvgEl('line', {
            x1: a[0] * TILE_PX,
            y1: a[1] * TILE_PX,
            x2: b[0] * TILE_PX,
            y2: b[1] * TILE_PX,
            stroke: '#38bdf8',
            'stroke-width': 4,
            'stroke-dasharray': '8 5',
          })
        );
      }

      const mx = geom.world_center[0] * TILE_PX;
      const my = geom.world_center[1] * TILE_PX;
      mergeGroup.appendChild(
        createSvgEl('rect', {
          x: mx - 34,
          y: my + 14,
          width: 68,
          height: 18,
          rx: 9,
          fill: '#0284c7',
          stroke: '#bae6fd',
          'stroke-width': 1.4,
        })
      );
      const mText = createSvgEl('text', {
        x: mx,
        y: my + 27,
        'text-anchor': 'middle',
        fill: '#ffffff',
        'font-size': 10,
        'font-weight': 800,
        'font-family': 'ui-monospace, monospace',
      });
      mText.textContent = 'MERGED';
      mergeGroup.appendChild(mText);
    }

    overlaySvgEl.appendChild(mergeGroup);
  }

  // ---- LAYER 3: EDGES (OPEN / OPENING / INTERACTIVE DOORS) ----
  if (toggleEdgesEl.checked) {
    const edgesGroup = createSvgEl('g', { id: 'layer-edges' });

    for (const edge of snap.edges) {
      if (edge.edge_type === EDGE_TYPES.DOOR) continue;
      const gFrom = zoneGeometry[edge.from];
      const gTo = zoneGeometry[edge.to];
      if (!gFrom || !gTo) continue;

      const x1 = gFrom.world_center[0] * TILE_PX;
      const y1 = gFrom.world_center[1] * TILE_PX;
      const x2 = gTo.world_center[0] * TILE_PX;
      const y2 = gTo.world_center[1] * TILE_PX;

      if (edge.edge_type === EDGE_TYPES.OPENING) {
        const zA = zoneById.get(edge.from);
        const zB = zoneById.get(edge.to);
        const tilesA = new Set(zA?.tile_ids || []);
        const isCrossTile = zB && !zB.tile_ids.some((t) => tilesA.has(t));

        edgesGroup.appendChild(
          createSvgEl('line', {
            x1,
            y1,
            x2,
            y2,
            stroke: '#22c55e',
            'stroke-width': isCrossTile ? 7 : 4.5,
            'stroke-linecap': 'round',
            opacity: 0.92,
            'pointer-events': 'none',
          })
        );

        if (isCrossTile) {
          const midX = (x1 + x2) / 2;
          const midY = (y1 + y2) / 2;
          edgesGroup.appendChild(
            createSvgEl('rect', {
              x: midX - 24,
              y: midY - 9,
              width: 48,
              height: 18,
              rx: 4,
              fill: '#14532d',
              stroke: '#4ade80',
              'stroke-width': 1.5,
              'pointer-events': 'none',
            })
          );
          const xTxt = createSvgEl('text', {
            x: midX,
            y: midY + 4,
            'text-anchor': 'middle',
            fill: '#bbf7d0',
            'font-size': 9,
            'font-weight': 800,
            'font-family': 'ui-monospace, monospace',
            'pointer-events': 'none',
          });
          xTxt.textContent = 'X-OPEN';
          edgesGroup.appendChild(xTxt);
        }
      } else if (edge.edge_type === EDGE_TYPES.OPEN) {
        edgesGroup.appendChild(
          createSvgEl('line', {
            x1,
            y1,
            x2,
            y2,
            stroke: 'rgba(147, 197, 253, 0.45)',
            'stroke-width': 2,
            'stroke-dasharray': '5 5',
            'pointer-events': 'none',
          })
        );
      }
    }

    // Interactive Doors at `door.world_pos`
    for (const door of meta?.doors || []) {
      const liveEdge = findSnapshotEdge(snap, door.from, door.to);
      const isOpen = liveEdge ? liveEdge.is_open : door.is_open;
      const colorLock = liveEdge ? liveEdge.color_lock : door.color_lock;
      const dx = door.world_pos[0] * TILE_PX;
      const dy = door.world_pos[1] * TILE_PX;

      const doorG = createSvgEl('g', {
        class: 'door-hit',
        'data-door-id': door.id,
        'data-door-open': String(isOpen),
      });

      // Outer halo for color-locked doors (e.g. M08 Blue / Green)
      if (colorLock) {
        const lockStroke =
          colorLock === 'blue' ? '#3b82f6' : colorLock === 'green' ? '#10b981' : '#f59e0b';
        doorG.appendChild(
          createSvgEl('circle', {
            cx: dx,
            cy: dy,
            r: 23,
            fill: 'rgba(18, 18, 22, 0.78)',
            stroke: lockStroke,
            'stroke-width': 4.5,
          })
        );
      }

      doorG.appendChild(
        createSvgEl('rect', {
          x: dx - 15,
          y: dy - 15,
          width: 30,
          height: 30,
          rx: 5,
          fill: isOpen ? '#22c55e' : '#dc2626',
          stroke: '#ffffff',
          'stroke-width': 2.2,
        })
      );

      const dText = createSvgEl('text', {
        x: dx,
        y: dy + 4,
        'text-anchor': 'middle',
        fill: '#ffffff',
        'font-size': 11,
        'font-weight': 900,
        'font-family': 'ui-monospace, monospace',
      });
      dText.textContent = isOpen ? 'O' : 'D';
      doorG.appendChild(dText);

      if (colorLock) {
        const tag = colorLock.toUpperCase();
        const tagFill = colorLock === 'blue' ? '#1d4ed8' : colorLock === 'green' ? '#047857' : '#b45309';
        doorG.appendChild(
          createSvgEl('rect', {
            x: dx - 22,
            y: dy + 17,
            width: 44,
            height: 15,
            rx: 3,
            fill: tagFill,
            stroke: '#ffffff',
            'stroke-width': 1,
          })
        );
        const lockTxt = createSvgEl('text', {
          x: dx,
          y: dy + 28,
          'text-anchor': 'middle',
          fill: '#ffffff',
          'font-size': 9,
          'font-weight': 800,
          'font-family': 'ui-monospace, monospace',
        });
        lockTxt.textContent = tag;
        doorG.appendChild(lockTxt);
      }

      doorG.addEventListener('click', (ev) => {
        ev.stopPropagation();
        try {
          clearError();
          setDoorOpen(engine._state, door.from, door.to, !isOpen, engine._eventBus);
          renderOverlaysAndTelemetry();
        } catch (err) {
          showError(err instanceof Error ? err.message : String(err));
        }
      });

      edgesGroup.appendChild(doorG);
    }

    overlaySvgEl.appendChild(edgesGroup);
  }

  // ---- LAYER 4: MANHOLES, ACTIVE SPAWN ZONES & START BADGE ----
  if (toggleMarkersEl.checked) {
    const markersGroup = createSvgEl('g', { id: 'layer-markers', 'pointer-events': 'none' });

    // Manholes (purple circle where manhole_count > 0)
    for (const zone of snap.zones) {
      if (zone.manhole_count <= 0) continue;
      const geom = zoneGeometry[zone.zone_id];
      if (!geom) continue;
      const x = geom.world_center[0] * TILE_PX - 26;
      const y = geom.world_center[1] * TILE_PX - 24;

      markersGroup.appendChild(
        createSvgEl('circle', {
          cx: x,
          cy: y,
          r: 14,
          fill: '#9333ea',
          stroke: '#e9d5ff',
          'stroke-width': 2.2,
        })
      );
      const mhTxt = createSvgEl('text', {
        x,
        y: y + 4,
        'text-anchor': 'middle',
        fill: '#ffffff',
        'font-size': 10,
        'font-weight': 800,
        'font-family': 'ui-monospace, monospace',
      });
      mhTxt.textContent = zone.manhole_count > 1 ? `M${zone.manhole_count}` : 'MH';
      markersGroup.appendChild(mhTxt);
    }

    // Active Spawn Zones numbered 1, 2, 3... clockwise
    const spawns = snap.mission.spawn_zones_clockwise || [];
    spawns.forEach((zoneId, idx) => {
      const geom = zoneGeometry[zoneId];
      if (!geom) return;
      const x = geom.world_center[0] * TILE_PX + 28;
      const y = geom.world_center[1] * TILE_PX - 24;

      markersGroup.appendChild(
        createSvgEl('circle', {
          cx: x,
          cy: y,
          r: 15,
          fill: '#dc2626',
          stroke: '#fecaca',
          'stroke-width': 2.2,
        })
      );
      const spTxt = createSvgEl('text', {
        x,
        y: y + 4,
        'text-anchor': 'middle',
        fill: '#ffffff',
        'font-size': 12,
        'font-weight': 900,
        'font-family': 'ui-monospace, monospace',
      });
      spTxt.textContent = String(idx + 1);
      markersGroup.appendChild(spTxt);
    });

    // Player Start marker
    if (meta?.player_start_zone_id && zoneGeometry[meta.player_start_zone_id]) {
      const sg = zoneGeometry[meta.player_start_zone_id];
      const sx = sg.world_center[0] * TILE_PX;
      const sy = sg.world_center[1] * TILE_PX + 26;
      markersGroup.appendChild(
        createSvgEl('rect', {
          x: sx - 26,
          y: sy - 9,
          width: 52,
          height: 18,
          rx: 4,
          fill: '#f97316',
          stroke: '#ffffff',
          'stroke-width': 1.5,
        })
      );
      const stTxt = createSvgEl('text', {
        x: sx,
        y: sy + 4,
        'text-anchor': 'middle',
        fill: '#121212',
        'font-size': 10,
        'font-weight': 900,
        'font-family': 'ui-monospace, monospace',
      });
      stTxt.textContent = 'START';
      markersGroup.appendChild(stTxt);
    }

    overlaySvgEl.appendChild(markersGroup);
  }

  // ---- RIGHT SIDEBAR TELEMETRY ----
  renderTelemetrySidebar(snap, selectedId, movableDirByZone, losByZone);
}

function renderTelemetrySidebar(snap, selectedId, movableDirByZone, losByZone) {
  const meta = snap.mission_meta;
  const mergedCount = snap.zones.filter((z) => z.tile_ids.length > 1).length;
  const crossTileOpenings = countCrossTileOpenings(snap);

  missionSummaryEl.innerHTML = '';
  const summaryRows = [
    ['Mission', `${snap.mission.mission_id} — ${meta?.name ?? ''}`],
    ['Tiles', String(meta?.layout_tiles?.length ?? 0)],
    ['Logical Zones', String(snap.zones.length)],
    ['Merged Streets', String(mergedCount)],
    ['Buildings', String(snap.buildings.length)],
    ['Doors', String(meta?.doors?.length ?? 0)],
    ['Cross-Tile Open', String(crossTileOpenings)],
    ['Active Spawns', String(snap.mission.spawn_zones_clockwise.length)],
    ['Player Start', meta?.player_start_zone_id ?? 'NONE'],
  ];
  for (const [k, v] of summaryRows) {
    const l = document.createElement('div');
    l.className = 'kv-label';
    l.textContent = k;
    const val = document.createElement('div');
    val.className = 'kv-value';
    val.textContent = v;
    missionSummaryEl.appendChild(l);
    missionSummaryEl.appendChild(val);
  }

  if (!selectedId) {
    selectedZoneInfoEl.innerHTML =
      '<p class="hint">Click any zone on the map to inspect outgoing edges, 1-step movable neighbors, and cardinal LOS visibility. Click any door badge to toggle open/closed.</p>';
    outgoingEdgesEl.innerHTML = '<p class="hint">No zone selected.</p>';
    movableZonesEl.innerHTML = '<p class="hint">No zone selected.</p>';
    losZonesEl.innerHTML = '<p class="hint">No zone selected.</p>';
    return;
  }

  const zone = snap.zones.find((z) => z.zone_id === selectedId);
  if (!zone) return;

  selectedZoneInfoEl.innerHTML = '';
  const grid = document.createElement('div');
  grid.className = 'kv-grid';
  const zRows = [
    ['zone_id', zone.zone_id],
    ['zone_type', zone.zone_type],
    ['tile_ids', zone.tile_ids.join(', ')],
    ['building_id', zone.building_id ?? 'null'],
    ['manhole_count', String(zone.manhole_count)],
    ['total_noise', String(snap.zone_noise_map[zone.zone_id] ?? 0)],
  ];
  for (const [k, v] of zRows) {
    const l = document.createElement('div');
    l.className = 'kv-label';
    l.textContent = k;
    const val = document.createElement('div');
    val.className = 'kv-value';
    val.textContent = v;
    grid.appendChild(l);
    grid.appendChild(val);
  }
  selectedZoneInfoEl.appendChild(grid);

  // Outgoing edges table
  const outgoing = getOutgoingEdges(engine._state, selectedId);
  outgoingEdgesEl.innerHTML = '';
  if (outgoing.length === 0) {
    outgoingEdgesEl.innerHTML = '<p class="hint">No outgoing edges.</p>';
  } else {
    const table = document.createElement('table');
    table.className = 'edge-table';
    table.innerHTML =
      '<thead><tr><th>to</th><th>dir</th><th>type</th><th>open</th><th>lock</th></tr></thead>';
    const tbody = document.createElement('tbody');
    for (const e of outgoing) {
      const tr = document.createElement('tr');
      const cells = [
        e.to,
        e.direction,
        e.edge_type,
        String(e.is_open),
        e.color_lock ?? '-',
      ];
      for (const c of cells) {
        const td = document.createElement('td');
        td.textContent = c;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    outgoingEdgesEl.appendChild(table);
  }

  // 1-Step Movable list
  movableZonesEl.innerHTML = '';
  if (movableDirByZone.size === 0) {
    movableZonesEl.innerHTML = '<p class="hint">None (all exits blocked).</p>';
  } else {
    for (const [zId, dir] of movableDirByZone.entries()) {
      const pill = document.createElement('span');
      pill.className = 'pill movable';
      pill.textContent = `${dir}: ${zId}`;
      pill.addEventListener('click', () => {
        viewState.selectedZoneId = zId;
        renderOverlaysAndTelemetry();
      });
      movableZonesEl.appendChild(pill);
    }
  }

  // LOS Visible list
  losZonesEl.innerHTML = '';
  if (losByZone.size === 0) {
    losZonesEl.innerHTML = '<p class="hint">Only self zone visible.</p>';
  } else {
    const sortedLos = Array.from(losByZone.values()).sort(
      (a, b) => a.distance - b.distance || a.zone_id.localeCompare(b.zone_id)
    );
    for (const v of sortedLos) {
      const pill = document.createElement('span');
      pill.className = 'pill los';
      pill.textContent = `d=${v.distance} (${v.direction}): ${v.zone_id}`;
      pill.addEventListener('click', () => {
        viewState.selectedZoneId = v.zone_id;
        renderOverlaysAndTelemetry();
      });
      losZonesEl.appendChild(pill);
    }
  }
}

/**
 * Load a mission ('00'..'10') into a fresh GameEngine instance and render it.
 * @param {string} missionId
 */
function loadMission(missionId) {
  clearError();
  if (engine) {
    engine.destroy();
  }
  engine = new GameEngine({ gameData: loadedGameData });
  engine.startMission(missionId, STANDARD_SURVIVORS);
  viewState.selectedZoneId = null;

  const snap = engine.getSnapshot();
  renderTilesLayer(snap);
  renderOverlaysAndTelemetry();
  fitBoardToStage();
  missionSelectEl.value = String(missionId).padStart(2, '0');
}

function getAuditSummary() {
  if (!engine) return null;
  const snap = engine.getSnapshot();
  const imgs = Array.from(tilesLayerEl.querySelectorAll('img'));
  const tilesLoaded = imgs.filter((img) => img.complete && img.naturalWidth > 0).length;
  return {
    mission_id: snap.mission.mission_id,
    name: snap.mission_meta?.name ?? '',
    tiles_expected: snap.mission_meta?.layout_tiles?.length ?? 0,
    tiles_loaded: tilesLoaded,
    total_zones: snap.zones.length,
    merged_cross_tile_streets: snap.zones.filter((z) => z.tile_ids.length > 1).length,
    buildings: snap.buildings.length,
    doors: snap.mission_meta?.doors?.length ?? 0,
    cross_tile_openings: countCrossTileOpenings(snap),
    selected_zone_id: viewState.selectedZoneId,
  };
}

function bindPanAndZoom() {
  mapStageEl.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomBy(factor, ev.clientX, ev.clientY);
  }, { passive: false });

  mapStageEl.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    viewState.isDragging = true;
    viewState.dragStartX = ev.clientX;
    viewState.dragStartY = ev.clientY;
    viewState.dragOriginPanX = viewState.panX;
    viewState.dragOriginPanY = viewState.panY;
    mapStageEl.classList.add('dragging');
  });

  window.addEventListener('mousemove', (ev) => {
    if (!viewState.isDragging) return;
    viewState.panX = viewState.dragOriginPanX + (ev.clientX - viewState.dragStartX);
    viewState.panY = viewState.dragOriginPanY + (ev.clientY - viewState.dragStartY);
    applyTransform();
  });

  window.addEventListener('mouseup', () => {
    viewState.isDragging = false;
    mapStageEl.classList.remove('dragging');
  });

  btnZoomIn.addEventListener('click', () => zoomBy(1.2));
  btnZoomOut.addEventListener('click', () => zoomBy(1 / 1.2));
  btnResetView.addEventListener('click', () => fitBoardToStage());

  window.addEventListener('resize', () => fitBoardToStage());
}

async function boot() {
  try {
    clearError();
    loadedGameData = await BrowserDataLoader.loadAllFromBrowser('./data');

    // Populate Mission 00..10 dropdown from validated dataset
    missionSelectEl.innerHTML = '';
    for (const m of loadedGameData.missions) {
      const opt = document.createElement('option');
      opt.value = m.mission_id;
      opt.textContent = `Mission ${m.mission_id}: ${m.name}`;
      missionSelectEl.appendChild(opt);
    }

    missionSelectEl.addEventListener('change', () => {
      loadMission(missionSelectEl.value);
    });

    for (const cb of [
      toggleTileArtEl,
      toggleZoneBoxesEl,
      toggleMergeBadgesEl,
      toggleEdgesEl,
      toggleMarkersEl,
    ]) {
      cb.addEventListener('change', () => renderOverlaysAndTelemetry());
    }

    bindPanAndZoom();
    loadMission('00');

    // Expose diagnostic inspection helper for automated Playwright 11-mission audit
    window.__MAP_INSPECTOR__ = Object.freeze({
      selectMission: (missionId) => loadMission(missionId),
      selectZone: (zoneId) => {
        viewState.selectedZoneId = zoneId;
        renderOverlaysAndTelemetry();
      },
      toggleDoor: (doorId) => {
        const snap = engine.getSnapshot();
        const door = (snap.mission_meta?.doors || []).find((d) => d.id === doorId);
        if (!door) throw new Error(`Unknown door_id "${doorId}".`);
        const liveEdge = findSnapshotEdge(snap, door.from, door.to);
        const currOpen = liveEdge ? liveEdge.is_open : door.is_open;
        setDoorOpen(engine._state, door.from, door.to, !currOpen, engine._eventBus);
        renderOverlaysAndTelemetry();
      },
      getAuditSummary,
      resetView: () => fitBoardToStage(),
    });
  } catch (err) {
    showError(err instanceof Error ? err.stack || err.message : String(err));
  }
}

boot();
