/**
 * Zombicide V4 — 2.5D Oblique Tactical Map Renderer (M2B-2, Strictly Dumb UI)
 *
 * Pure presentation renderer consuming ONLY `engine.getSnapshot()` data:
 * - Renders official Season 1 tiles directly from `snap.mission_meta.layout_tiles`
 *   (zero duplicated rotation math).
 * - Keyed persistent DOM nodes (doors, tokens, vehicles, survivors, grouped zombies)
 *   for smooth CSS sliding transitions without wiping DOM mid-animation.
 * - Exact viewport-centered pivot zoom (mouse wheel + 2-finger pinch).
 * - Dynamic density scaling & inner-survivor / outer-zombie clustering in crowded zones.
 * - Vehicles display occupant survivor names (NO P1-P3), upright even on 90deg horizontal roads.
 * - Exports pure helper `groupZombiesForRendering(zombiesInZone)` with zero DOM coupling.
 */

import { AssetRegistry, applyImageAsset } from './AssetRegistry.js';

export const TILE_PX = 500;
const DEFAULT_TILT_DEG = 28;

export const ZOMBIE_GROUP_HALOS = Object.freeze({
  walker: Object.freeze({ name: 'gold', hex: '#facc15' }),
  runner: Object.freeze({ name: 'orange', hex: '#f97316' }),
  fatty: Object.freeze({ name: 'purple', hex: '#a855f7' }),
  abomination: Object.freeze({ name: 'red-black', hex: '#dc2626' }),
});

const GROUPABLE_ZOMBIE_TYPES = Object.freeze(['walker', 'runner', 'fatty']);

/**
 * Pure helper grouping zombies in a single zone for tabletop standee rendering:
 * - For each of walker / runner / fatty: every 5 zombies -> 1 Big Standee with
 *   a distinct colored base halo (Gold = 5x Walker, Orange = 5x Runner, Purple = 5x Fatty).
 * - Remaining 1..4 zombies -> individual small 1x standees.
 * - Each Abomination -> oversized Red/Black standee.
 * - Strictly ZERO numeric count badges and ZERO vertical stacking.
 *
 * @param {Array<{ id?: string, type?: string, zombie_type?: string }>} zombiesInZone
 */
export function groupZombiesForRendering(zombiesInZone) {
  if (!Array.isArray(zombiesInZone) || zombiesInZone.length === 0) {
    return [];
  }

  /** @type {Record<string, Array<{ id: string, type: string }>>} */
  const buckets = {
    walker: [],
    runner: [],
    fatty: [],
    abomination: [],
  };

  zombiesInZone.forEach((z, idx) => {
    const rawType = String(z?.type || z?.zombie_type || 'walker').toLowerCase();
    const key = Object.prototype.hasOwnProperty.call(buckets, rawType) ? rawType : 'walker';
    buckets[key].push({
      id: typeof z?.id === 'string' && z.id.length > 0 ? z.id : `${key}_${idx}`,
      type: key,
    });
  });

  const result = [];

  for (const zType of GROUPABLE_ZOMBIE_TYPES) {
    const list = buckets[zType];
    const bigCount = Math.floor(list.length / 5);
    const halo = ZOMBIE_GROUP_HALOS[zType];

    for (let b = 0; b < bigCount; b++) {
      const slice = list.slice(b * 5, b * 5 + 5);
      result.push({
        standeeId: `big_${zType}_${b}`,
        kind: 'big',
        type: zType,
        unitCount: 5,
        memberIds: slice.map((item) => item.id),
        haloColor: halo.name,
        haloHex: halo.hex,
        hasNumericBadge: false,
      });
    }

    const remainder = list.slice(bigCount * 5);
    for (let r = 0; r < remainder.length; r++) {
      const item = remainder[r];
      result.push({
        standeeId: `small_${zType}_${item.id}`,
        kind: 'small',
        type: zType,
        unitCount: 1,
        memberIds: [item.id],
        haloColor: null,
        haloHex: null,
        hasNumericBadge: false,
      });
    }
  }

  for (const abom of buckets.abomination) {
    result.push({
      standeeId: `abom_${abom.id}`,
      kind: 'abomination',
      type: 'abomination',
      unitCount: 1,
      memberIds: [abom.id],
      haloColor: ZOMBIE_GROUP_HALOS.abomination.name,
      haloHex: ZOMBIE_GROUP_HALOS.abomination.hex,
      hasNumericBadge: false,
    });
  }

  return result;
}

/**
 * Compute pixel center and usable bounding box for a zone from `mission_meta.zone_geometry`.
 */
export function getZoneBoundsPx(geom) {
  const cx = geom.world_center[0] * TILE_PX;
  const cy = geom.world_center[1] * TILE_PX;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const sub of geom.sub_zones || []) {
    const [x1, y1, x2, y2] = sub.world_bbox;
    if (x1 * TILE_PX < minX) minX = x1 * TILE_PX;
    if (y1 * TILE_PX < minY) minY = y1 * TILE_PX;
    if (x2 * TILE_PX > maxX) maxX = x2 * TILE_PX;
    if (y2 * TILE_PX > maxY) maxY = y2 * TILE_PX;
  }

  if (!Number.isFinite(minX)) {
    minX = cx - 80;
    maxX = cx + 80;
    minY = cy - 80;
    maxY = cy + 80;
  }

  return {
    cx,
    cy,
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(40, maxX - minX),
    height: Math.max(40, maxY - minY),
  };
}

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

function findLiveDoorEdge(snap, fromId, toId) {
  return (
    (snap.edges || []).find(
      (e) =>
        e.edge_type === 'DOOR' &&
        ((e.from === fromId && e.to === toId) || (e.from === toId && e.to === fromId))
    ) || null
  );
}

/**
 * Compute density-aware standee scale for crowded zones (Fix #2).
 */
function computeZoneDensityScale(totalEntityCount) {
  if (totalEntityCount >= 7) return 0.72;
  if (totalEntityCount >= 4) return 0.82;
  return 1.0;
}

export class MapRenderer {
  /**
   * @param {{
   *   stageEl: HTMLElement,
   *   boardWorldEl: HTMLElement,
   *   tilesLayerEl: HTMLElement,
   *   boardOverlayEl: HTMLElement,
   *   onSelectSurvivor?: (survivorId: string, info: { zoneId: string, clientX: number, clientY: number }) => void,
   *   onZoneClick?: (zoneId: string, info: { clientX: number, clientY: number }) => void,
   *   onDoorClick?: (doorId: string, targetZoneId: string) => void,
   *   onVehicleClick?: (carId: string, info: { clientX: number, clientY: number }) => void,
   *   onCameraChange?: (camera: { scale: number, rotationDeg: number, isTilted: boolean }) => void
   * }} options
   */
  constructor({
    stageEl,
    boardWorldEl,
    tilesLayerEl,
    boardOverlayEl,
    onSelectSurvivor = null,
    onZoneClick = null,
    onDoorClick = null,
    onVehicleClick = null,
    onCameraChange = null,
  }) {
    this.stageEl = stageEl;
    this.boardWorldEl = boardWorldEl;
    this.tilesLayerEl = tilesLayerEl;
    this.boardOverlayEl = boardOverlayEl;
    this.onSelectSurvivor = onSelectSurvivor;
    this.onZoneClick = onZoneClick;
    this.onDoorClick = onDoorClick;
    this.onVehicleClick = onVehicleClick;
    this.onCameraChange = onCameraChange;

    /** Pure viewport/camera presentation state (zero core game state) */
    this.camera = {
      scale: 0.7,
      panX: 0,
      panY: 0,
      rotationDeg: 0,
      isTilted: true,
      boardWidthPx: TILE_PX,
      boardHeightPx: TILE_PX,
    };

    this._lastLayoutSignature = null;
    this._lastSnapMeta = null;

    // Keyed persistent DOM layers (Fix #4: NEVER wipe boardOverlayEl.innerHTML mid-animation)
    this._layers = {
      zones: null,
      doors: null,
      tokens: null,
      vehicles: null,
      actors: null,
      vfx: null,
    };
    this._doorNodes = new Map();
    this._tokenNodes = new Map();
    this._vehicleNodes = new Map();
    this._survivorNodes = new Map();
    this._zombieNodes = new Map();
    this._prevBigZombieKeys = new Set();

    // Presentation-only active path overrides while a sliding animation is stepping zone-by-zone
    this._slidingOverrides = new Map(); // key ("surv:id" or "car:id") -> { x, y }
    /** @type {Set<string>} Zombie IDs hidden at destination until their slide ghost arrives (Bug #5) */
    this._suppressedZombieIds = new Set();

    this._drag = {
      active: false,
      moved: false,
      startX: 0,
      startY: 0,
      originPanX: 0,
      originPanY: 0,
    };
    this._pinch = {
      active: false,
      initialDist: 0,
      initialScale: 1,
      midX: 0,
      midY: 0,
    };

    this._ensureLayers();
    this._bindInteractions();
  }

