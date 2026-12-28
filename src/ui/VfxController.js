/**
 * Zombicide V4 — Combat VFX, 2-Bounce Dice Stage, Molotov & Fast-Flash Spawn Controller (M2B-2)
 *
 * Strictly presentation/animation layer (ZERO core game state):
 * - Serializes sliding animations, 2-bounce dice drops, Molotov explosions,
 *   and fast-flash floating spawn cards cleanly at 1x or 2x speed.
 * - Never blocks ordinary spawns (>1s at 1x, >0.5s at 2x; tap to skip);
 *   pauses with explicit Confirm button ONLY on major crises:
 *   Abomination, Extra Activation, Manhole, or Aaahh!! interrupt.
 */

import { AssetRegistry, applyImageAsset } from './AssetRegistry.js';
import { TILE_PX } from './MapRenderer.js';

const PIP_LAYOUTS = Object.freeze({
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
});

const TIER_ORDER = Object.freeze(['blue', 'yellow', 'orange', 'red']);
const TIER_LABELS = Object.freeze({
  blue: 'BLUE',
  yellow: 'YELLOW',
  orange: 'ORANGE',
  red: 'RED',
});

function el(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = String(text);
  return node;
}

function formatSpawnTierEntry(entry, category) {
  if (!entry || entry.type === 'none') return '無生成 / None';
  if (entry.type === 'extra_activation') {
    return `⚡ 額外行動 / Extra Act: ${String(entry.zombie_type || '').toUpperCase()}`;
  }
  const typeLabel = String(entry.zombie_type || 'walker').toUpperCase();
  const suffix = category === 'manhole' ? ' (每個下水道)' : '';
  return `+${entry.count} ${typeLabel}${suffix}`;
}

export class VfxController {
  /**
   * @param {{
   *   leftStageEl: HTMLElement,
   *   diceStageEl: HTMLElement,
   *   spawnFlashEl: HTMLElement,
   *   mapRenderer: import('./MapRenderer.js').MapRenderer
   * }} options
   */
  constructor({ leftStageEl, diceStageEl, spawnFlashEl, deathCutinEl = null, mapRenderer }) {
    this.leftStageEl = leftStageEl;
    this.diceStageEl = diceStageEl;
    this.spawnFlashEl = spawnFlashEl;
    this.deathCutinEl = deathCutinEl;
    this.mapRenderer = mapRenderer;

    /** Pure presentation speed & animation queue */
    this.speedMultiplier = 1; // 1 or 2
    this._queue = Promise.resolve();
    this._activeSkipFn = null;
    this._diceTimer = null;
    this._deathTimer = null;
  }

  setSpeedMultiplier(mult) {
    this.speedMultiplier = mult === 2 ? 2 : 1;
    this.mapRenderer.setSlideDurationMs(this.getSlideMs());
  }

  getSlideMs() {
    return this.speedMultiplier === 2 ? 140 : 280;
  }

  getSpawnFlashMs() {
    return this.speedMultiplier === 2 ? 500 : 1000;
  }

  getDiceHoldMs() {
    return this.speedMultiplier === 2 ? 950 : 1650;
  }

  getDeathCutinMs() {
    return this.speedMultiplier === 2 ? 900 : 1800;
  }

  /**
   * Enqueue an async presentation task so sliding, dice, Molotov, and spawn cards play in order.
   * @param {() => Promise<void>} taskFn
   */
  enqueue(taskFn) {
    this._queue = this._queue
      .then(() => taskFn())
      .catch(() => {
        // Presentation errors must never stall the animation queue
      });
    return this._queue;
  }

  skipCurrentOverlay() {
    if (typeof this._activeSkipFn === 'function') {
      const fn = this._activeSkipFn;
      this._activeSkipFn = null;
      fn();
    }
  }

  clearAll() {
    this.skipCurrentOverlay();
    if (this._diceTimer) {
      window.clearTimeout(this._diceTimer);
      this._diceTimer = null;
    }
    if (this._deathTimer) {
      window.clearTimeout(this._deathTimer);
      this._deathTimer = null;
    }
    this.diceStageEl.hidden = true;
    this.diceStageEl.innerHTML = '';
    this.spawnFlashEl.hidden = true;
    this.spawnFlashEl.innerHTML = '';
    if (this.deathCutinEl) {
      this.deathCutinEl.hidden = true;
      this.deathCutinEl.innerHTML = '';
    }
  }

  triggerScreenShake() {
    this.leftStageEl.classList.remove('is-shaking');
    void this.leftStageEl.offsetWidth;
    this.leftStageEl.classList.add('is-shaking');
    window.setTimeout(() => {
      this.leftStageEl.classList.remove('is-shaking');
    }, 320);
  }

  /**
   * Floating text popup anchored on a board zone center (e.g., "HIT!", "MISS", "+2 Runner").
   */
  spawnZonePopText(zoneId, text, variant = 'hit', snapMeta = null) {
    const geom = snapMeta?.zone_geometry?.[zoneId] || this.mapRenderer.getLastSnapMeta()?.zone_geometry?.[zoneId];
    const vfxLayer = this.mapRenderer.getVfxLayer();
    if (!geom || !vfxLayer) return;

    const pop = el('div', `vfx-zone-pop variant-${variant}`, text);
    pop.style.left = `${geom.world_center[0] * TILE_PX}px`;
    pop.style.top = `${geom.world_center[1] * TILE_PX - 18}px`;
    vfxLayer.appendChild(pop);
    window.setTimeout(() => pop.remove(), 1100);
  }

  /**
   * Pulse a dramatic red/orange ground ring on a target zone (spawns, reveals, attacks).
   */
  playZonePulse(zoneId, variant = 'spawn', snapMeta = null) {
    const geom = snapMeta?.zone_geometry?.[zoneId] || this.mapRenderer.getLastSnapMeta()?.zone_geometry?.[zoneId];
    const vfxLayer = this.mapRenderer.getVfxLayer();
    if (!geom || !vfxLayer) return;

    const ring = el('div', `vfx-zone-pulse variant-${variant}`);
    ring.style.left = `${geom.world_center[0] * TILE_PX}px`;
    ring.style.top = `${geom.world_center[1] * TILE_PX}px`;
    vfxLayer.appendChild(ring);
    window.setTimeout(() => ring.remove(), 1050);
  }