  _ensureLayers() {
    this.boardOverlayEl.innerHTML = '';
    const defs = [
      ['zones', 'board-layer layer-zones'],
      ['doors', 'board-layer layer-doors'],
      ['tokens', 'board-layer layer-tokens'],
      ['vehicles', 'board-layer layer-vehicles'],
      ['actors', 'board-layer layer-actors'],
      ['vfx', 'board-layer layer-vfx'],
    ];
    for (const [key, cls] of defs) {
      const el = document.createElement('div');
      el.className = cls;
      this.boardOverlayEl.appendChild(el);
      this._layers[key] = el;
    }
  }

  _clearKeyedCaches() {
    this._doorNodes.clear();
    this._tokenNodes.clear();
    this._vehicleNodes.clear();
    this._survivorNodes.clear();
    this._zombieNodes.clear();
    this._prevBigZombieKeys.clear();
    this._slidingOverrides.clear();
    for (const el of Object.values(this._layers)) {
      if (el) el.innerHTML = '';
    }
  }

  getVfxLayer() {
    return this._layers.vfx;
  }

  getLastSnapMeta() {
    return this._lastSnapMeta;
  }

  setSlideDurationMs(ms) {
    this.boardOverlayEl.style.setProperty('--slide-ms', `${Math.max(60, Math.round(ms))}ms`);
  }

  _bindInteractions() {
    this.stageEl.addEventListener(
      'wheel',
      (ev) => {
        if (ev.target.closest('.floating-drawer, .system-menu-backdrop, .modal-backdrop')) return;
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.14 : 1 / 1.14;
        this.zoomBy(factor, ev.clientX, ev.clientY);
      },
      { passive: false }
    );

    this.stageEl.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      if (
        ev.target.closest(
          '.camera-toolbar, .hud-top-right, .floating-drawer, .system-menu-backdrop, .radial-menu, .popover-card, .combat-bar, .spawn-flash-card, .building-order-bar, .modal-backdrop'
        )
      ) {
        return;
      }
      this._drag.active = true;
      this._drag.moved = false;
      this._drag.startX = ev.clientX;
      this._drag.startY = ev.clientY;
      this._drag.originPanX = this.camera.panX;
      this._drag.originPanY = this.camera.panY;
      this.stageEl.classList.add('is-dragging');
    });

    window.addEventListener('mousemove', (ev) => {
      if (!this._drag.active) return;
      const dx = ev.clientX - this._drag.startX;
      const dy = ev.clientY - this._drag.startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        this._drag.moved = true;
      }
      this.camera.panX = this._drag.originPanX + dx;
      this.camera.panY = this._drag.originPanY + dy;
      this.applyTransform();
    });

    window.addEventListener('mouseup', () => {
      if (!this._drag.active) return;
      this._drag.active = false;
      this.stageEl.classList.remove('is-dragging');
    });

    this.stageEl.addEventListener(
      'touchstart',
      (ev) => {
        if (
          ev.target.closest(
            '.camera-toolbar, .hud-top-right, .floating-drawer, .system-menu-backdrop, .radial-menu, .popover-card, .combat-bar, .spawn-flash-card, .building-order-bar, .modal-backdrop'
          )
        ) {
          return;
        }
        if (ev.touches.length === 1) {
          const t = ev.touches[0];
          this._pinch.active = false;
          this._drag.active = true;
          this._drag.moved = false;
          this._drag.startX = t.clientX;
          this._drag.startY = t.clientY;
          this._drag.originPanX = this.camera.panX;
          this._drag.originPanY = this.camera.panY;
        } else if (ev.touches.length === 2) {
          this._drag.active = false;
          this._pinch.active = true;
          const [a, b] = [ev.touches[0], ev.touches[1]];
          this._pinch.initialDist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1;
          this._pinch.initialScale = this.camera.scale;
          this._pinch.midX = (a.clientX + b.clientX) / 2;
          this._pinch.midY = (a.clientY + b.clientY) / 2;
        }
      },
      { passive: true }
    );

    this.stageEl.addEventListener(
      'touchmove',
      (ev) => {
        if (this._drag.active && ev.touches.length === 1) {
          ev.preventDefault();
          const t = ev.touches[0];
          const dx = t.clientX - this._drag.startX;
          const dy = t.clientY - this._drag.startY;
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) this._drag.moved = true;
          this.camera.panX = this._drag.originPanX + dx;
          this.camera.panY = this._drag.originPanY + dy;
          this.applyTransform();
        } else if (this._pinch.active && ev.touches.length === 2) {
          ev.preventDefault();
          const [a, b] = [ev.touches[0], ev.touches[1]];
          const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1;
          const targetScale = clamp(this._pinch.initialScale * (dist / this._pinch.initialDist), 0.22, 2.4);
          const factor = targetScale / this.camera.scale;
          this.zoomBy(factor, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
        }
      },
      { passive: false }
    );

    this.stageEl.addEventListener('touchend', (ev) => {
      if (ev.touches.length < 2) this._pinch.active = false;
      if (ev.touches.length === 0) this._drag.active = false;
    });
  }

  applyTransform() {
    const tiltDeg = this.camera.isTilted ? DEFAULT_TILT_DEG : 0;
    this.boardWorldEl.style.setProperty('--tilt-deg', `${tiltDeg}deg`);
    this.boardWorldEl.style.setProperty('--rot-deg', `${this.camera.rotationDeg}deg`);
    this.boardWorldEl.style.transform =
      `translate(${this.camera.panX}px, ${this.camera.panY}px) ` +
      `rotateX(${tiltDeg}deg) rotateZ(${this.camera.rotationDeg}deg) scale(${this.camera.scale})`;

    if (typeof this.onCameraChange === 'function') {
      this.onCameraChange({
        scale: this.camera.scale,
        rotationDeg: this.camera.rotationDeg,
        isTilted: this.camera.isTilted,
      });
    }
  }

  fitToStage({ resetOrientation = false } = {}) {
    if (resetOrientation) {
      this.camera.rotationDeg = 0;
      this.camera.isTilted = true;
    }
    const rect = this.stageEl.getBoundingClientRect();
    const stageW = Math.max(240, rect.width);
    const stageH = Math.max(200, rect.height);
    const padX = 56;
    const padY = 64;
    const rotQuarter = Math.abs((this.camera.rotationDeg / 90) % 2) === 1;
    const effW = rotQuarter ? this.camera.boardHeightPx : this.camera.boardWidthPx;
    const effH = rotQuarter ? this.camera.boardWidthPx : this.camera.boardHeightPx;

    const scale = clamp(
      Math.min((stageW - padX) / effW, (stageH - padY) / effH, 1.25),
      0.22,
      1.6
    );
    this.camera.scale = scale;
    this.camera.panX = (stageW - this.camera.boardWidthPx) / 2;
    this.camera.panY = (stageH - this.camera.boardHeightPx) / 2;
    this.applyTransform();
  }

  /**
   * Fix #5: Exact viewport-centered pivot zoom (zero drift around cursor / pinch midpoint).
   */
  zoomBy(factor, pivotClientX = null, pivotClientY = null) {
    const prevScale = this.camera.scale;
    const nextScale = clamp(prevScale * factor, 0.22, 2.4);
    if (Math.abs(nextScale - prevScale) < 1e-6) return;

    const rect = this.stageEl.getBoundingClientRect();
    const mx = pivotClientX !== null ? pivotClientX - rect.left : rect.width / 2;
    const my = pivotClientY !== null ? pivotClientY - rect.top : rect.height / 2;

    // Board center in stage coordinates (transform-origin is center center of boardWorldEl)
    const boardCenterX = this.camera.panX + this.camera.boardWidthPx / 2;
    const boardCenterY = this.camera.panY + this.camera.boardHeightPx / 2;
    const ratio = nextScale / prevScale;

    this.camera.panX += (mx - boardCenterX) * (1 - ratio);
    this.camera.panY += (my - boardCenterY) * (1 - ratio);
    this.camera.scale = nextScale;
    this.applyTransform();
  }

  rotateBy(deltaDeg) {
    this.camera.rotationDeg = (this.camera.rotationDeg + deltaDeg) % 360;
    this.applyTransform();
  }

  toggleTilt() {
    this.camera.isTilted = !this.camera.isTilted;
    this.applyTransform();
  }

  resetView() {
    this.fitToStage({ resetOrientation: true });
  }

  /**
   * Smoothly pan the camera so a target zone is comfortably visible (only when near/outside viewport).
   */
  panToZone(zoneId) {
    const geom = this._lastSnapMeta?.zone_geometry?.[zoneId];
    if (!geom) return;
    const rect = this.stageEl.getBoundingClientRect();
    const curPos = this.getZoneClientPos(zoneId);
    const margin = 20;
    if (
      curPos.clientX >= rect.left + margin &&
      curPos.clientX <= rect.right - margin &&
      curPos.clientY >= rect.top + margin &&
      curPos.clientY <= rect.bottom - margin
    ) {
      return; // Already comfortably in view — avoid jarring camera jumps!
    }
    const zx = geom.world_center[0] * TILE_PX;
    const zy = geom.world_center[1] * TILE_PX;
    const dx = zx - this.camera.boardWidthPx / 2;
    const dy = zy - this.camera.boardHeightPx / 2;
    const rad = (this.camera.rotationDeg * Math.PI) / 180;
    const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
    const tiltFactor = this.camera.isTilted ? Math.cos((DEFAULT_TILT_DEG * Math.PI) / 180) : 1;

    this.boardWorldEl.classList.add('is-camera-panning');
    this.camera.panX = rect.width / 2 - this.camera.boardWidthPx / 2 - rx * this.camera.scale;
    this.camera.panY = rect.height / 2 - this.camera.boardHeightPx / 2 - ry * this.camera.scale * tiltFactor;
    this.applyTransform();
    window.setTimeout(() => {
      this.boardWorldEl.classList.remove('is-camera-panning');
    }, 360);
  }

  /**
   * Return viewport (clientX, clientY) of a survivor anchor or seated billboard.
   */
  getSurvivorClientPos(survivorId) {
    const anchor = this._survivorNodes.get(survivorId);
    if (anchor) {
      const r = anchor.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      }
    }
    const seatedBtn = this._layers.vehicles?.querySelector(
      `.standee-billboard[data-survivor-id="${CSS.escape(survivorId)}"]`
    );
    if (seatedBtn) {
      const r = seatedBtn.getBoundingClientRect();
      return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    }
    const stageRect = this.stageEl.getBoundingClientRect();
    return { clientX: stageRect.left + stageRect.width / 2, clientY: stageRect.top + stageRect.height / 2 };
  }

  /**
   * Return viewport (clientX, clientY) of a zone center.
   */
  getZoneClientPos(zoneId) {
    const el = this._layers.zones?.querySelector(
      `.board-zone-hit[data-zone-id="${CSS.escape(zoneId)}"]`
    );
    if (el) {
      const r = el.getBoundingClientRect();
      return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    }
    const stageRect = this.stageEl.getBoundingClientRect();
    return { clientX: stageRect.left + stageRect.width / 2, clientY: stageRect.top + stageRect.height / 2 };
  }

  /**
   * Step a keyed survivor or vehicle smoothly through intermediate zones (Section 3.2).
   * @param {'survivor'|'car'} kind
   * @param {string} entityId
   * @param {string[]} zoneIds Full path including origin -> ... -> destination
   * @param {object} snap
   * @param {number} stepMs
   * @param {(zoneId: string, stepIdx: number) => Promise<void> | void} [onStep]
   */
  async animateEntityPath(kind, entityId, zoneIds, snap, stepMs = 280, onStep = null) {
    const zoneGeom = snap?.mission_meta?.zone_geometry;
    if (!zoneGeom || !Array.isArray(zoneIds) || zoneIds.length < 2) return;

    const node = kind === 'car' ? this._vehicleNodes.get(entityId) : this._survivorNodes.get(entityId);
    if (!node) return;

    const overrideKey = `${kind}:${entityId}`;
    this.setSlideDurationMs(stepMs);

    // Jump instantaneously to origin first (no transition) so slide visibly traverses each hop
    const startGeom = zoneGeom[zoneIds[0]];
    if (startGeom) {
      const sx = startGeom.world_center[0] * TILE_PX;
      const sy = startGeom.world_center[1] * TILE_PX;
      this._slidingOverrides.set(overrideKey, { x: sx, y: sy });
      node.classList.add('no-slide-transition');
      node.style.left = `${sx}px`;
      node.style.top = `${sy}px`;
      void node.offsetWidth;
      node.classList.remove('no-slide-transition');
    }

    if (typeof onStep === 'function') {
      await onStep(zoneIds[0], 0);
    }

    for (let i = 1; i < zoneIds.length; i++) {
      const g = zoneGeom[zoneIds[i]];
      if (!g) continue;
      const tx = g.world_center[0] * TILE_PX;
      const ty = g.world_center[1] * TILE_PX;
      this._slidingOverrides.set(overrideKey, { x: tx, y: ty });
      node.style.left = `${tx}px`;
      node.style.top = `${ty}px`;
      await new Promise((r) => window.setTimeout(r, stepMs));
      if (typeof onStep === 'function') {
        await onStep(zoneIds[i], i);
      }
    }

    this._slidingOverrides.delete(overrideKey);
  }

  /**
   * Render temporary animated sliding ghosts for splitting zombies (Section 3.2).
   */
  async animateSplitGhosts(fromZoneId, zombieType, branchZoneIds, snap, stepMs = 280) {
    const zoneGeom = snap?.mission_meta?.zone_geometry;
    const fromG = zoneGeom?.[fromZoneId];
    if (!fromG || !Array.isArray(branchZoneIds) || branchZoneIds.length === 0) return;

    const fx = fromG.world_center[0] * TILE_PX;
    const fy = fromG.world_center[1] * TILE_PX;
    const ghosts = [];
    this.setSlideDurationMs(stepMs);

    for (const toId of branchZoneIds) {
      const toG = zoneGeom[toId];
      if (!toG) continue;
      const ghost = document.createElement('div');
      ghost.className = 'board-standee-anchor zombie-anchor zombie-kind-small split-ghost';
      ghost.style.left = `${fx}px`;
      ghost.style.top = `${fy}px`;
      const base = document.createElement('div');
      base.className = 'zombie-base-ring';
      const bb = document.createElement('div');
      bb.className = 'standee-billboard zombie-billboard zombie-kind-small';
      const img = document.createElement('img');
      img.className = 'standee-img';
      img.alt = zombieType;
      applyImageAsset(img, AssetRegistry.getZombieStandeeAsset(zombieType));
      bb.appendChild(img);
      ghost.appendChild(base);
      ghost.appendChild(bb);
      this._layers.vfx.appendChild(ghost);
      ghosts.push({ ghost, tx: toG.world_center[0] * TILE_PX, ty: toG.world_center[1] * TILE_PX });
    }

    void this._layers.vfx.offsetWidth;
    for (const item of ghosts) {
      item.ghost.style.left = `${item.tx}px`;
      item.ghost.style.top = `${item.ty}px`;
    }

    await new Promise((r) => window.setTimeout(r, stepMs + 40));
    for (const item of ghosts) {
      item.ghost.remove();
    }
  }

  /**
   * Bug Fix #3: Smoothly slide temporary zombie standee ghost(s) from `fromZoneId` to `toZoneId`
   * whenever `zombie:moved` fires, preventing abrupt teleporting across zones.
   */
  async animateZombieSlideGhost(fromZoneId, toZoneId, zombieType = 'walker', snap, stepMs = 280) {
    const zoneGeom = snap?.mission_meta?.zone_geometry;
    const fromG = zoneGeom?.[fromZoneId];
    const toG = zoneGeom?.[toZoneId];
    if (!fromG || !toG || fromZoneId === toZoneId) return;

    const fx = fromG.world_center[0] * TILE_PX;
    const fy = fromG.world_center[1] * TILE_PX;
    const tx = toG.world_center[0] * TILE_PX;
    const ty = toG.world_center[1] * TILE_PX;

    this.setSlideDurationMs(stepMs);
    const kind = zombieType === 'abomination' ? 'abomination' : 'small';
    const ghost = document.createElement('div');
    ghost.className = `board-standee-anchor zombie-anchor zombie-kind-${kind} split-ghost`;
    ghost.style.left = `${fx}px`;
    ghost.style.top = `${fy}px`;

    const base = document.createElement('div');
    base.className = `zombie-base-ring${kind === 'abomination' ? ' halo-red-black' : ''}`;
    const bb = document.createElement('div');
    bb.className = `standee-billboard zombie-billboard zombie-kind-${kind}`;
    const img = document.createElement('img');
    img.className = 'standee-img';
    img.alt = zombieType;
    applyImageAsset(img, AssetRegistry.getZombieStandeeAsset(zombieType));
    bb.appendChild(img);
    ghost.append(base, bb);

    this._layers.vfx.appendChild(ghost);
    void ghost.offsetWidth;
    ghost.style.left = `${tx}px`;
    ghost.style.top = `${ty}px`;

    await new Promise((r) => window.setTimeout(r, stepMs + 35));
    ghost.remove();
  }

  /**
   * Bug #5: Suppress a moving zombie's destination standee until its slide ghost arrives.
   * @param {string} zombieId
   */
  suppressZombieVisual(zombieId) {
    if (zombieId) this._suppressedZombieIds.add(String(zombieId));
  }

  /**
   * Bug #5: Reveal a moving zombie's destination standee once its slide completes.
   * @param {string} zombieId
   */
  unsuppressZombieVisual(zombieId) {
    if (zombieId) this._suppressedZombieIds.delete(String(zombieId));
  }

  clearSuppressedZombies() {
    this._suppressedZombieIds.clear();
  }

  /**
   * Render static tile artwork images purely from `snap.mission_meta.layout_tiles`.
   */
  _ensureTiles(snap) {
    const layoutTiles = snap.mission_meta?.layout_tiles || [];
    const signature = `${snap.mission?.mission_id || ''}:${layoutTiles
      .map((t) => `${t.tile_id}@${t.col},${t.row},${t.rotation_deg}`)
      .join('|')}`;

    if (signature === this._lastLayoutSignature) {
      return false;
    }
    this._lastLayoutSignature = signature;
    this._clearKeyedCaches();

    let maxCol = 0;
    let maxRow = 0;
    for (const t of layoutTiles) {
      if (t.col > maxCol) maxCol = t.col;
      if (t.row > maxRow) maxRow = t.row;
    }

    this.camera.boardWidthPx = (maxCol + 1) * TILE_PX;
    this.camera.boardHeightPx = (maxRow + 1) * TILE_PX;
    this.boardWorldEl.style.width = `${this.camera.boardWidthPx}px`;
    this.boardWorldEl.style.height = `${this.camera.boardHeightPx}px`;
    this.tilesLayerEl.style.width = `${this.camera.boardWidthPx}px`;
    this.tilesLayerEl.style.height = `${this.camera.boardHeightPx}px`;
    this.boardOverlayEl.style.width = `${this.camera.boardWidthPx}px`;
    this.boardOverlayEl.style.height = `${this.camera.boardHeightPx}px`;

    this.tilesLayerEl.innerHTML = '';
    for (const tile of layoutTiles) {
      const img = document.createElement('img');
      img.className = 'board-tile-img';
      img.alt = `Tile ${tile.tile_id}`;
      img.draggable = false;
      img.dataset.tileId = tile.tile_id;
      img.style.left = `${tile.col * TILE_PX}px`;
      img.style.top = `${tile.row * TILE_PX}px`;
      img.style.width = `${TILE_PX}px`;
      img.style.height = `${TILE_PX}px`;
      img.style.transform = `rotate(${tile.rotation_deg}deg)`;
      const fallback = AssetRegistry.makeTokenFallbackSvg(tile.tile_id, '#f97316');
      applyImageAsset(img, { src: AssetRegistry.getTileImageUrl(tile.image_file), fallback });
      this.tilesLayerEl.appendChild(img);
    }

    return true;
  }

  /**
   * Render / reconcile the entire tactical board from a read-only `GameEngine.getSnapshot()`.
   * Uses persistent keyed DOM elements so CSS sliding transitions survive concurrent updates.
   *
   * @param {object} snap
   * @param {{
   *   inspectedSurvivorId?: string | null,
   *   moveHighlights?: Map<string, { path: string[], apCost: number, dragPenalty: number }> | null,
   *   driveHighlights?: Map<string, { path: string[] }> | null,
   *   doorHighlights?: Map<string, { targetZoneId: string, isLocked: boolean, colorLock: string | null, actionKind?: string }> | null,
   *   combatHighlights?: Map<string, { friendlyFire: boolean, distance: number, isMolotov?: boolean }> | null,
   *   buildingOrderHighlights?: { rooms: string[], pickedOrder: string[] } | null
   * }} [viewOptions]
   */
  render(snap, viewOptions = {}) {
    if (!snap || !snap.mission_meta) return;

    const {
      inspectedSurvivorId = null,
      moveHighlights = null,
      driveHighlights = null,
      doorHighlights = null,
      combatHighlights = null,
      buildingOrderHighlights = null,
    } = viewOptions;

    this._lastSnapMeta = snap.mission_meta;
    const layoutChanged = this._ensureTiles(snap);

    const meta = snap.mission_meta;
    const zoneGeometry = meta.zone_geometry || {};
    const unlockedColors = new Set(
      (snap.mission?.unlocked_door_colors || []).map((c) => String(c).toLowerCase())
    );

    // =========================================================================
    // 1. ZONES LAYER (Unrevealed shades + Clickable Zone Hitboxes + Interactive Highlights)
    // =========================================================================
    this._layers.zones.innerHTML = '';
    const revealedByBuilding = new Map(
      (snap.buildings || []).map((b) => [b.building_id, Boolean(b.is_revealed)])
    );
    const aliveCountByZone = new Map();
    for (const s of snap.survivors || []) {
      if (!s.is_alive || !s.zone_id) continue;
      aliveCountByZone.set(s.zone_id, (aliveCountByZone.get(s.zone_id) || 0) + 1);
    }

    for (const zone of snap.zones || []) {
      const geom = zoneGeometry[zone.zone_id];
      if (!geom) continue;
      const isUnrevealed =
        zone.zone_type === 'BUILDING' && !revealedByBuilding.get(zone.building_id);
      const moveInfo = moveHighlights?.get(zone.zone_id) || null;
      const driveInfo = driveHighlights?.get(zone.zone_id) || null;
      const combatInfo = combatHighlights?.get(zone.zone_id) || null;
      const isOrderRoom = Boolean(buildingOrderHighlights?.rooms?.includes(zone.zone_id));
      const orderIdx = isOrderRoom
        ? buildingOrderHighlights.pickedOrder.indexOf(zone.zone_id)
        : -1;
      const aliveHere = aliveCountByZone.get(zone.zone_id) || 0;

      for (const sub of geom.sub_zones || []) {
        const [x1, y1, x2, y2] = sub.world_bbox;
        const box = document.createElement('div');
        box.className = 'board-zone-hit';
        box.dataset.zoneId = zone.zone_id;
        box.style.left = `${x1 * TILE_PX}px`;
        box.style.top = `${y1 * TILE_PX}px`;
        box.style.width = `${Math.max(4, (x2 - x1) * TILE_PX)}px`;
        box.style.height = `${Math.max(4, (y2 - y1) * TILE_PX)}px`;

        if (isUnrevealed) box.classList.add('is-unrevealed');
        if (aliveHere >= 2) box.classList.add('is-crowded-survivors');
        if (moveInfo) box.classList.add('hl-move');
        if (driveInfo) box.classList.add('hl-drive');
        if (combatInfo) {
          box.classList.add('hl-combat');
          if (combatInfo.isMolotov) box.classList.add('hl-molotov');
          if (combatInfo.friendlyFire) box.classList.add('hl-friendly-fire');
        }
        if (isOrderRoom) {
          box.classList.add('hl-building-order');
          if (orderIdx >= 0) box.classList.add('is-picked');
        }

        box.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (this._drag.moved) return;
          if (typeof this.onZoneClick === 'function') {
            this.onZoneClick(zone.zone_id, { clientX: ev.clientX, clientY: ev.clientY });
          }
        });

        this._layers.zones.appendChild(box);
      }

      // Floating zone highlight badges (Move AP/drag badge, Friendly Fire warning, Order #)
      const bounds = getZoneBoundsPx(geom);
      if (moveInfo) {
        const badge = document.createElement('div');
        badge.className = `zone-action-badge badge-move${moveInfo.dragPenalty > 0 ? ' has-drag' : ''}`;
        badge.style.left = `${bounds.cx}px`;
        badge.style.top = `${bounds.cy - 22}px`;
        badge.textContent =
          moveInfo.dragPenalty > 0
            ? `移動 ${moveInfo.apCost} AP (+${moveInfo.dragPenalty} 拖曳)`
            : moveInfo.path.length > 1
              ? `移動 ${moveInfo.path.length} 格 (${moveInfo.apCost} AP)`
              : `移動 (${moveInfo.apCost} AP)`;
        this._layers.zones.appendChild(badge);
      } else if (driveInfo) {
        const badge = document.createElement('div');
        badge.className = 'zone-action-badge badge-drive';
        badge.style.left = `${bounds.cx}px`;
        badge.style.top = `${bounds.cy - 22}px`;
        badge.textContent = `🚗 開車至此 (${driveInfo.path.length} 格)`;
        this._layers.zones.appendChild(badge);
      } else if (combatInfo) {
        const badge = document.createElement('div');
        badge.className = `zone-action-badge ${
          combatInfo.friendlyFire ? 'badge-friendly-fire' : 'badge-combat'
        }`;
        badge.style.left = `${bounds.cx}px`;
        badge.style.top = `${bounds.cy - 26}px`;
        badge.textContent = combatInfo.friendlyFire
          ? '⚠ 誤傷警告 / FRIENDLY FIRE'
          : combatInfo.isMolotov
            ? '🔥 投擲燃燒瓶 / MOLOTOV'
            : `🎯 攻擊目標 (R${combatInfo.distance})`;
        this._layers.zones.appendChild(badge);
      } else if (isOrderRoom) {
        const badge = document.createElement('div');
        badge.className = 'zone-action-badge badge-order';
        badge.style.left = `${bounds.cx}px`;
        badge.style.top = `${bounds.cy}px`;
        badge.textContent = orderIdx >= 0 ? `生成順序 #${orderIdx + 1}` : '點擊排定順序';
        this._layers.zones.appendChild(badge);
      }
    }

    // =========================================================================
    // 2. DOORS LAYER (Keyed persistent DOM nodes)
    // =========================================================================
    const activeDoorIds = new Set();
    for (const door of meta.doors || []) {
      activeDoorIds.add(door.id);
      const liveEdge = findLiveDoorEdge(snap, door.from, door.to);
      const isOpen = liveEdge ? Boolean(liveEdge.is_open) : Boolean(door.is_open);
      const colorLock = liveEdge ? liveEdge.color_lock : door.color_lock;
      const isColorLocked = Boolean(
        colorLock && !unlockedColors.has(String(colorLock).toLowerCase())
      );
      const doorHl = doorHighlights?.get(door.id) || null;

      let doorEl = this._doorNodes.get(door.id);
      if (!doorEl) {
        doorEl = document.createElement('div');
        doorEl.dataset.doorId = door.id;
        const doorImg = document.createElement('img');
        doorImg.className = 'board-door-img';
        doorImg.alt = `Door ${door.id}`;
        doorImg.draggable = false;
        doorEl.appendChild(doorImg);

        const lockBadge = document.createElement('span');
        lockBadge.className = 'door-lock-badge';
        lockBadge.textContent = '🔒';
        doorEl.appendChild(lockBadge);

        doorEl.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (this._drag.moved) return;
          const targetZone = doorEl.dataset.hlTargetZone || '';
          if (targetZone && typeof this.onDoorClick === 'function') {
            this.onDoorClick(door.id, targetZone);
          }
        });

        this._layers.doors.appendChild(doorEl);
        this._doorNodes.set(door.id, doorEl);
      }

      doorEl.className = `board-door ${isOpen ? 'is-open' : 'is-closed'}${
        isColorLocked ? ` is-locked lock-${String(colorLock).toLowerCase()}` : ''
      }${doorHl ? ' is-highlighted' : ''}`;
      doorEl.style.left = `${door.world_pos[0] * TILE_PX}px`;
      doorEl.style.top = `${door.world_pos[1] * TILE_PX}px`;
      doorEl.dataset.hlTargetZone = doorHl ? doorHl.targetZoneId : '';
      doorEl.title = `${door.id}: ${isOpen ? 'Open' : 'Closed'}${
        isColorLocked ? ` (Locked: ${colorLock})` : ''
      }`;

      const assetKey = `${isOpen ? 'O' : 'C'}:${colorLock || 'std'}`;
      if (doorEl.dataset.assetKey !== assetKey) {
        doorEl.dataset.assetKey = assetKey;
        const img = doorEl.querySelector('.board-door-img');
        applyImageAsset(img, AssetRegistry.getDoorAsset({ isOpen, colorLock }));
      }
      const lockBadge = doorEl.querySelector('.door-lock-badge');
      lockBadge.hidden = !isColorLocked;
      if (isColorLocked) {
        lockBadge.className = `door-lock-badge lock-${String(colorLock).toLowerCase()}`;
      }
    }
    for (const [id, node] of this._doorNodes.entries()) {
      if (!activeDoorIds.has(id)) {
        node.remove();
        this._doorNodes.delete(id);
      }
    }

    // =========================================================================
    // 3. GROUP ENTITIES BY ZONE
    // =========================================================================
    const carsByZone = new Map();
    for (const car of snap.cars || []) {
      if (!carsByZone.has(car.zone_id)) carsByZone.set(car.zone_id, []);
      carsByZone.get(car.zone_id).push(car);
    }

    const objectivesByZone = new Map();
    for (const obj of snap.mission?.objectives || []) {
      if (!obj.zone_id) continue;
      if (!objectivesByZone.has(obj.zone_id)) objectivesByZone.set(obj.zone_id, []);
      objectivesByZone.get(obj.zone_id).push(obj);
    }

    const spawnIndexByZone = new Map();
    (snap.mission?.spawn_zones_clockwise || []).forEach((zId, idx) => {
      if (!spawnIndexByZone.has(zId)) spawnIndexByZone.set(zId, []);
      spawnIndexByZone.get(zId).push(idx + 1);
    });

    const unseatedSurvivorsByZone = new Map();
    const survivorById = new Map();
    for (const s of snap.survivors || []) {
      survivorById.set(s.id, s);
      if (!s.is_alive || !s.zone_id || s.in_car_id) continue;
      if (!unseatedSurvivorsByZone.has(s.zone_id)) unseatedSurvivorsByZone.set(s.zone_id, []);
      unseatedSurvivorsByZone.get(s.zone_id).push(s);
    }

    const zombiesByZone = new Map();
    for (const z of snap.zombies || []) {
      if (!z.zone_id) continue;
      if (this._suppressedZombieIds.has(String(z.id))) continue;
      if (!zombiesByZone.has(z.zone_id)) zombiesByZone.set(z.zone_id, []);
      zombiesByZone.get(z.zone_id).push(z);
    }

    // =========================================================================
    // 4. RECONCILE TOKENS, VEHICLES, SURVIVORS, AND GROUPED ZOMBIES (KEYED)
    // =========================================================================
    const activeTokenKeys = new Set();
    const activeCarIds = new Set();
    const activeSurvivorIds = new Set();
    const activeZombieKeys = new Set();
    const currentBigZombieKeys = new Set();

    for (const zone of snap.zones || []) {
      const geom = zoneGeometry[zone.zone_id];
      if (!geom) continue;
      const bounds = getZoneBoundsPx(geom);
      const { cx, cy } = bounds;

      // 4A. Zone Tokens (keyed)
      const tokenItems = [];
      if (meta.player_start_zone_id === zone.zone_id) {
        tokenItems.push({ key: `start:${zone.zone_id}`, kind: 'player_start' });
      }
      if (meta.exit_zone_id === zone.zone_id) {
        tokenItems.push({ key: `exit:${zone.zone_id}`, kind: 'exit' });
      }
      for (const spawnNum of spawnIndexByZone.get(zone.zone_id) || []) {
        tokenItems.push({ key: `spawn:${zone.zone_id}:${spawnNum}`, kind: 'spawn', num: spawnNum });
      }
      for (const obj of objectivesByZone.get(zone.zone_id) || []) {
        tokenItems.push({ key: `obj:${obj.id}`, kind: 'objective', obj });
      }
      if (zone.manhole_count > 0) {
        tokenItems.push({ key: `mh:${zone.zone_id}`, kind: 'manhole', count: zone.manhole_count });
      }
      const physicalNoise = (zone.noise_tokens || 0) + (zone.permanent_noise_tokens || 0);
      const virtualNoise = zone.virtual_noise_tokens || 0;
      const totalZoneNoise = snap.zone_noise_map?.[zone.zone_id] ?? 0;
      if (physicalNoise > 0 || virtualNoise > 0) {
        tokenItems.push({
          key: `noise:${zone.zone_id}`,
          kind: 'noise',
          physical: zone.noise_tokens || 0,
          permanent: zone.permanent_noise_tokens || 0,
          virtual: virtualNoise,
          total: totalZoneNoise,
        });
      }

      const tokenSlots = [
        [-bounds.width * 0.31, -bounds.height * 0.31],
        [bounds.width * 0.31, -bounds.height * 0.31],
        [-bounds.width * 0.31, bounds.height * 0.31],
        [bounds.width * 0.31, bounds.height * 0.31],
        [0, -bounds.height * 0.35],
        [0, bounds.height * 0.35],
      ];

      tokenItems.forEach((item, idx) => {
        activeTokenKeys.add(item.key);
        const [ox, oy] = tokenSlots[idx % tokenSlots.length];
        const tx = clamp(cx + ox, bounds.minX + 24, bounds.maxX - 24);
        const ty = clamp(cy + oy, bounds.minY + 24, bounds.maxY - 24);
        this._reconcileToken(item, tx, ty, zone.zone_id);
      });

      // 4B. Vehicles (Fix #3: actual survivor names, NO P1-P3, proper --car-rot counter-rotation)
      const zoneCars = carsByZone.get(zone.zone_id) || [];
      const horizontalStreet = bounds.width > bounds.height * 1.15;
      zoneCars.forEach((car, carIdx) => {
        activeCarIds.add(car.car_id);
        const slideOverride = this._slidingOverrides.get(`car:${car.car_id}`);
        const carX = slideOverride
          ? slideOverride.x
          : cx + (zoneCars.length > 1 ? (carIdx === 0 ? -52 : 52) : 0);
        const carY = slideOverride ? slideOverride.y : cy;
        this._reconcileVehicle(
          car,
          carX,
          carY,
          horizontalStreet,
          survivorById,
          snap.active_survivor_id,
          inspectedSurvivorId
        );
      });

      // 4C. Bug #2: Cleanly Split Survivor vs Zombie Anchor Halves when both occupy the same zone
      const zoneSurvivors = unseatedSurvivorsByZone.get(zone.zone_id) || [];
      const zoneZombies = zombiesByZone.get(zone.zone_id) || [];
      const groupedZombies = groupZombiesForRendering(zoneZombies);
      const totalStandees = zoneSurvivors.length + groupedZombies.length;
      const densityScale = computeZoneDensityScale(totalStandees);
      const hasCar = zoneCars.length > 0;

      const sCount = zoneSurvivors.length;
      const zCount = groupedZombies.length;
      const mixedZone = sCount > 0 && zCount > 0;
      const splitOffsetX = mixedZone ? Math.max(26, Math.min(bounds.width * 0.25, 56)) : 0;

      // Survivors: centered normally, or shifted cleanly to left/upper-left when sharing zone with zombies
      const survCenterX = cx - splitOffsetX;
      const survCenterY = cy - (hasCar ? 24 : mixedZone ? 6 : 0);
      const cols = sCount <= 1 ? 1 : sCount <= 4 ? 2 : 3;
      const rows = Math.ceil(sCount / cols);
      const usableW = Math.max(44, bounds.width * (mixedZone ? 0.36 : 0.72));
      const usableH = Math.max(44, bounds.height * (mixedZone ? 0.56 : 0.68));
      const stepX = cols > 1 ? Math.min(54 * densityScale, usableW / (cols - 0.1)) : 0;
      const stepY = rows > 1 ? Math.min(48 * densityScale, usableH / (rows - 0.1)) : 0;

      zoneSurvivors.forEach((survivor, sIdx) => {
        activeSurvivorIds.add(survivor.id);
        const slideOverride = this._slidingOverrides.get(`survivor:${survivor.id}`);
        const col = sIdx % cols;
        const row = Math.floor(sIdx / cols);
        const ox = (col - (cols - 1) / 2) * stepX;
        const oy = (row - (rows - 1) / 2) * stepY;
        const sx = slideOverride
          ? slideOverride.x
          : clamp(survCenterX + ox, bounds.minX + 26, bounds.maxX - 26);
        const sy = slideOverride
          ? slideOverride.y
          : clamp(survCenterY + oy, bounds.minY + 32, bounds.maxY - 22);

        this._reconcileSurvivorStandee(
          survivor,
          sx,
          sy,
          densityScale,
          survivor.id === snap.active_survivor_id,
          survivor.id === inspectedSurvivorId
        );
      });

      // Zombies: centered ring when alone, or shifted cleanly to right/lower-right when sharing zone with survivors
      if (zCount > 0) {
        const zCenterX = cx + splitOffsetX;
        const zCenterY = cy + (hasCar ? 28 : mixedZone ? 14 : 0);
        const zCols = zCount <= 1 ? 1 : zCount <= 4 ? 2 : 3;
        const zRows = Math.ceil(zCount / zCols);
        const zUsableW = Math.max(42, bounds.width * (mixedZone ? 0.36 : 0.62));
        const zUsableH = Math.max(40, bounds.height * (mixedZone ? 0.54 : 0.58));
        const zStepX = zCols > 1 ? Math.min(48 * densityScale, zUsableW / (zCols - 0.1)) : 0;
        const zStepY = zRows > 1 ? Math.min(44 * densityScale, zUsableH / (zRows - 0.1)) : 0;

        groupedZombies.forEach((entry, gIdx) => {
          const domKey = `${zone.zone_id}::${entry.standeeId}`;
          activeZombieKeys.add(domKey);
          if (entry.kind === 'big') currentBigZombieKeys.add(domKey);

          let zx = zCenterX;
          let zy = zCenterY;
          if (zCount > 1) {
            if (mixedZone) {
              const col = gIdx % zCols;
              const row = Math.floor(gIdx / zCols);
              zx = zCenterX + (col - (zCols - 1) / 2) * zStepX;
              zy = zCenterY + (row - (zRows - 1) / 2) * zStepY;
            } else {
              const ringRx = Math.max(24, Math.min(bounds.width * 0.24, 62));
              const ringRy = Math.max(22, Math.min(bounds.height * 0.22, 56));
              const angle = (gIdx / Math.max(1, zCount)) * Math.PI * 2 - Math.PI / 4;
              zx = zCenterX + Math.cos(angle) * ringRx;
              zy = zCenterY + Math.sin(angle) * ringRy;
            }
          }
          zx = clamp(zx, bounds.minX + 22, bounds.maxX - 22);
          zy = clamp(zy, bounds.minY + 24, bounds.maxY - 18);

          const isNewBigMerge =
            entry.kind === 'big' && !this._prevBigZombieKeys.has(domKey) && !layoutChanged;
          this._reconcileZombieStandee(domKey, entry, zx, zy, densityScale, isNewBigMerge);
        });
      }
    }

    this._prevBigZombieKeys = currentBigZombieKeys;

    // Prune stale keyed nodes cleanly
    for (const [k, node] of this._tokenNodes.entries()) {
      if (!activeTokenKeys.has(k)) {
        node.remove();
        this._tokenNodes.delete(k);
      }
    }
    for (const [id, node] of this._vehicleNodes.entries()) {
      if (!activeCarIds.has(id)) {
        node.remove();
        this._vehicleNodes.delete(id);
      }
    }
    for (const [id, node] of this._survivorNodes.entries()) {
      if (!activeSurvivorIds.has(id)) {
        node.remove();
        this._survivorNodes.delete(id);
      }
    }
    for (const [k, node] of this._zombieNodes.entries()) {
      if (!activeZombieKeys.has(k)) {
        node.remove();
        this._zombieNodes.delete(k);
      }
    }

    if (layoutChanged) {
      this.fitToStage({ resetOrientation: false });
    } else {
      this.applyTransform();
    }
  }

  _reconcileToken(item, x, y, zoneId) {
    let node = this._tokenNodes.get(item.key);
    if (!node) {
      if (item.kind === 'noise') {
        node = document.createElement('div');
        node.className = 'board-noise-chip';
        const img = document.createElement('img');
        img.alt = 'Noise';
        img.draggable = false;
        applyImageAsset(img, AssetRegistry.getTokenAsset('noise'));
        const span = document.createElement('span');
        node.appendChild(img);
        node.appendChild(span);
      } else {
        node = document.createElement('div');
        node.className = `board-token token-${item.kind}`;
        const img = document.createElement('img');
        img.draggable = false;
        if (item.kind === 'player_start') {
          img.alt = 'Player Start';
          applyImageAsset(img, AssetRegistry.getTokenAsset('player_start'));
        } else if (item.kind === 'exit') {
          img.alt = 'Exit';
          applyImageAsset(img, AssetRegistry.getTokenAsset('exit'));
        } else if (item.kind === 'spawn') {
          img.alt = `Spawn ${item.num}`;
          applyImageAsset(img, AssetRegistry.getTokenAsset('red_spawn'));
          const badge = document.createElement('span');
          badge.className = 'spawn-index-badge';
          badge.textContent = `#${item.num}`;
          node.appendChild(img);
          node.appendChild(badge);
        } else if (item.kind === 'objective') {
          node.dataset.objectiveId = item.obj.id;
          img.alt = `Objective ${item.obj.id}`;
          applyImageAsset(img, AssetRegistry.getObjectiveAsset(item.obj.type));
        } else if (item.kind === 'manhole') {
          img.alt = 'Manhole';
          applyImageAsset(img, AssetRegistry.getTokenAsset('manhole'));
          const badge = document.createElement('span');
          badge.className = 'manhole-badge';
          node.appendChild(img);
          node.appendChild(badge);
        }
        if (!img.parentNode) node.appendChild(img);
      }
      this._layers.tokens.appendChild(node);
      this._tokenNodes.set(item.key, node);
    }

    node.style.left = `${x}px`;
    node.style.top = `${y}px`;

    if (item.kind === 'objective') {
      node.classList.toggle('is-completed', Boolean(item.obj.completed));
      node.title = `Objective ${item.obj.id} (${item.obj.completed ? 'Completed' : 'Pending'})`;
    } else if (item.kind === 'manhole') {
      const badge = node.querySelector('.manhole-badge');
      badge.hidden = item.count <= 1;
      badge.textContent = `×${item.count}`;
      node.title = `Manholes: ${item.count} (${zoneId})`;
    } else if (item.kind === 'noise') {
      const parts = [];
      if (item.physical > 0) parts.push(`${item.physical}`);
      if (item.permanent > 0) parts.push(`${item.permanent}∞`);
      if (item.virtual > 0) parts.push(`${item.virtual}V`);
      node.querySelector('span').textContent = parts.join('+') || String(item.total);
      node.title = `Noise: ${item.physical} token + ${item.permanent} perm + ${item.virtual} virtual (Total: ${item.total})`;
    }
  }

  /**
   * Fix #3: Vehicles display occupant actual names (NO P1-P3), upright even on 90deg horizontal streets,
   * and open the Vehicle Popover on click.
   */
  _reconcileVehicle(car, x, y, horizontal, survivorById, activeSurvivorId, inspectedSurvivorId) {
    let carEl = this._vehicleNodes.get(car.car_id);
    if (!carEl) {
      carEl = document.createElement('div');
      carEl.dataset.carId = car.car_id;
      carEl.dataset.carType = car.car_type;

      const img = document.createElement('img');
      img.className = 'vehicle-sprite';
      img.alt = car.car_type;
      img.draggable = false;
      applyImageAsset(img, AssetRegistry.getVehicleAsset(car.car_type));
      carEl.appendChild(img);

      const seatGrid = document.createElement('div');
      seatGrid.className = 'vehicle-seats-grid';
      for (let i = 0; i < 4; i++) {
        const seatEl = document.createElement('div');
        seatEl.className = `vehicle-seat ${i === 0 ? 'seat-driver' : 'seat-passenger'}`;
        seatEl.dataset.seatRole = i === 0 ? 'driver' : 'passenger';
        seatEl.dataset.seatIndex = String(i);
        seatGrid.appendChild(seatEl);
      }
      carEl.appendChild(seatGrid);

      carEl.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (this._drag.moved) return;
        if (typeof this.onVehicleClick === 'function') {
          this.onVehicleClick(car.car_id, { clientX: ev.clientX, clientY: ev.clientY });
        }
      });

      this._layers.vehicles.appendChild(carEl);
      this._vehicleNodes.set(car.car_id, carEl);
    }

    carEl.className = `board-vehicle vehicle-${car.car_type}${horizontal ? ' is-horizontal' : ''}`;
    carEl.style.setProperty('--car-rot', horizontal ? '90deg' : '0deg');
    carEl.style.left = `${x}px`;
    carEl.style.top = `${y}px`;
    carEl.title = `${car.car_type === 'pimpmobile' ? 'Pimpmobile' : 'Police Car'} (${car.car_id})`;

    const passengers = Array.isArray(car.passenger_ids) ? car.passenger_ids : [];
    const seatOccupants = [
      car.driver_id || null,
      passengers[0] || null,
      passengers[1] || null,
      passengers[2] || null,
    ];

    const seatNodes = carEl.querySelectorAll('.vehicle-seat');
    seatNodes.forEach((seatEl, seatIdx) => {
      const occId = seatOccupants[seatIdx];
      const occupant = occId ? survivorById.get(occId) : null;
      const isDriver = seatIdx === 0;
      const isActive = Boolean(occupant && occupant.id === activeSurvivorId);
      const isInspected = Boolean(occupant && occupant.id === inspectedSurvivorId);
      const seatSig =
        occupant && occupant.is_alive
          ? `OCC:${occupant.id}:${occupant.name}:${isActive ? 1 : 0}:${isInspected ? 1 : 0}:${occupant.has_activated_this_turn ? 1 : 0}`
          : `EMPTY:${isDriver ? 'D' : 'P'}`;

      if (seatEl.dataset.seatSig === seatSig) return;
      seatEl.dataset.seatSig = seatSig;
      seatEl.innerHTML = '';
      seatEl.classList.toggle('is-occupied', Boolean(occupant && occupant.is_alive));

      if (occupant && occupant.is_alive) {
        const mini = this._createSurvivorBillboardElement(
          occupant,
          isActive,
          isInspected,
          true,
          isDriver
        );
        seatEl.appendChild(mini);
      } else {
        const lbl = document.createElement('span');
        lbl.className = 'seat-label';
        lbl.textContent = isDriver ? '司機' : '空位';
        seatEl.appendChild(lbl);
      }
    });
  }

  _createSurvivorBillboardElement(survivor, isActive, isInspected, isSeated = false, isDriver = false) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `standee-billboard survivor-billboard${isSeated ? ' is-seated' : ''}${
      isActive ? ' is-active' : ''
    }${isInspected ? ' is-inspected' : ''}${survivor.has_activated_this_turn ? ' is-done' : ''}`;
    btn.dataset.survivorId = survivor.id;
    btn.title = `${survivor.name} (AP: ${survivor.ap_remaining}, XP: ${survivor.xp})`;

    const img = document.createElement('img');
    img.className = 'standee-img';
    img.alt = survivor.name;
    img.draggable = false;
    applyImageAsset(img, AssetRegistry.getSurvivorStandeeAsset(survivor));

    const nameTag = document.createElement('span');
    nameTag.className = `standee-name-pill${isDriver ? ' is-driver-pill' : ''}`;
    nameTag.textContent = isDriver ? `🛞 ${survivor.name}` : survivor.name;

    btn.appendChild(img);
    btn.appendChild(nameTag);

    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (this._drag.moved) return;
      if (typeof this.onSelectSurvivor === 'function') {
        this.onSelectSurvivor(survivor.id, {
          zoneId: survivor.zone_id,
          clientX: ev.clientX,
          clientY: ev.clientY,
        });
      }
    });

    return btn;
  }

  _reconcileSurvivorStandee(survivor, x, y, densityScale, isActive, isInspected) {
    let anchor = this._survivorNodes.get(survivor.id);
    if (!anchor) {
      anchor = document.createElement('div');
      anchor.dataset.survivorId = survivor.id;
      anchor.style.setProperty('--survivor-accent', AssetRegistry.getSurvivorAccentColor(survivor.id));

      const base = document.createElement('div');
      base.className = 'survivor-base-ring';
      anchor.appendChild(base);

      const billboard = this._createSurvivorBillboardElement(survivor, isActive, isInspected, false, false);
      anchor.appendChild(billboard);

      this._layers.actors.appendChild(anchor);
      this._survivorNodes.set(survivor.id, anchor);
    }

    anchor.className = `board-standee-anchor survivor-anchor${isActive ? ' is-active' : ''}${
      isInspected ? ' is-inspected' : ''
    }${survivor.has_activated_this_turn ? ' is-done' : ''}`;
    anchor.style.left = `${x}px`;
    anchor.style.top = `${y}px`;
    anchor.style.setProperty('--standee-scale', String(densityScale));
    // Active survivor always renders cleanly clickable above same-zone teammates; others depth-sort front-to-back by Y
    anchor.style.zIndex = String(isActive ? 220 : 60 + Math.round(y / 10));

    const bb = anchor.querySelector('.survivor-billboard');
    if (bb) {
      bb.classList.toggle('is-active', isActive);
      bb.classList.toggle('is-inspected', isInspected);
      bb.classList.toggle('is-done', Boolean(survivor.has_activated_this_turn));
      bb.title = `${survivor.name} (AP: ${survivor.ap_remaining}, XP: ${survivor.xp})`;
      const pill = bb.querySelector('.standee-name-pill');
      if (pill && pill.textContent !== survivor.name) {
        pill.textContent = survivor.name;
      }
      bb.dataset.zoneId = survivor.zone_id || '';
    }
  }

  _reconcileZombieStandee(domKey, entry, x, y, densityScale, isNewBigMerge) {
    let anchor = this._zombieNodes.get(domKey);
    if (!anchor) {
      anchor = document.createElement('div');
      anchor.className = `board-standee-anchor zombie-anchor zombie-kind-${entry.kind} zombie-type-${entry.type}`;
      anchor.dataset.zombieKind = entry.kind;
      anchor.dataset.zombieType = entry.type;
      anchor.dataset.unitCount = String(entry.unitCount);
      if (entry.haloHex) {
        anchor.style.setProperty('--zombie-halo', entry.haloHex);
      }

      const base = document.createElement('div');
      base.className = `zombie-base-ring${entry.haloColor ? ` halo-${entry.haloColor}` : ''}`;
      anchor.appendChild(base);

      const billboard = document.createElement('div');
      billboard.className = `standee-billboard zombie-billboard zombie-kind-${entry.kind}`;
      billboard.title =
        entry.kind === 'big'
          ? `${entry.type.toUpperCase()} Horde Standee (${entry.haloColor} halo)`
          : `${entry.type.toUpperCase()}`;

      const img = document.createElement('img');
      img.className = 'standee-img';
      img.alt = entry.type;
      img.draggable = false;
      applyImageAsset(img, AssetRegistry.getZombieStandeeAsset(entry.type));
      billboard.appendChild(img);

      anchor.appendChild(billboard);
      this._layers.actors.appendChild(anchor);
      this._zombieNodes.set(domKey, anchor);
    }

    anchor.style.left = `${x}px`;
    anchor.style.top = `${y}px`;
    anchor.style.setProperty('--standee-scale', String(densityScale));
    // Zombies always stay strictly below survivor standees (zIndex 20..45)
    anchor.style.zIndex = String(20 + Math.min(25, Math.round(y / 60)));

    if (isNewBigMerge) {
      anchor.classList.remove('is-merge-pulse');
      void anchor.offsetWidth;
      anchor.classList.add('is-merge-pulse');
    }
  }
}