  /**
   * Section 3.3: Center 2-Bounce Dice Stage (`#dice-stage`) dropping exact `rolls.length` dice.
   */
  showDiceRoll(payload, snapMeta = null) {
    return this.enqueue(
      () =>
        new Promise((resolve) => {
          const rolls = Array.isArray(payload?.rolls) ? payload.rolls : [];
          if (rolls.length === 0) {
            resolve();
            return;
          }

          const rollBonus = Number(payload.roll_bonus || 0);
          const accuracy = Number(payload.accuracy || 4);
          const hits = Number(payload.hits ?? 0);
          const weaponNames = Array.isArray(payload.weapon_ids)
            ? payload.weapon_ids.map((id) => String(id).replace(/_/g, ' ')).join(' + ')
            : payload.mode === 'car_attack'
              ? 'Car Attack'
              : 'Combat';

          this.diceStageEl.innerHTML = '';
          this.diceStageEl.hidden = false;
          this.diceStageEl.classList.remove('is-fading');

          const card = el('div', 'dice-stage-card');
          const header = el('div', 'dice-stage-header');
          header.append(
            el('span', 'dice-weapon-label', weaponNames.toUpperCase()),
            el(
              'span',
              `dice-summary-pill ${hits > 0 ? 'is-hit' : 'is-miss'}`,
              `${hits}/${rolls.length} HIT (${accuracy}+${rollBonus > 0 ? ` · +${rollBonus}` : ''})`
            )
          );
          card.appendChild(header);

          const tray = el('div', 'dice-tray');
          rolls.forEach((rawVal, idx) => {
            const val = Math.min(6, Math.max(1, Number(rawVal) || 1));
            const effective = Math.min(6, val + rollBonus);
            const isHit = effective >= accuracy;

            const dieWrap = el('div', `die-wrapper ${isHit ? 'is-hit' : 'is-miss'}`);
            dieWrap.style.animationDelay = `${idx * 55}ms`;
            dieWrap.dataset.dieValue = String(val);
            dieWrap.dataset.dieResult = isHit ? 'HIT' : 'MISS';

            const dieFace = el('div', 'die-face');
            const activePips = new Set(PIP_LAYOUTS[val] || [4]);
            for (let cell = 0; cell < 9; cell++) {
              dieFace.appendChild(el('span', activePips.has(cell) ? 'die-pip is-on' : 'die-pip'));
            }

            const tag = el('span', `die-outcome-tag ${isHit ? 'tag-hit' : 'tag-miss'}`, isHit ? 'HIT' : 'MISS');
            dieWrap.append(dieFace, tag);
            tray.appendChild(dieWrap);
          });

          card.appendChild(tray);
          card.appendChild(el('div', 'dice-skip-hint', '點擊跳過 / Tap to continue'));
          this.diceStageEl.appendChild(card);

          if (payload.zone_id) {
            this.playZonePulse(payload.zone_id, hits > 0 ? 'combat-hit' : 'combat-miss', snapMeta);
            this.spawnZonePopText(
              payload.zone_id,
              hits > 0 ? `💥 ${hits} HIT!` : 'MISS',
              hits > 0 ? 'hit' : 'miss',
              snapMeta
            );
          }
          if (hits > 0) {
            this.triggerScreenShake();
          }

          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            if (this._diceTimer) {
              window.clearTimeout(this._diceTimer);
              this._diceTimer = null;
            }
            this._activeSkipFn = null;
            this.diceStageEl.classList.add('is-fading');
            window.setTimeout(() => {
              this.diceStageEl.hidden = true;
              this.diceStageEl.classList.remove('is-fading');
              resolve();
            }, 180);
          };

          this._activeSkipFn = finish;
          card.addEventListener('click', finish, { once: true });
          this._diceTimer = window.setTimeout(finish, this.getDiceHoldMs());
        })
    );
  }

  /**
   * Section 3.3: Dedicated Molotov Explosion VFX (no dice stage; auto-kill).
   */
  playMolotovExplosion(zoneId, killsCount = 0, snapMeta = null) {
    return this.enqueue(
      () =>
        new Promise((resolve) => {
          const geom =
            snapMeta?.zone_geometry?.[zoneId] ||
            this.mapRenderer.getLastSnapMeta()?.zone_geometry?.[zoneId];
          const vfxLayer = this.mapRenderer.getVfxLayer();

          this.triggerScreenShake();
          if (geom && vfxLayer) {
            const x = geom.world_center[0] * TILE_PX;
            const y = geom.world_center[1] * TILE_PX;
            const blast = el('div', 'vfx-molotov-blast');
            blast.style.left = `${x}px`;
            blast.style.top = `${y}px`;
            blast.append(
              el('div', 'molotov-core'),
              el('div', 'molotov-shockwave'),
              el('div', 'molotov-embers')
            );
            vfxLayer.appendChild(blast);
            this.spawnZonePopText(
              zoneId,
              `🔥 MOLOTOV! (${killsCount} KILLED)`,
              'molotov',
              snapMeta
            );
            window.setTimeout(() => {
              blast.remove();
              resolve();
            }, this.speedMultiplier === 2 ? 550 : 950);
          } else {
            resolve();
          }
        })
    );
  }

  /**
   * Section 3.4 & Bug Fix #4: Fast-Flash Floating Spawn Card (upper-left of #left-stage).
   * Auto-advances on ordinary spawns (~1.0s at 1x, ~0.5s at 2x; click skips).
   * Pauses with explicit Confirm button ONLY on major crises:
   * Abomination, Extra Activation, Manhole (consolidated multi-zone), or Aaahh!! interrupt.
   *
   * @param {{
   *   card?: object | null,
   *   cardId?: number | string | null,
   *   dangerLevel?: string,
   *   zoneId?: string | null,
   *   manholeZones?: Array<{ zoneId: string, zombieType: string, count: number }> | null,
   *   popText?: string | null,
   *   isCrisis?: boolean,
   *   crisisLabel?: string | null,
   *   isAaahh?: boolean,
   *   onConfirm?: (() => void) | null,
   *   snapMeta?: object | null
   * }} opts
   */
  showSpawnFlashCard(opts) {
    return this.enqueue(
      () =>
        new Promise((resolve) => {
          const {
            card = null,
            cardId = null,
            dangerLevel = 'BLUE',
            zoneId = null,
            manholeZones = null,
            popText = null,
            isCrisis = false,
            crisisLabel = null,
            isAaahh = false,
            onConfirm = null,
            snapMeta = null,
          } = opts;

          const activeTier = String(dangerLevel || 'BLUE').toLowerCase();
          const hasManholeList = Array.isArray(manholeZones) && manholeZones.length > 0;
          const effectiveCrisis = Boolean(isCrisis || hasManholeList);

          if (hasManholeList) {
            const firstZone = manholeZones[0]?.zoneId;
            if (firstZone) this.mapRenderer.panToZone(firstZone);
            for (const entry of manholeZones) {
              if (!entry.zoneId) continue;
              this.playZonePulse(entry.zoneId, 'crisis', snapMeta);
              this.spawnZonePopText(
                entry.zoneId,
                `+${entry.count} ${String(entry.zombieType || 'walker').toUpperCase()}`,
                'crisis',
                snapMeta
              );
            }
          } else if (zoneId) {
            this.mapRenderer.panToZone(zoneId);
            this.playZonePulse(zoneId, effectiveCrisis ? 'crisis' : 'spawn', snapMeta);
            if (popText) {
              this.spawnZonePopText(zoneId, popText, effectiveCrisis ? 'crisis' : 'spawn', snapMeta);
            }
          }

          this.spawnFlashEl.innerHTML = '';
          this.spawnFlashEl.hidden = false;

          const box = el(
            'div',
            `spawn-flash-card${effectiveCrisis ? ' is-crisis' : ''}${isAaahh ? ' is-aaahh' : ''}`
          );
          box.dataset.cardId = String(cardId ?? card?.id ?? (isAaahh ? 'aaahh' : 'spawn'));
          box.dataset.activeTier = activeTier;

          const top = el('div', 'spawn-flash-header');
          const title = isAaahh
            ? '😱 AAAHH!! 伏擊卡'
            : crisisLabel
              ? `⚠ ${crisisLabel}`
              : `🧟 喪屍卡 #${card?.id ?? cardId ?? '?'}`;
          top.append(
            el('span', 'spawn-flash-title', title),
            el('span', `danger-badge danger-${activeTier}`, activeTier.toUpperCase())
          );
          box.appendChild(top);

          if (hasManholeList) {
            const totalSpawned = manholeZones.reduce((acc, m) => acc + (Number(m.count) || 0), 0);
            box.appendChild(
              el(
                'div',
                'spawn-flash-zone',
                `下水道爆發：${manholeZones.length} 個區域 · 共 +${totalSpawned} 隻`
              )
            );
            const mhList = el('ul', 'spawn-manhole-list');
            for (const m of manholeZones) {
              const li = el('li', 'spawn-manhole-item');
              li.append(
                el('span', 'mh-zone-id', m.zoneId),
                el('span', 'mh-zone-count', `+${m.count} ${String(m.zombieType || 'walker').toUpperCase()}`)
              );
              mhList.appendChild(li);
            }
            box.appendChild(mhList);
          } else if (zoneId) {
            box.appendChild(el('div', 'spawn-flash-zone', `目標區域: ${zoneId}`));
          }

          if (isAaahh) {
            const aaahhBody = el('div', 'spawn-aaahh-body');
            const img = el('img', 'spawn-aaahh-img');
            img.alt = 'Aaahh!!';
            applyImageAsset(img, AssetRegistry.getEquipmentAsset('aaahh', 'Aaahh!!'));
            aaahhBody.append(
              img,
              el('div', 'spawn-aaahh-text', popText || '搜索區立即出現 1 隻行屍！')
            );
            box.appendChild(aaahhBody);
          } else if (card && card.levels) {
            const table = el('div', 'spawn-tier-list');
            for (const tier of TIER_ORDER) {
              const row = el(
                'div',
                `spawn-tier-row tier-${tier}${tier === activeTier ? ' is-active-tier' : ''}`
              );
              row.append(
                el('span', 'tier-name', TIER_LABELS[tier]),
                el('span', 'tier-desc', formatSpawnTierEntry(card.levels[tier], card.category))
              );
              table.appendChild(row);
            }
            box.appendChild(table);
          } else if (popText && !hasManholeList) {
            box.appendChild(el('div', 'spawn-simple-note', popText));
          }

          let finished = false;
          let timerId = null;
          const finish = () => {
            if (finished) return;
            finished = true;
            if (timerId) window.clearTimeout(timerId);
            this._activeSkipFn = null;
            this.spawnFlashEl.hidden = true;
            if (typeof onConfirm === 'function') {
              onConfirm();
            }
            resolve();
          };

          if (effectiveCrisis || isAaahh) {
            const confirmBtn = el('button', 'btn-spawn-confirm', '確認 / Confirm');
            confirmBtn.type = 'button';
            confirmBtn.id = 'btn-spawn-flash-confirm';
            confirmBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              finish();
            });
            box.appendChild(confirmBtn);
            this._activeSkipFn = finish;
          } else {
            box.appendChild(el('div', 'spawn-skip-hint', '自動推進中 · 點擊跳過'));
            box.addEventListener('click', finish, { once: true });
            this._activeSkipFn = finish;
            timerId = window.setTimeout(finish, this.getSpawnFlashMs());
          }

          this.spawnFlashEl.appendChild(box);
        })
    );
  }

  /**
   * Section 3.2: Mid-Game Survivor Death Grayscale Cut-In.
   * Displays centered large survivor portrait transitioning smoothly from full color
   * to `filter: grayscale(1)` (~1.8s at 1x, ~0.9s at 2x, tap to dismiss).
   *
   * @param {object} survivor
   * @param {string} [reason]
   */
  showDeathCutin(survivor, reason = '') {
    if (!this.deathCutinEl || !survivor) return Promise.resolve();

    return this.enqueue(
      () =>
        new Promise((resolve) => {
          const durationMs = this.getDeathCutinMs();
          const grayMs = Math.max(380, Math.round(durationMs * 0.65));

          this.deathCutinEl.innerHTML = '';
          this.deathCutinEl.hidden = false;
          this.deathCutinEl.classList.remove('is-fading');
          this.deathCutinEl.style.setProperty('--death-gray-ms', `${grayMs}ms`);

          const card = el('div', 'death-cutin-card');
          card.dataset.survivorId = survivor.id;

          card.appendChild(el('div', 'death-cutin-kicker', '☠ SURVIVOR FALLEN · 倖存者陣亡'));

          const portraitWrap = el('div', 'death-cutin-portrait-wrap');
          const img = el('img', 'death-cutin-img');
          img.alt = survivor.name;
          applyImageAsset(img, AssetRegistry.getSurvivorPortraitAsset(survivor));
          portraitWrap.appendChild(img);
          card.appendChild(portraitWrap);

          card.appendChild(el('div', 'death-cutin-name', survivor.name));
          card.appendChild(
            el(
              'div',
              'death-cutin-reason',
              reason ? `${survivor.role || 'Survivor'} · ${reason}` : `${survivor.role || 'Survivor'} 已陣亡`
            )
          );
          card.appendChild(el('div', 'death-cutin-hint', '點擊繼續 / Tap to dismiss'));

          this.deathCutinEl.appendChild(card);
          this.triggerScreenShake();

          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            if (this._deathTimer) {
              window.clearTimeout(this._deathTimer);
              this._deathTimer = null;
            }
            this._activeSkipFn = null;
            this.deathCutinEl.classList.add('is-fading');
            window.setTimeout(() => {
              this.deathCutinEl.hidden = true;
              this.deathCutinEl.classList.remove('is-fading');
              this.deathCutinEl.innerHTML = '';
              resolve();
            }, 220);
          };

          this._activeSkipFn = finish;
          this.deathCutinEl.addEventListener('click', finish, { once: true });
          this._deathTimer = window.setTimeout(finish, durationMs);
        })
    );
  }
}
