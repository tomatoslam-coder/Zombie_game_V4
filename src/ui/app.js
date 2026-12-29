/**
 * Zombicide V4 — M2B-2 Main Application Controller (Strictly Dumb UI)
 *
 * Enforces DUMB UI LAW & SEALED CORE boundary:
 * - Zero game state stored in UI module scope (holds ONLY pure presentation /
 *   wizard / viewport / targeting-mode / animation-queue state).
 * - Boots validated Season 1 datasets via `loadAllFromBrowser('./data')`.
 * - Instantiates fresh `GameEngine` instances on New Game / Restart / Title.
 * - Subscribes reactively to every registered EventBus event via `engine.on(...)`.
 * - Mutates state ONLY via public `GameEngine` intent methods.
 * - Surfaces raw core exceptions & deferred M2B-3 PENDING_INPUT prompts loudly.
 */

import { ENGINE_ACTIONS, GameEngine } from '../core/GameEngine.js';
import { AssetRegistry, applyImageAsset } from './AssetRegistry.js';
import { loadAllFromBrowser } from './BrowserDataLoader.js';
import { MapRenderer } from './MapRenderer.js';
import { ModalController } from './ModalController.js';
import {
  formatEquipmentStats,
  lookupEquipmentDef,
  renderSidebar,
} from './SidebarRenderer.js';
import { SaveManager } from './SaveManager.js';
import { VfxController } from './VfxController.js';

const MAX_LOG_ENTRIES = 120;
const SVG_NS = 'http://www.w3.org/2000/svg';

// ---- DOM Elements ----
const globalBannerEl = document.getElementById('global-banner');
const globalBannerTextEl = document.getElementById('global-banner-text');
const btnBannerDismiss = document.getElementById('btn-banner-dismiss');

const screenTitleEl = document.getElementById('screen-title');
const screenWizardEl = document.getElementById('screen-wizard');
const screenMatchEl = document.getElementById('screen-match');

const btnNewGame = document.getElementById('btn-new-game');
const btnLoadGame = document.getElementById('btn-load-game');
const btnLoadGameHint = document.getElementById('btn-load-game-hint');
const titleBootStatusEl = document.getElementById('title-boot-status');

const wizardStepperEl = document.getElementById('wizard-stepper');
const wizardBodyEl = document.getElementById('wizard-body');
const wizardFooterHintEl = document.getElementById('wizard-footer-hint');
const btnWizardCancel = document.getElementById('btn-wizard-cancel');
const btnWizardBack = document.getElementById('btn-wizard-back');
const btnWizardRandom = document.getElementById('btn-wizard-random');
const btnWizardNext = document.getElementById('btn-wizard-next');
const btnWizardStart = document.getElementById('btn-wizard-start');

const leftStageEl = document.getElementById('left-stage');
const boardWorldEl = document.getElementById('board-world');
const tilesLayerEl = document.getElementById('tiles-layer');
const boardOverlayEl = document.getElementById('board-overlay');

const btnCamReset = document.getElementById('btn-cam-reset');
const btnCamZoomOut = document.getElementById('btn-cam-zoom-out');
const btnCamZoomIn = document.getElementById('btn-cam-zoom-in');
const btnCamRotL = document.getElementById('btn-cam-rot-l');
const btnCamRotR = document.getElementById('btn-cam-rot-r');
const btnCamTilt = document.getElementById('btn-cam-tilt');
const camZoomReadoutEl = document.getElementById('cam-zoom-readout');

const btnToggleLog = document.getElementById('btn-toggle-log');
const btnCloseLog = document.getElementById('btn-close-log');
const actionLogDrawerEl = document.getElementById('action-log-drawer');
const actionLogListEl = document.getElementById('action-log-list');

const btnToggleSystem = document.getElementById('btn-toggle-system');
const btnCloseSystem = document.getElementById('btn-close-system');
const systemMenuBackdropEl = document.getElementById('system-menu-backdrop');
const btnSysSaveNow = document.getElementById('btn-sys-save-now');
const btnSysExportSave = document.getElementById('btn-sys-export-save');
const btnSysImportSave = document.getElementById('btn-sys-import-save');
const inputImportSave = document.getElementById('input-import-save');
const btnSysSpeed = document.getElementById('btn-sys-speed');
const btnSysRestart = document.getElementById('btn-sys-restart');
const btnSysTitle = document.getElementById('btn-sys-title');

const radialMenuEl = document.getElementById('radial-menu');
const vehiclePopoverEl = document.getElementById('vehicle-popover');
const moreSubmenuEl = document.getElementById('more-submenu');
const combatBarEl = document.getElementById('combat-bar');
const buildingOrderBarEl = document.getElementById('building-order-bar');
const spawnFlashSlotEl = document.getElementById('spawn-flash-slot');
const diceStageEl = document.getElementById('dice-stage');
const deathCutinEl = document.getElementById('death-cutin');
const charIdOverlayEl = document.getElementById('char-id-overlay');
const gameOverOverlayEl = document.getElementById('game-over-overlay');

const modalBackdropEl = document.getElementById('modal-backdrop');
const modalContainerEl = document.getElementById('modal-container');

const sidebarScrollBodyEl = document.getElementById('sidebar-scroll-body');
const sidebarPinnedFooterEl = document.getElementById('sidebar-pinned-footer');

/** Pure presentation/viewport/targeting UI state (ZERO core game state) */
const uiState = {
  screen: 'title', // 'title' | 'wizard' | 'match'
  wizardStep: 1,
  selectedMissionId: '00',
  selectedSurvivorCount: 4,
  selectedSurvivorIds: [],
  lastLaunchedMissionId: '00',
  lastLaunchedSurvivorIds: [],
  inspectedSurvivorId: null,
  logDrawerOpen: false,
  systemMenuOpen: false,
  speedMode: '1x',
  logEntries: [],

  // Transient interactive UI modes (presentation only)
  mode: 'idle', // 'idle' | 'move' | 'drive' | 'door' | 'lock_door' | 'combat' | 'building_order'
  radialOpenFor: null,
  radialAnchor: { x: 0, y: 0 },
  combatSelectedSlots: [],
  combatMode: null, // 'melee' | 'ranged' | 'molotov'
  buildingOrderRooms: [],
  buildingOrderPicked: [],

  // Ephemeral UI hints synced directly from core action return payloads (cleared on next action/turn)
  freeReorganizeForSurvivorId: null,
  lastSearchDrawnCards: [],
  lastCombatRoll: null, // { survivorId, totalDice, accuracy, rollBonus, weaponIds, zoneId }

  // Ephemeral EventBus presentation buffers
  pendingDrawnCardId: null,
  activeManholeBatch: null, // { cardId, card, dangerLevel, zones: [], snapMeta, scheduled }
  currentCarDriveStepIndex: 0,
  pendingCarAttackSteps: new Map(), // stepIndex (0, 1, 2) -> payload
  sessionKills: 0,
  lastGameOverPayload: null,
};

let validatedGameData = null;
let engine = null;
let unsubscribers = [];
let catalogs = { equipment: null, skills: null };
let mapRenderer = null;
let vfxController = null;
let modalController = null;

function el(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = String(text);
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function survivorHasSkill(survivor, names) {
  const list = (survivor?.unlocked_skills || []).map((s) => String(s).toLowerCase());
  return names.some((n) => list.includes(String(n).toLowerCase()));
}

function tryLockLandscape() {
  try {
    if (screen.orientation && typeof screen.orientation.lock === 'function') {
      screen.orientation.lock('landscape').catch(() => {});
    }
  } catch {
    // ignore in desktop browsers
  }
}

// ---- Loud Non-Blocking Banner ----
function showBanner(message, { isPending = false } = {}) {
  globalBannerTextEl.textContent = String(message);
  globalBannerEl.classList.toggle('is-pending', Boolean(isPending));
  globalBannerEl.hidden = false;
}

function clearBanner() {
  globalBannerTextEl.textContent = '';
  globalBannerEl.classList.remove('is-pending');
  globalBannerEl.hidden = true;
}

function clampPopoverPosition(clientX, clientY, width = 260, height = 240) {
  const stageRect = leftStageEl.getBoundingClientRect();
  const relX = clientX - stageRect.left;
  const relY = clientY - stageRect.top;
  const x = Math.min(Math.max(12, relX), Math.max(12, stageRect.width - width - 12));
  const y = Math.min(Math.max(54, relY), Math.max(54, stageRect.height - height - 12));
  return { x, y };
}

function closeAllPopovers({ keepCombat = false, keepBuildingOrder = false } = {}) {
  radialMenuEl.hidden = true;
  radialMenuEl.innerHTML = '';
  uiState.radialOpenFor = null;

  vehiclePopoverEl.hidden = true;
  vehiclePopoverEl.innerHTML = '';

  moreSubmenuEl.hidden = true;
  moreSubmenuEl.innerHTML = '';

  if (!keepCombat) {
    combatBarEl.hidden = true;
    combatBarEl.innerHTML = '';
    uiState.combatSelectedSlots = [];
    uiState.combatMode = null;
  }

  if (!keepBuildingOrder) {
    buildingOrderBarEl.hidden = true;
    buildingOrderBarEl.innerHTML = '';
    uiState.buildingOrderRooms = [];
    uiState.buildingOrderPicked = [];
  }

  if (!keepCombat && !keepBuildingOrder) {
    uiState.mode = 'idle';
  }
}

// ---- Action Log Presentation ----
function appendLog(eventName, payload) {
  const time = new Date().toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  let detail = '';
  if (payload && typeof payload === 'object') {
    const keys = Object.keys(payload).slice(0, 3);
    detail = keys
      .map((k) => {
        const v = payload[k];
        if (v === null || v === undefined) return `${k}=null`;
        if (typeof v === 'object') return `${k}={...}`;
        return `${k}=${String(v)}`;
      })
      .join(', ');
  }
  uiState.logEntries.push(`[${time}] ${eventName}${detail ? ` (${detail})` : ''}`);
  if (uiState.logEntries.length > MAX_LOG_ENTRIES) {
    uiState.logEntries.shift();
  }
  if (uiState.logDrawerOpen) renderActionLog();
}

function renderActionLog() {
  actionLogListEl.innerHTML = '';
  for (const line of uiState.logEntries) {
    actionLogListEl.appendChild(el('li', '', line));
  }
  actionLogListEl.scrollTop = actionLogListEl.scrollHeight;
}

function flushActiveManholeBatch() {
  const batch = uiState.activeManholeBatch;
  if (!batch) return;
  uiState.activeManholeBatch = null;
  uiState.pendingDrawnCardId = null;
  if (batch.zones.length === 0) return;

  vfxController.showSpawnFlashCard({
    card: batch.card,
    cardId: batch.cardId,
    dangerLevel: batch.dangerLevel,
    manholeZones: batch.zones,
    isCrisis: true,
    crisisLabel: '下水道湧出！MANHOLE SPAWN!',
    snapMeta: batch.snapMeta,
  });
}

// ---- EventBus -> Sliding Animations, Dice VFX, Spawn Cards, Death & Game Over ----
function handleCoreEventForVfx(eventName, payload) {
  if (!engine || uiState.screen !== 'match') return;
  const snap = engine.getSnapshot();

  if (eventName === 'survivor:activation_started' || eventName === 'survivor:activation_ended') {
    uiState.freeReorganizeForSurvivorId = null;
    uiState.lastSearchDrawnCards = [];
    uiState.lastCombatRoll = null;
  }

  if (eventName === 'combat:zombie_killed') {
    uiState.sessionKills += 1;
    return;
  }

  if (eventName === 'survivor:died') {
    // Section 3.2: Mid-game survivor death grayscale cut-in (when at least 1 survivor remains alive)
    if (Number(payload?.alive_remaining ?? 0) > 0) {
      const fallen = (snap.survivors || []).find((s) => s.id === payload?.survivor_id);
      if (fallen) {
        vfxController.showDeathCutin(fallen, payload?.reason || '');
      }
    }
    return;
  }

  if (eventName === 'game:over') {
    uiState.lastGameOverPayload = payload || {
      outcome: snap.game_over_reason === 'MISSION_VICTORY' ? 'WIN' : 'LOSS',
      reason: snap.game_over_reason,
      turn_number: snap.turn_number,
    };
    renderGameOverOverlay(snap);
    return;
  }

  if (eventName === 'action:survivor_moved' && Array.isArray(payload?.path_traversed)) {
    const fullPath = [payload.from_zone, ...payload.path_traversed].filter(Boolean);
    if (fullPath.length >= 2) {
      vfxController.enqueue(async () => {
        await mapRenderer.animateEntityPath(
          'survivor',
          payload.survivor_id,
          fullPath,
          snap,
          vfxController.getSlideMs()
        );
        renderActiveMatch();
      });
    }
  } else if (eventName === 'action:car_zone_entered') {
    // Bug Fix #5: track exact integer step_index (0, 1, 2) for round-trip A -> B -> A car drives
    uiState.currentCarDriveStepIndex = Number.isInteger(payload?.step_index)
      ? payload.step_index
      : 0;
  } else if (eventName === 'combat:car_attack_resolved' && payload?.zone_id) {
    const stepIdx = Number.isInteger(payload.step_index)
      ? payload.step_index
      : uiState.currentCarDriveStepIndex;
    uiState.pendingCarAttackSteps.set(stepIdx, payload);
  } else if (eventName === 'action:car_driven' && Array.isArray(payload?.zones_step_by_step)) {
    const steps = payload.zones_step_by_step;
    const carAttacks = new Map(uiState.pendingCarAttackSteps);
    uiState.pendingCarAttackSteps.clear();
    uiState.currentCarDriveStepIndex = 0;
    vfxController.enqueue(async () => {
      await mapRenderer.animateEntityPath(
        'car',
        payload.car_id,
        steps,
        snap,
        vfxController.getSlideMs(),
        async (stepZone, stepIdx) => {
          const atk = carAttacks.get(stepIdx);
          if (atk && Array.isArray(atk.rolls) && atk.rolls.length > 0) {
            vfxController.playZonePulse(stepZone, 'combat-hit', snap.mission_meta);
            vfxController.spawnZonePopText(
              stepZone,
              `🚗 ${atk.hits}/${atk.rolls.length} HIT`,
              atk.hits > 0 ? 'hit' : 'miss',
              snap.mission_meta
            );
            await new Promise((r) => window.setTimeout(r, vfxController.getSlideMs()));
          }
        }
      );
      renderActiveMatch();
    });
  } else if (eventName === 'zombie:moved' && payload?.from_zone && payload?.to_zone) {
    // Bug #5: Suppress destination standee until slide animation completes (eliminates teleport-then-ghost glitch)
    const movingZombieId = payload.zombie_id || null;
    if (movingZombieId && mapRenderer) {
      mapRenderer.suppressZombieVisual(movingZombieId);
    }
    vfxController.enqueue(async () => {
      try {
        await mapRenderer.animateZombieSlideGhost(
          payload.from_zone,
          payload.to_zone,
          payload.zombie_type || 'walker',
          snap,
          vfxController.getSlideMs()
        );
      } finally {
        if (movingZombieId && mapRenderer) {
          mapRenderer.unsuppressZombieVisual(movingZombieId);
        }
        renderActiveMatch();
      }
    });
  } else if (eventName === 'zombie:split' && Array.isArray(payload?.branches)) {
    const branchZones = payload.branches.map((b) => b.zone_id).filter(Boolean);
    vfxController.enqueue(() =>
      mapRenderer.animateSplitGhosts(
        payload.from_zone,
        payload.zombie_type || 'walker',
        branchZones,
        snap,
        vfxController.getSlideMs()
      )
    );
  } else if (eventName === 'combat:dice_rolled') {
    // Bug Fix #7: Track real total_dice & combat metadata for SKILL_REROLL replay
    if (Array.isArray(payload?.rolls) && payload.rolls.length > 0) {
      uiState.lastCombatRoll = {
        survivorId: payload.survivor_id || snap.active_survivor_id,
        totalDice: payload.rolls.length,
        accuracy: Number(payload.accuracy || 4),
        rollBonus: Number(payload.roll_bonus || 0),
        weaponIds: Array.isArray(payload.weapon_ids) ? [...payload.weapon_ids] : [],
        zoneId: payload.zone_id || null,
      };
    }
    vfxController.showDiceRoll(payload, snap.mission_meta);
  } else if (eventName === 'combat:molotov_detonated') {
    vfxController.playMolotovExplosion(
      payload.target_zone_id,
      payload.kills?.length || 0,
      snap.mission_meta
    );
  } else if (eventName === 'zombie:card_drawn') {
    if (uiState.activeManholeBatch) {
      flushActiveManholeBatch();
    }
    uiState.pendingDrawnCardId = payload?.card_id ?? null;
    const card = validatedGameData?.spawn?.cardsById?.get(uiState.pendingDrawnCardId) || null;
    const tierKey = String(snap.team_max_danger_level || 'BLUE').toLowerCase();
    const entry = card?.levels?.[tierKey] || null;
    if (card?.category === 'manhole' && entry?.type !== 'none') {
      // Bug Fix #4: Preserve Manhole card metadata across all manhole zones from this draw
      uiState.activeManholeBatch = {
        cardId: card.id,
        card,
        dangerLevel: snap.team_max_danger_level,
        zones: [],
        snapMeta: snap.mission_meta,
        scheduled: false,
      };
    } else if (card && entry?.type === 'none') {
      vfxController.showSpawnFlashCard({
        card,
        cardId: card.id,
        dangerLevel: snap.team_max_danger_level,
        zoneId: null,
        popText: '無喪屍生成',
        isCrisis: false,
        snapMeta: snap.mission_meta,
      });
      uiState.pendingDrawnCardId = null;
    }
  } else if (eventName === 'zombie:spawned') {
    const cardId = uiState.pendingDrawnCardId;
    const card = cardId !== null ? validatedGameData?.spawn?.cardsById?.get(cardId) || null : null;
    const isEscort = String(payload?.reason || '').includes('FATTY_ESCORTS');
    if (isEscort) {
      if (payload?.zone_id && payload.spawned_ids?.length > 0) {
        vfxController.spawnZonePopText(
          payload.zone_id,
          `+${payload.spawned_ids.length}W 護衛`,
          'spawn',
          snap.mission_meta
        );
      }
      return;
    }

    const zType = String(payload?.zombie_type || 'walker').toLowerCase();
    const count = payload?.spawned_ids?.length ?? payload?.requested ?? 0;
    const isManhole =
      card?.category === 'manhole' ||
      String(payload?.reason || '').includes('MANHOLE') ||
      Boolean(uiState.activeManholeBatch);

    if (isManhole) {
      // Bug Fix #4: Consolidate all MANHOLE_SPAWN zones from the same draw into ONE crisis card
      if (!uiState.activeManholeBatch) {
        uiState.activeManholeBatch = {
          cardId,
          card,
          dangerLevel: snap.team_max_danger_level,
          zones: [],
          snapMeta: snap.mission_meta,
          scheduled: false,
        };
      }
      uiState.activeManholeBatch.zones.push({
        zoneId: payload?.zone_id || '?',
        zombieType: zType,
        count,
      });
      if (!uiState.activeManholeBatch.scheduled) {
        uiState.activeManholeBatch.scheduled = true;
        queueMicrotask(() => flushActiveManholeBatch());
      }
      return;
    }

    uiState.pendingDrawnCardId = null;
    const isAbomination = zType === 'abomination';
    const isCrisis = isAbomination;
    const crisisLabel = isAbomination ? '憎惡降臨！ABOMINATION!' : null;
    const popLabel =
      zType === 'fatty'
        ? `+${count} Fatty (+${count * 2}W)`
        : `+${count} ${zType.toUpperCase()}`;

    vfxController.showSpawnFlashCard({
      card,
      cardId,
      dangerLevel: snap.team_max_danger_level,
      zoneId: payload?.zone_id || null,
      popText: popLabel,
      isCrisis,
      crisisLabel,
      snapMeta: snap.mission_meta,
    });
  } else if (eventName === 'zombie:extra_activation_triggered') {
    if (uiState.activeManholeBatch) {
      flushActiveManholeBatch();
    }
    const cardId = uiState.pendingDrawnCardId;
    const card = cardId !== null ? validatedGameData?.spawn?.cardsById?.get(cardId) || null : null;
    uiState.pendingDrawnCardId = null;
    const zType = String(payload?.zombie_type || 'walker').toUpperCase();
    vfxController.showSpawnFlashCard({
      card,
      cardId,
      dangerLevel: snap.team_max_danger_level,
      zoneId: null,
      popText: `⚡ 所有 ${zType} 額外行動！(${payload?.reason || 'EXTRA ACTIVATION'})`,
      isCrisis: true,
      crisisLabel: `額外行動 / EXTRA ACTIVATION (${zType})`,
      snapMeta: snap.mission_meta,
    });
  }
}

// ---- Engine Lifecycle ----
function createFreshEngine() {
  for (const unsub of unsubscribers) {
    try {
      unsub();
    } catch {
      // ignore cleanup errors
    }
  }
  unsubscribers = [];

  if (engine) {
    engine.destroy();
  }
  if (vfxController) {
    vfxController.clearAll();
  }
  if (mapRenderer && typeof mapRenderer.clearSuppressedZombies === 'function') {
    mapRenderer.clearSuppressedZombies();
  }
  if (modalController) {
    modalController.close(true);
  }
  if (charIdOverlayEl) {
    charIdOverlayEl.hidden = true;
    charIdOverlayEl.innerHTML = '';
  }
  if (gameOverOverlayEl) {
    gameOverOverlayEl.hidden = true;
    gameOverOverlayEl.innerHTML = '';
  }

  engine = new GameEngine({ gameData: validatedGameData });
  window.__ZOMBICIDE_ENGINE__ = engine;

  catalogs = {
    equipment: engine.getEquipmentCatalog(),
    skills: engine.getSkillCatalog(),
  };

  uiState.freeReorganizeForSurvivorId = null;
  uiState.lastSearchDrawnCards = [];
  uiState.lastCombatRoll = null;
  uiState.pendingDrawnCardId = null;
  uiState.activeManholeBatch = null;
  uiState.currentCarDriveStepIndex = 0;
  uiState.pendingCarAttackSteps.clear();
  uiState.sessionKills = 0;
  uiState.lastGameOverPayload = null;

  for (const eventName of engine.getRegisteredEvents()) {
    const unsub = engine.on(eventName, (envelope) => {
      appendLog(envelope.event, envelope.payload);
      handleCoreEventForVfx(envelope.event, envelope.payload);
      if (uiState.screen === 'match') {
        renderActiveMatch();
      }
    });
    unsubscribers.push(unsub);
  }
}

// ---- Screen Routing ----
function setScreen(nextScreen) {
  uiState.screen = nextScreen;
  screenTitleEl.hidden = nextScreen !== 'title';
  screenWizardEl.hidden = nextScreen !== 'wizard';
  screenMatchEl.hidden = nextScreen !== 'match';

  screenTitleEl.classList.toggle('is-active', nextScreen === 'title');
  screenWizardEl.classList.toggle('is-active', nextScreen === 'wizard');
  screenMatchEl.classList.toggle('is-active', nextScreen === 'match');

  if (nextScreen !== 'match') {
    closeAllPopovers();
    modalController?.close(true);
    vfxController?.clearAll();
    charIdOverlayEl.hidden = true;
    charIdOverlayEl.innerHTML = '';
    gameOverOverlayEl.hidden = true;
    gameOverOverlayEl.innerHTML = '';
    setLogDrawerOpen(false);
    setSystemMenuOpen(false);
  }
  if (nextScreen === 'title') {
    refreshTitleLoadButton();
  }
}

function refreshTitleLoadButton() {
  if (!btnLoadGame || !btnLoadGameHint) return;
  const meta = validatedGameData ? SaveManager.getSaveMetadata() : null;
  if (meta) {
    btnLoadGame.disabled = false;
    btnLoadGame.title = `讀取存檔：${meta.formatted_label}`;
    btnLoadGameHint.textContent = meta.formatted_label;
    btnLoadGameHint.classList.remove('btn-disabled-hint');
    btnLoadGameHint.classList.add('btn-sub-label');
  } else {
    btnLoadGame.disabled = true;
    btnLoadGame.title = '尚無存檔 / No Save Found';
    btnLoadGameHint.textContent = '尚無存檔 / No Save Found';
    btnLoadGameHint.classList.remove('btn-sub-label');
    btnLoadGameHint.classList.add('btn-disabled-hint');
  }
}

function autoSaveCurrentMatch({ showToast = false } = {}) {
  if (!engine || uiState.screen !== 'match') return false;
  const snap = engine.getSnapshot();
  if (!snap || snap.current_phase === 'STATE_00_SETUP') return false;
  try {
    const payload = engine.exportSavePayload();
    SaveManager.save(payload);
    if (showToast) {
      showBanner(`💾 進度已儲存 / Saved (M${payload.mission_id} · Turn ${payload.turn_number})`, 'info');
    }
    return true;
  } catch (err) {
    showBanner(`存檔失敗 / Save Error: ${err?.message || String(err)}`);
    return false;
  }
}

function resumeFromSavePayload(payload) {
  clearBanner();
  closeAllPopovers();
  try {
    uiState.logEntries = [];
    createFreshEngine();

    const snap = engine.loadFromSavePayload(payload);
    uiState.lastLaunchedMissionId = String(snap.mission?.mission_id ?? payload.mission_id ?? '00');
    uiState.lastLaunchedSurvivorIds = (snap.survivors || []).map((s) => s.id);

    // Sync ephemeral post-search UI hints from restored ActionEngine runtime if present
    const eligible = payload?.runtime?.action_engine?.free_search_reorganize_eligible || [];
    if (snap.active_survivor_id && eligible.includes(snap.active_survivor_id)) {
      uiState.freeReorganizeForSurvivorId = snap.active_survivor_id;
    }
    const lastDrawnPairs = payload?.runtime?.action_engine?.last_search_drawn_cards || [];
    if (snap.active_survivor_id && Array.isArray(lastDrawnPairs)) {
      const entry = lastDrawnPairs.find(([sid]) => sid === snap.active_survivor_id);
      if (entry && Array.isArray(entry[1])) {
        uiState.lastSearchDrawnCards = entry[1].map((d) => d?.card?.card_id || d).filter(Boolean);
      }
    }

    uiState.inspectedSurvivorId =
      snap.active_survivor_id || snap.survivors.find((s) => s.is_alive)?.id || snap.survivors[0]?.id || null;

    setScreen('match');
    renderActiveMatch();
    mapRenderer.fitToStage({ resetOrientation: true });

    // Persist imported saves into localStorage so reload retains the loaded state
    SaveManager.save(engine.exportSavePayload());
  } catch (err) {
    showBanner(`讀取存檔失敗 / Load Error: ${err?.message || String(err)}`);
    setScreen('title');
  }
}

function setLogDrawerOpen(open) {
  uiState.logDrawerOpen = Boolean(open);
  actionLogDrawerEl.hidden = !uiState.logDrawerOpen;
  btnToggleLog.setAttribute('aria-expanded', String(uiState.logDrawerOpen));
  if (uiState.logDrawerOpen) renderActionLog();
}

function setSystemMenuOpen(open) {
  uiState.systemMenuOpen = Boolean(open);
  systemMenuBackdropEl.hidden = !uiState.systemMenuOpen;
  btnToggleSystem.setAttribute('aria-expanded', String(uiState.systemMenuOpen));
}

// ---- Setup Wizard (Step 1 -> Step 2 -> Step 3) ----
function getAvailableRoster() {
  const roster = engine.getSurvivorRoster();
  return roster.filter(
    (s) => !s.is_custom || (typeof s.name === 'string' && s.name.trim().length > 0)
  );
}

function openWizard() {
  clearBanner();
  createFreshEngine();
  const missions = engine.getMissionList();
  const defaultMission = missions[0] || { mission_id: '00', min_survivors: 4 };
  uiState.wizardStep = 1;
  uiState.selectedMissionId = defaultMission.mission_id;
  uiState.selectedSurvivorCount = Math.min(6, Math.max(2, defaultMission.min_survivors || 4));
  uiState.selectedSurvivorIds = getAvailableRoster()
    .slice(0, uiState.selectedSurvivorCount)
    .map((s) => s.id);
  setScreen('wizard');
  renderWizard();
}

function randomizeSurvivorSelection() {
  const pool = [...getAvailableRoster()];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  uiState.selectedSurvivorIds = pool.slice(0, uiState.selectedSurvivorCount).map((s) => s.id);
  renderWizard();
}

function renderWizard() {
  const step = uiState.wizardStep;
  const missions = engine.getMissionList();
  const chosenMission =
    missions.find((m) => m.mission_id === uiState.selectedMissionId) || missions[0];
  const recommendedCount = Math.min(6, Math.max(2, chosenMission?.min_survivors || 4));

  for (const li of wizardStepperEl.querySelectorAll('li')) {
    const sNum = Number(li.dataset.step);
    li.classList.toggle('is-current', sNum === step);
    li.classList.toggle('is-done', sNum < step);
  }

  wizardBodyEl.innerHTML = '';

  if (step === 1) {
    const heading = el('div', 'wizard-section-heading');
    heading.append(
      el('span', '', 'Step 1 · 選擇任務 / Select Mission (00–10)'),
      el('span', 'wizard-section-sub', `共 ${missions.length} 個 Season 1 官方任務`)
    );
    wizardBodyEl.appendChild(heading);

    const grid = el('div', 'mission-grid');
    for (const m of missions) {
      const card = el(
        'button',
        `mission-card${m.mission_id === uiState.selectedMissionId ? ' is-selected' : ''}`
      );
      card.type = 'button';
      card.dataset.missionId = m.mission_id;

      const top = el('div', 'mission-card-top');
      top.append(
        el('span', 'mission-id-chip', `M${m.mission_id}`),
        el('span', `mission-diff-chip diff-${String(m.difficulty || 'standard').toLowerCase()}`, m.difficulty)
      );

      const meta = el('div', 'mission-card-meta');
      meta.append(
        el('span', '', `🗺 ${m.tile_count} 圖板`),
        el('span', '', `👥 推薦 ${m.min_survivors}+ 人`)
      );

      card.append(top, el('div', 'mission-card-name', m.name), meta);
      card.addEventListener('click', () => {
        uiState.selectedMissionId = m.mission_id;
        uiState.selectedSurvivorCount = Math.min(6, Math.max(2, m.min_survivors || 4));
        renderWizard();
      });
      grid.appendChild(card);
    }
    wizardBodyEl.appendChild(grid);

    btnWizardBack.disabled = true;
    btnWizardRandom.hidden = true;
    btnWizardNext.hidden = false;
    btnWizardNext.disabled = false;
    btnWizardStart.hidden = true;
    wizardFooterHintEl.textContent = `已選擇：M${chosenMission.mission_id} ${chosenMission.name}`;
  } else if (step === 2) {
    const heading = el('div', 'wizard-section-heading');
    heading.append(
      el('span', '', 'Step 2 · 選擇倖存者人數 / Select Survivor Count (2–6)'),
      el('span', 'wizard-section-sub', `ADJ-01：單人控全隊 2–6 名角色（本任務推薦 ${recommendedCount} 人）`)
    );
    wizardBodyEl.appendChild(heading);

    const grid = el('div', 'count-grid');
    for (let n = 2; n <= 6; n++) {
      const card = el('button', `count-card${uiState.selectedSurvivorCount === n ? ' is-selected' : ''}`);
      card.type = 'button';
      card.dataset.count = String(n);
      if (n === recommendedCount) {
        card.appendChild(el('span', 'count-rec-badge', '推薦 / REC'));
      }
      card.append(el('span', 'count-big-num', String(n)), el('span', 'count-label', `${n} 名倖存者`));
      card.addEventListener('click', () => {
        uiState.selectedSurvivorCount = n;
        const available = getAvailableRoster().map((s) => s.id);
        uiState.selectedSurvivorIds = uiState.selectedSurvivorIds
          .filter((id) => available.includes(id))
          .slice(0, n);
        renderWizard();
      });
      grid.appendChild(card);
    }
    wizardBodyEl.appendChild(grid);

    btnWizardBack.disabled = false;
    btnWizardRandom.hidden = true;
    btnWizardNext.hidden = false;
    btnWizardNext.disabled = false;
    btnWizardStart.hidden = true;
    wizardFooterHintEl.textContent = `M${chosenMission.mission_id} · ${uiState.selectedSurvivorCount} 名倖存者`;
  } else if (step === 3) {
    const roster = getAvailableRoster();
    const need = uiState.selectedSurvivorCount;
    const pickedSet = new Set(uiState.selectedSurvivorIds);

    const heading = el('div', 'wizard-section-heading');
    heading.append(
      el('span', '', `Step 3 · 選擇倖存者 / Select Survivors (${pickedSet.size}/${need})`),
      el('span', 'wizard-section-sub', '點擊切換出戰角色，或點擊「隨機 / Random」')
    );
    wizardBodyEl.appendChild(heading);

    const grid = el('div', 'roster-grid');
    for (const s of roster) {
      const isSelected = pickedSet.has(s.id);
      const card = el('button', `roster-card${isSelected ? ' is-selected' : ''}`);
      card.type = 'button';
      card.dataset.survivorId = s.id;

      const thumb = el('div', 'roster-thumb');
      thumb.style.borderColor = AssetRegistry.getSurvivorAccentColor(s.id);
      const img = el('img');
      img.alt = s.name;
      applyImageAsset(img, AssetRegistry.getSurvivorPortraitAsset(s));
      thumb.appendChild(img);

      const blueRaw = Array.isArray(s.skills?.blue) ? s.skills.blue[0] : s.skills?.blue;
      const blueLabel =
        (blueRaw && catalogs.skills?.[blueRaw]?.name) || String(blueRaw || '').replace(/_/g, ' ');

      const info = el('div', 'roster-info');
      info.append(
        el('div', 'roster-name', s.name),
        el('div', 'roster-role', s.role || 'Survivor'),
        el('div', 'roster-blue-skill', `★ ${blueLabel || 'Blue Skill'}`)
      );

      card.append(thumb, info);
      card.addEventListener('click', () => {
        if (pickedSet.has(s.id)) {
          uiState.selectedSurvivorIds = uiState.selectedSurvivorIds.filter((id) => id !== s.id);
        } else if (uiState.selectedSurvivorIds.length < need) {
          uiState.selectedSurvivorIds = [...uiState.selectedSurvivorIds, s.id];
        } else {
          uiState.selectedSurvivorIds = [...uiState.selectedSurvivorIds.slice(1), s.id];
        }
        renderWizard();
      });
      grid.appendChild(card);
    }
    wizardBodyEl.appendChild(grid);

    btnWizardBack.disabled = false;
    btnWizardRandom.hidden = false;
    btnWizardNext.hidden = true;
    btnWizardStart.hidden = false;
    btnWizardStart.disabled = uiState.selectedSurvivorIds.length !== need;
    wizardFooterHintEl.textContent = `已選 ${uiState.selectedSurvivorIds.length}/${need} 名角色`;
  }
}

// =========================================================================
// TACTICAL QUERIES (PURE READ-ONLY FROM SNAPSHOT & PUBLIC ENGINE QUERIES)
// =========================================================================

function computeMoveHighlights(snap) {
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  if (!active || !active.is_alive || active.in_car_id !== null) return null;

  const zombiesInStart = (snap.zombies || []).filter((z) => z.zone_id === active.zone_id).length;
  const hasSlippery = survivorHasSkill(active, ['slippery']);
  const dragPenalty = hasSlippery ? 0 : zombiesInStart;
  const useFree = (active.free_actions?.move || 0) > 0;
  const apCost = useFree ? dragPenalty : 1 + dragPenalty;

  let maxZonesPerMove = 1;
  if (survivorHasSkill(active, ['2_zones_per_move_action', '2 zones per move action'])) {
    maxZonesPerMove = Math.max(maxZonesPerMove, 2);
  }
  if (survivorHasSkill(active, ['plus_1_zone_per_move', '+1 zone per move'])) {
    maxZonesPerMove += 1;
  }

  const map = new Map();
  const step1 = engine.getLegalMoves(active.id);
  for (const z1 of step1) {
    map.set(z1, { path: [z1], apCost, dragPenalty, useFree });
    const z1HasZombies = (snap.zombies || []).some((z) => z.zone_id === z1);
    if (maxZonesPerMove >= 2 && (!z1HasZombies || hasSlippery)) {
      const neighbors2 = (snap.edges || [])
        .filter((e) => e.is_open && (e.from === z1 || e.to === z1))
        .map((e) => (e.from === z1 ? e.to : e.from))
        .filter((z2) => z2 !== active.zone_id && !map.has(z2));
      for (const z2 of neighbors2) {
        map.set(z2, { path: [z1, z2], apCost, dragPenalty, useFree });
      }
    }
  }
  return map;
}

function computeDriveHighlights(snap) {
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  if (!active || !active.in_car_id || active.car_seat !== 'DRIVER') return null;

  const streetIds = new Set(
    (snap.zones || []).filter((z) => z.zone_type === 'STREET').map((z) => z.zone_id)
  );
  const openStreetNeighbors = (zId) =>
    (snap.edges || [])
      .filter((e) => e.is_open && (e.from === zId || e.to === zId))
      .map((e) => (e.from === zId ? e.to : e.from))
      .filter((n) => streetIds.has(n));

  const map = new Map();
  const hop1 = openStreetNeighbors(active.zone_id);
  for (const z1 of hop1) {
    map.set(z1, { path: [z1] });
    for (const z2 of openStreetNeighbors(z1)) {
      if (z2 !== active.zone_id && !map.has(z2)) {
        map.set(z2, { path: [z1, z2] });
      }
    }
  }
  return map;
}

function computeDoorHighlights(snap, wantOpen = false) {
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  if (!active || !active.is_alive || active.in_car_id !== null) return null;

  const unlockedColors = new Set(
    (snap.mission?.unlocked_door_colors || []).map((c) => String(c).toLowerCase())
  );
  const map = new Map();

  for (const door of snap.mission_meta?.doors || []) {
    if (door.from !== active.zone_id && door.to !== active.zone_id) continue;
    const liveEdge = (snap.edges || []).find(
      (e) =>
        e.edge_type === 'DOOR' &&
        ((e.from === door.from && e.to === door.to) || (e.from === door.to && e.to === door.from))
    );
    const isOpen = liveEdge ? Boolean(liveEdge.is_open) : Boolean(door.is_open);
    if (isOpen !== wantOpen) continue;
    const targetZoneId = door.from === active.zone_id ? door.to : door.from;
    const colorLock = liveEdge ? liveEdge.color_lock : door.color_lock;
    const isLocked = Boolean(colorLock && !unlockedColors.has(String(colorLock).toLowerCase()));
    map.set(door.id, { targetZoneId, isLocked, colorLock });
  }
  return map;
}

function getWeaponOptionsForActive(survivor) {
  const hand = survivor.hand_slots || [];
  const options = [];

  hand.forEach((card, idx) => {
    if (!card || card.is_wound) return;
    const def = lookupEquipmentDef(catalogs.equipment, card.card_id);
    if (!def || !Array.isArray(def.profiles) || def.profiles.length === 0) return;

    for (const prof of def.profiles) {
      options.push({
        key: `slot_${idx}_${prof.mode}`,
        slots: [idx],
        mode: def.id === 'molotov' ? 'molotov' : prof.mode,
        name: def.name,
        cardId: card.card_id,
        profile: prof,
        def,
        isUnloaded: Boolean(card.requires_reload && card.is_loaded === false && prof.mode === 'ranged'),
        isDual: false,
      });
    }
  });

  // Check dual-wield eligibility (two matching dual:true weapons, or Ambidextrous / Gunslinger / Swordmaster)
  if (hand.length === 2 && hand[0] && hand[1] && !hand[0].is_wound && !hand[1].is_wound) {
    const def0 = lookupEquipmentDef(catalogs.equipment, hand[0].card_id);
    const def1 = lookupEquipmentDef(catalogs.equipment, hand[1].card_id);
    if (def0?.profiles?.length && def1?.profiles?.length) {
      const sameId = def0.id === def1.id;
      const ambidextrous = survivorHasSkill(survivor, ['ambidextrous']);
      const gunslinger = survivorHasSkill(survivor, ['gunslinger']);
      const swordmaster = survivorHasSkill(survivor, ['swordmaster']);

      for (const mode of ['melee', 'ranged']) {
        const p0 = def0.profiles.find((p) => p.mode === mode);
        const p1 = def1.profiles.find((p) => p.mode === mode);
        if (!p0 || !p1) continue;
        const canDual =
          (sameId && Boolean(def0.dual)) ||
          (sameId && ambidextrous) ||
          (sameId && mode === 'ranged' && gunslinger) ||
          (sameId && mode === 'melee' && swordmaster);
        if (canDual && def0.id !== 'molotov') {
          const anyUnloaded =
            mode === 'ranged' &&
            ((hand[0].requires_reload && hand[0].is_loaded === false) ||
              (hand[1].requires_reload && hand[1].is_loaded === false));
          options.push({
            key: `dual_${mode}`,
            slots: [0, 1],
            mode,
            name: `Dual ${def0.name}`,
            cardId: hand[0].card_id,
            profile: { ...p0, dice: (p0.dice || 1) * 2 },
            def: def0,
            isUnloaded: anyUnloaded,
            isDual: true,
          });
        }
      }
    }
  }

  return options;
}

function computeCombatHighlights(snap) {
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  if (!active || !active.is_alive) return null;

  const opts = getWeaponOptionsForActive(active);
  const chosen = opts.find(
    (o) =>
      o.mode === uiState.combatMode &&
      o.slots.join(',') === uiState.combatSelectedSlots.join(',')
  );
  if (!chosen || chosen.isUnloaded) return null;

  const map = new Map();
  if (chosen.mode === 'melee') {
    map.set(active.zone_id, { friendlyFire: false, distance: 0, isMolotov: false });
    return map;
  }

  const maxRangeBonus = survivorHasSkill(active, ['plus_1_max_range', '+1 max range']) ? 1 : 0;
  const minR = chosen.profile.range_min ?? 0;
  const maxR = (chosen.profile.range_max ?? 1) + maxRangeBonus;
  const isSniper =
    Boolean(chosen.def?.free_target_selection) || survivorHasSkill(active, ['sniper']);
  const isMolotov = chosen.mode === 'molotov';

  const visible = engine.getVisibleZones(active.zone_id);
  for (const v of visible) {
    if (v.distance < minR || v.distance > maxR) continue;
    const otherSurvivorsInZone = (snap.survivors || []).some(
      (s) => s.is_alive && s.id !== active.id && s.zone_id === v.zone_id
    );
    const selfInMolotov = isMolotov && v.zone_id === active.zone_id;
    const friendlyFire = (!isSniper && otherSurvivorsInZone) || selfInMolotov;
    map.set(v.zone_id, { friendlyFire, distance: v.distance, isMolotov });
  }
  return map;
}

// =========================================================================
// COMPACT SEMI-TRANSPARENT HALF-FAN RADIAL ACTION MENU (TASK_M2B_3_POLISH #2)
// =========================================================================

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeFanWedge(cx, cy, rInner, rOuter, startDeg, endDeg) {
  const p1 = polarToCartesian(cx, cy, rOuter, startDeg);
  const p2 = polarToCartesian(cx, cy, rOuter, endDeg);
  const p3 = polarToCartesian(cx, cy, rInner, endDeg);
  const p4 = polarToCartesian(cx, cy, rInner, startDeg);
  return [
    `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`,
    `A ${rOuter} ${rOuter} 0 0 1 ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
    `L ${p3.x.toFixed(1)} ${p3.y.toFixed(1)}`,
    `A ${rInner} ${rInner} 0 0 0 ${p4.x.toFixed(1)} ${p4.y.toFixed(1)}`,
    'Z',
  ].join(' ');
}

function canExecuteAnyCombatAction(snap, active) {
  const opts = getWeaponOptionsForActive(active);
  if (opts.length === 0) return false;

  const ap = active.ap_remaining || 0;
  const fa = active.free_actions || {};
  const zombieZones = new Set((snap.zombies || []).map((z) => z.zone_id));
  if (zombieZones.size === 0) return false;

  const maxRangeBonus = survivorHasSkill(active, ['plus_1_max_range', '+1 max range']) ? 1 : 0;
  let visibleZones = null;

  for (const opt of opts) {
    if (opt.isUnloaded) continue;
    const hasAp =
      ap >= 1 ||
      (fa.combat || 0) > 0 ||
      (opt.mode === 'melee' && (fa.melee || 0) > 0) ||
      ((opt.mode === 'ranged' || opt.mode === 'molotov') && (fa.ranged || 0) > 0);
    if (!hasAp) continue;

    if (opt.mode === 'melee') {
      if (zombieZones.has(active.zone_id)) return true;
    } else {
      if (visibleZones === null) {
        visibleZones = engine.getVisibleZones(active.zone_id);
      }
      const minR = opt.profile.range_min ?? 0;
      const maxR = (opt.profile.range_max ?? 1) + maxRangeBonus;
      if (visibleZones.some((v) => v.distance >= minR && v.distance <= maxR && zombieZones.has(v.zone_id))) {
        return true;
      }
    }
  }
  return false;
}

function canExecuteSearchAction(snap, active) {
  if (active.in_car_id !== null) return false;
  if (active.searched_this_turn) return false;

  const ap = active.ap_remaining || 0;
  const hasFreeSearch = (active.free_actions?.search || 0) > 0;
  if (ap < 1 && !hasFreeSearch) return false;

  const zombiesInZone = (snap.zombies || []).filter((z) => z.zone_id === active.zone_id).length;
  const canHoldYourNose =
    survivorHasSkill(active, ['hold_your_nose', 'hold your nose']) &&
    !active.hold_your_nose_used_this_turn;
  if (zombiesInZone > 0 && !canHoldYourNose) return false;

  const currentZone = (snap.zones || []).find((z) => z.zone_id === active.zone_id);
  if (!currentZone) return false;
  if (currentZone.zone_type === 'BUILDING') return true;
  if (currentZone.zone_type === 'STREET') {
    return (snap.cars || []).some(
      (c) =>
        c.zone_id === active.zone_id &&
        !(c.car_type === 'pimpmobile' && c.searched_pimpmobile)
    );
  }
  return false;
}

function canExecuteOpenDoorAction(snap, active) {
  if (active.in_car_id !== null) return false;
  if ((active.ap_remaining || 0) < 1) return false;

  const doorHl = computeDoorHighlights(snap, false);
  const hasUnlockedClosedDoor = Boolean(
    doorHl && Array.from(doorHl.values()).some((d) => !d.isLocked)
  );
  if (!hasUnlockedClosedDoor) return false;

  const hasDoorOpener = (active.hand_slots || []).some(
    (c) => c && !c.is_wound && Boolean(lookupEquipmentDef(catalogs.equipment, c.card_id)?.can_open_door)
  );
  return hasDoorOpener;
}

function canExecuteMoveOrDriveAction(snap, active) {
  const ap = active.ap_remaining || 0;
  if (active.in_car_id !== null) {
    if (active.car_seat !== 'DRIVER' || ap < 1) return false;
    const driveHl = computeDriveHighlights(snap);
    return Boolean(driveHl && driveHl.size > 0);
  }
  const moveHl = computeMoveHighlights(snap);
  if (!moveHl || moveHl.size === 0) return false;
  return Array.from(moveHl.values()).some((m) => m.apCost <= ap);
}

function blockEventBleed(ev) {
  ev.stopPropagation();
  ev.preventDefault();
}

function openRadialMenuForActive(anchorClientPos = null) {
  const snap = engine.getSnapshot();
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  if (!active || !active.is_alive || snap.current_phase !== 'STATE_02_PLAYERS_PHASE') return;

  closeAllPopovers();
  const pos = anchorClientPos || mapRenderer.getSurvivorClientPos(active.id);
  const stageRect = leftStageEl.getBoundingClientRect();

  // ~40% smaller compact arc (rOuter 88 vs 148, 120x188 vs 196x304)
  const fanW = 120;
  const fanH = 188;
  const rInner = 30;
  const rOuter = 88;
  const standeeOffset = 22; // Anchored cleanly beside active survivor (never overlaps standee)

  const survRelX = pos.clientX - stageRect.left;
  const survRelY = pos.clientY - stageRect.top;

  // Prefer right-side half-fan; auto-flip left if near right sidebar
  const openRight = survRelX + standeeOffset + rOuter + 10 <= stageRect.width - 8;
  const side = openRight ? 'right' : 'left';
  const cx = openRight ? 20 : fanW - 20;
  const cy = fanH / 2;

  const rawLeft = openRight ? survRelX + standeeOffset - cx : survRelX - standeeOffset - cx;
  const clampedLeft = Math.min(Math.max(8, rawLeft), Math.max(8, stageRect.width - fanW - 8));
  const clampedTop = Math.min(
    Math.max(48, survRelY - cy - 10),
    Math.max(48, stageRect.height - fanH - 12)
  );

  uiState.radialOpenFor = active.id;
  uiState.radialAnchor = { x: clampedLeft, y: clampedTop, side };

  const inCar = active.in_car_id !== null;
  const ap = active.ap_remaining || 0;

  // Pure concise Chinese text labels ONLY (zero icons/emojis) + contextual smart-dimming
  const wedges = [
    {
      id: 'move',
      label: inCar ? '開車' : '移動',
      disabled: !canExecuteMoveOrDriveAction(snap, active),
    },
    {
      id: 'combat',
      label: '戰鬥',
      disabled: !canExecuteAnyCombatAction(snap, active),
    },
    {
      id: 'search',
      label: '搜索',
      disabled: !canExecuteSearchAction(snap, active),
    },
    {
      id: 'door',
      label: '開門',
      disabled: !canExecuteOpenDoorAction(snap, active),
    },
    {
      id: 'trade',
      label: '整理',
      disabled: inCar || ap < 1,
    },
    {
      id: 'more',
      label: '其他',
      disabled: false,
    },
  ];

  radialMenuEl.innerHTML = '';
  radialMenuEl.className = `radial-menu side-${side}`;
  radialMenuEl.style.left = `${clampedLeft}px`;
  radialMenuEl.style.top = `${clampedTop}px`;
  radialMenuEl.dataset.survivorId = active.id;
  radialMenuEl.dataset.side = side;

  const svg = svgEl('svg', { class: 'radial-svg', viewBox: `0 0 ${fanW} ${fanH}` });

  // Semi-transparent steel-blue gradients so room artwork, tokens & zombies remain visible beneath
  const defs = svgEl('defs');
  const grad = svgEl('linearGradient', { id: 'steelFanGrad', x1: '0%', y1: '0%', x2: '100%', y2: '100%' });
  grad.append(
    svgEl('stop', { offset: '0%', 'stop-color': '#2c3748', 'stop-opacity': '0.74' }),
    svgEl('stop', { offset: '100%', 'stop-color': '#171e29', 'stop-opacity': '0.72' })
  );
  const gradHover = svgEl('linearGradient', { id: 'steelFanHoverGrad', x1: '0%', y1: '0%', x2: '100%', y2: '100%' });
  gradHover.append(
    svgEl('stop', { offset: '0%', 'stop-color': '#3b4d66', 'stop-opacity': '0.88' }),
    svgEl('stop', { offset: '100%', 'stop-color': '#1e293b', 'stop-opacity': '0.86' })
  );
  defs.append(grad, gradHover);
  svg.appendChild(defs);

  const arcStart = 6;
  const arcSpan = 168;
  const pitch = arcSpan / wedges.length; // 28° per wedge

  wedges.forEach((w, idx) => {
    let startDeg;
    let endDeg;
    let midDeg;

    if (openRight) {
      startDeg = arcStart + idx * pitch + 1.4;
      endDeg = arcStart + (idx + 1) * pitch - 1.4;
      midDeg = (startDeg + endDeg) / 2;
    } else {
      const rightMirrorStart = 360 - (arcStart + (idx + 1) * pitch) + 1.4;
      const rightMirrorEnd = 360 - (arcStart + idx * pitch) - 1.4;
      startDeg = rightMirrorStart;
      endDeg = rightMirrorEnd;
      midDeg = (startDeg + endDeg) / 2;
    }

    const g = svgEl('g', {
      class: `radial-wedge${w.disabled ? ' is-disabled' : ''}`,
      'data-wedge': w.id,
      'data-disabled': w.disabled ? 'true' : 'false',
    });
    g.appendChild(svgEl('path', { d: describeFanWedge(cx, cy, rInner, rOuter, startDeg, endDeg) }));

    const lblPos = polarToCartesian(cx, cy, 60, midDeg);
    const lblEl = svgEl('text', {
      class: 'radial-wedge-label',
      x: lblPos.x.toFixed(1),
      y: lblPos.y.toFixed(1),
    });
    lblEl.textContent = w.label;
    g.appendChild(lblEl);

   // Strict zero touch-bleed on BOTH enabled and disabled wedges (mobile-safe)
    const stopBleedOnly = (ev) => {
      ev.stopPropagation();
    };
    g.addEventListener('pointerdown', stopBleedOnly);
    g.addEventListener('touchstart', stopBleedOnly, { passive: true });
    g.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      if (!w.disabled) {
        handleRadialWedgeClick(w.id, { clientX: ev.clientX, clientY: ev.clientY });
      }
    });
    svg.appendChild(g);
  });

  // Compact translucent close hub tucked at fan origin
  const stopHubBleedOnly = (ev) => {
    ev.stopPropagation();
  };
  const closeHub = svgEl('g', { class: 'radial-close-hub' });
  closeHub.appendChild(svgEl('circle', { cx, cy, r: 12 }));
  const closeTxt = svgEl('text', { class: 'radial-close-x', x: cx, y: cy });
  closeTxt.textContent = '✕';
  closeHub.appendChild(closeTxt);
  closeHub.addEventListener('pointerdown', stopHubBleedOnly);
  closeHub.addEventListener('touchstart', stopHubBleedOnly, { passive: true });
  closeHub.addEventListener('click', (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    closeAllPopovers();
    renderActiveMatch();
  });
  svg.appendChild(closeHub);

  radialMenuEl.appendChild(svg);
  radialMenuEl.hidden = false;
}

function handleRadialWedgeClick(wedgeId, clickPos) {
  clearBanner();
  const snap = engine.getSnapshot();
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  if (!active) return;

  if (wedgeId === 'move') {
    closeAllPopovers();
    uiState.mode = active.in_car_id ? 'drive' : 'move';
    renderActiveMatch();
  } else if (wedgeId === 'combat') {
    openCombatBar();
  } else if (wedgeId === 'search') {
    closeAllPopovers();
    // Bug Fix #6: Auto-detect searchable car(s) on STREET zones
    const currentZone = (snap.zones || []).find((z) => z.zone_id === active.zone_id);
    if (currentZone?.zone_type === 'STREET') {
      const searchableCars = (snap.cars || []).filter(
        (c) =>
          c.zone_id === active.zone_id &&
          !(c.car_type === 'pimpmobile' && c.searched_pimpmobile)
      );
      if (searchableCars.length === 1) {
        executeSearchAction(searchableCars[0].car_id);
        return;
      }
      if (searchableCars.length >= 2) {
        modalController.openSkillPickerModal({
          title: '🔍 選擇要搜索的載具 / Select Vehicle to Search',
          subtitle: `區域 ${active.zone_id} 內有多輛可搜索載具，請選擇 1 輛：`,
          options: searchableCars.map((c) => ({
            value: c.car_id,
            label: c.car_type === 'pimpmobile' ? '🚗 改裝車 / Pimpmobile' : '🚓 警車 / Police Car',
            detail: c.car_id,
          })),
          onSelect: (pickedCarId) => executeSearchAction(pickedCarId),
        });
        return;
      }
    }
    executeSearchAction(null);
  } else if (wedgeId === 'door') {
    closeAllPopovers();
    const doorHl = computeDoorHighlights(snap, false);
    if (!doorHl || doorHl.size === 0) {
      showBanner('目前區域相鄰沒有可開啟的關閉大門 / No adjacent closed doors.');
      return;
    }
    if (doorHl.size === 1) {
      const only = Array.from(doorHl.values())[0];
      executeOpenDoor(only.targetZoneId);
      return;
    }
    uiState.mode = 'door';
    renderActiveMatch();
  } else if (wedgeId === 'trade') {
    closeAllPopovers();
    openTradeModalForActive('trade');
  } else if (wedgeId === 'more') {
    openMoreSubmenu(clickPos);
  }
}

// =========================================================================
// VEHICLE POPOVER, MORE SUBMENU, COMBAT BAR
// =========================================================================

function openVehiclePopover(carId, clickPos) {
  const snap = engine.getSnapshot();
  const car = (snap.cars || []).find((c) => c.car_id === carId);
  if (!car) return;

  closeAllPopovers();
  const pos = clampPopoverPosition(clickPos.clientX, clickPos.clientY, 265, 290);
  vehiclePopoverEl.style.left = `${pos.x}px`;
  vehiclePopoverEl.style.top = `${pos.y}px`;
  vehiclePopoverEl.dataset.carId = carId;
  vehiclePopoverEl.innerHTML = '';

  const carTitle = car.car_type === 'pimpmobile' ? '🚗 改裝車 / Pimpmobile' : '🚓 警車 / Police Car';
  const header = el('div', 'popover-header');
  header.appendChild(el('span', '', carTitle));
  const closeBtn = el('button', 'drawer-close-btn', '✕');
  closeBtn.type = 'button';
  closeBtn.addEventListener('click', () => {
    closeAllPopovers();
    renderActiveMatch();
  });
  header.appendChild(closeBtn);
  vehiclePopoverEl.appendChild(header);

  // 4 Seats displayed by occupant's actual name (Fix #3: NO P1-P3)
  const survById = new Map(snap.survivors.map((s) => [s.id, s]));
  const passengers = Array.isArray(car.passenger_ids) ? car.passenger_ids : [];
  const seats = [
    { role: 'DRIVER', occ: car.driver_id ? survById.get(car.driver_id) : null },
    { role: 'PASSENGER', occ: passengers[0] ? survById.get(passengers[0]) : null },
    { role: 'PASSENGER', occ: passengers[1] ? survById.get(passengers[1]) : null },
    { role: 'PASSENGER', occ: passengers[2] ? survById.get(passengers[2]) : null },
  ];

  const seatsGrid = el('div', 'vehicle-seats-list');
  for (const seat of seats) {
    const isDriver = seat.role === 'DRIVER';
    const occ = seat.occ && seat.occ.is_alive ? seat.occ : null;
    const chip = el(
      'button',
      `vehicle-seat-chip${isDriver ? ' is-driver' : ''}${occ ? '' : ' is-empty'}`,
      occ ? `${isDriver ? '🛞 ' : ''}${occ.name}` : isDriver ? '🛞 司機 (空)' : '空位'
    );
    chip.type = 'button';
    chip.disabled = !occ;
    if (occ) {
      chip.addEventListener('click', (ev) => {
        ev.stopPropagation();
        selectOrActivateSurvivorFromBoard(occ.id, { clientX: ev.clientX, clientY: ev.clientY }, true);
      });
    }
    seatsGrid.appendChild(chip);
  }
  vehiclePopoverEl.appendChild(seatsGrid);

  // Contextual car actions enforcing ADJ-09 whitelist
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  const actionsList = el('div', 'popover-list');

  if (active && active.is_alive && snap.current_phase === 'STATE_02_PLAYERS_PHASE') {
    const inThisCar = active.in_car_id === car.car_id;
    const sameZone = active.zone_id === car.zone_id;
    const zombiesInZone = (snap.zombies || []).filter((z) => z.zone_id === car.zone_id).length;
    const hasSpace = (car.occupant_ids || []).length < (car.capacity || 4);

    if (!inThisCar && sameZone && active.in_car_id === null) {
      const btnIn = el('button', 'popover-action-btn', '🚪 上車 / Get In (1 AP)');
      btnIn.type = 'button';
      btnIn.disabled = zombiesInZone > 0 || !hasSpace || active.ap_remaining < 1;
      btnIn.addEventListener('click', () => {
        closeAllPopovers();
        runCoreIntent(() => engine.performAction(ENGINE_ACTIONS.GET_IN, { carId: car.car_id }));
      });
      actionsList.appendChild(btnIn);

      const btnSearchCar = el('button', 'popover-action-btn', '🔍 搜車 / Search Car (1 AP)');
      btnSearchCar.type = 'button';
      btnSearchCar.disabled =
        zombiesInZone > 0 ||
        active.searched_this_turn ||
        (car.car_type === 'pimpmobile' && car.searched_pimpmobile) ||
        (active.ap_remaining < 1 && (active.free_actions?.search || 0) === 0);
      btnSearchCar.addEventListener('click', () => {
        closeAllPopovers();
        executeSearchAction(car.car_id);
      });
      actionsList.appendChild(btnSearchCar);
    }

    if (inThisCar) {
      const btnDrive = el('button', 'popover-action-btn', '🚗 開車 1–2 格 / Drive (1 AP)');
      btnDrive.type = 'button';
      btnDrive.disabled = active.car_seat !== 'DRIVER' || active.ap_remaining < 1;
      btnDrive.addEventListener('click', () => {
        closeAllPopovers();
        uiState.mode = 'drive';
        renderActiveMatch();
      });
      actionsList.appendChild(btnDrive);

      const btnSwap = el('button', 'popover-action-btn', '💺 換位 / Change Seats (1 AP)');
      btnSwap.type = 'button';
      btnSwap.disabled = active.ap_remaining < 1;
      btnSwap.addEventListener('click', () => {
        closeAllPopovers();
        const targetSeat = active.car_seat === 'DRIVER' ? 'PASSENGER' : 'DRIVER';
        runCoreIntent(() =>
          engine.performAction(ENGINE_ACTIONS.CHANGE_SEATS, { targetSeat })
        );
      });
      actionsList.appendChild(btnSwap);

      const btnOut = el('button', 'popover-action-btn', '🏃 下車 / Get Out (1 AP)');
      btnOut.type = 'button';
      btnOut.disabled = active.ap_remaining < 1;
      btnOut.addEventListener('click', () => {
        closeAllPopovers();
        runCoreIntent(() => engine.performAction(ENGINE_ACTIONS.GET_OUT));
      });
      actionsList.appendChild(btnOut);

      // ADJ-09 Explicitly disabled in-car search indicator
      const btnNoSearch = el(
        'button',
        'popover-action-btn',
        '🚫 車內不可搜車 / Search Blocked (ADJ-09)'
      );
      btnNoSearch.type = 'button';
      btnNoSearch.disabled = true;
      actionsList.appendChild(btnNoSearch);
    }
  }

  vehiclePopoverEl.appendChild(actionsList);
  vehiclePopoverEl.hidden = false;
}

function openMoreSubmenu(clickPos) {
  const snap = engine.getSnapshot();
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  if (!active) return;

  closeAllPopovers();
  const pos = clampPopoverPosition(clickPos.clientX, clickPos.clientY, 240, 250);
  moreSubmenuEl.style.left = `${pos.x}px`;
  moreSubmenuEl.style.top = `${pos.y}px`;
  moreSubmenuEl.innerHTML = '';

  const header = el('div', 'popover-header');
  header.appendChild(el('span', '', '⋯ 其他行動 / More Actions'));
  const closeBtn = el('button', 'drawer-close-btn', '✕');
  closeBtn.type = 'button';
  closeBtn.addEventListener('click', () => {
    closeAllPopovers();
    renderActiveMatch();
  });
  header.appendChild(closeBtn);
  moreSubmenuEl.appendChild(header);

  const list = el('div', 'popover-list');
  const inCar = active.in_car_id !== null;
  const ap = active.ap_remaining || 0;

  // Objective in zone
  const objHere = (snap.mission?.objectives || []).find(
    (o) => !o.completed && o.zone_id === active.zone_id
  );
  if (objHere) {
    const btnObj = el('button', 'popover-action-btn', `★ 拿取目標 / Take Objective (${objHere.id}, 1 AP)`);
    btnObj.type = 'button';
    btnObj.disabled = inCar || ap < 1;
    btnObj.addEventListener('click', () => {
      closeAllPopovers();
      runCoreIntent(() =>
        engine.performAction(ENGINE_ACTIONS.TAKE_OBJECTIVE, { objectiveId: objHere.id })
      );
    });
    list.appendChild(btnObj);
  }

  // Make Noise
  const btnNoise = el('button', 'popover-action-btn', '🔊 製造噪音 / Make Noise (1 AP)');
  btnNoise.type = 'button';
  btnNoise.disabled = inCar || ap < 1;
  btnNoise.addEventListener('click', () => {
    closeAllPopovers();
    runCoreIntent(() => engine.performAction(ENGINE_ACTIONS.MAKE_NOISE));
  });
  list.appendChild(btnNoise);

  // Car shortcut if vehicle in same zone or seated
  const carHere = (snap.cars || []).find(
    (c) => c.car_id === active.in_car_id || c.zone_id === active.zone_id
  );
  if (carHere) {
    const btnCar = el('button', 'popover-action-btn', '🚗 載具操作 / Vehicle Actions');
    btnCar.type = 'button';
    btnCar.addEventListener('click', (ev) => {
      openVehiclePopover(carHere.car_id, { clientX: ev.clientX, clientY: ev.clientY });
    });
    list.appendChild(btnCar);
  }

  // Do Nothing
  const btnDoNothing = el('button', 'popover-action-btn', '⏭ 結束本角色行動 / Do Nothing');
  btnDoNothing.type = 'button';
  btnDoNothing.addEventListener('click', () => {
    closeAllPopovers();
    runCoreIntent(() => engine.performAction(ENGINE_ACTIONS.DO_NOTHING));
  });
  list.appendChild(btnDoNothing);

  moreSubmenuEl.appendChild(list);
  moreSubmenuEl.hidden = false;
}

function openCombatBar() {
  const snap = engine.getSnapshot();
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  if (!active || !active.is_alive) return;

  const opts = getWeaponOptionsForActive(active);
  if (opts.length === 0) {
    showBanner('雙手欄位沒有可用武器 / No weapon equipped in Hand slots.');
    return;
  }

  closeAllPopovers({ keepCombat: true });
  uiState.mode = 'combat';

  // Pick first ready weapon by default
  const firstReady = opts.find((o) => !o.isUnloaded) || opts[0];
  uiState.combatSelectedSlots = firstReady.slots;
  uiState.combatMode = firstReady.mode;

  renderCombatBar(snap);
  renderActiveMatch();
}

function renderCombatBar(snap) {
  if (uiState.mode !== 'combat') {
    combatBarEl.hidden = true;
    return;
  }
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  if (!active || !active.is_alive) {
    closeAllPopovers();
    return;
  }

  const opts = getWeaponOptionsForActive(active);
  combatBarEl.innerHTML = '';

  const header = el('div', 'combat-bar-header');
  header.appendChild(el('span', '', `⚔ 戰鬥武器選擇 / Combat (${active.name})`));
  const closeBtn = el('button', 'drawer-close-btn', '✕');
  closeBtn.type = 'button';
  closeBtn.addEventListener('click', () => {
    closeAllPopovers();
    renderActiveMatch();
  });
  header.appendChild(closeBtn);
  combatBarEl.appendChild(header);

  const list = el('div', 'combat-weapon-list');
  for (const opt of opts) {
    const isSel =
      opt.mode === uiState.combatMode &&
      opt.slots.join(',') === uiState.combatSelectedSlots.join(',');

    const btn = el(
      'button',
      `combat-weapon-btn${isSel ? ' is-selected' : ''}${opt.isUnloaded ? ' is-unloaded' : ''}`
    );
    btn.type = 'button';
    btn.dataset.weaponKey = opt.key;

    const img = el('img');
    img.alt = opt.name;
    applyImageAsset(img, AssetRegistry.getEquipmentAsset(opt.cardId, opt.name));

    const meta = el('div', 'combat-weapon-meta');
    meta.append(
      el('div', 'combat-weapon-name', `${opt.name} (${opt.mode.toUpperCase()})`),
      el(
        'div',
        'combat-weapon-stats',
        opt.isUnloaded ? '空彈 / UNLOADED' : formatEquipmentStats({ profiles: [opt.profile] })
      )
    );
    btn.append(img, meta);

    if (opt.isUnloaded) {
      const reloadBtn = el('button', 'btn-reload-quick', '重裝 (1 AP)');
      reloadBtn.type = 'button';
      reloadBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        runCoreIntent(() =>
          engine.performAction(ENGINE_ACTIONS.RELOAD, { handSlotIndex: opt.slots[0] })
        );
      });
      btn.appendChild(reloadBtn);
    }

    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      uiState.combatSelectedSlots = opt.slots;
      uiState.combatMode = opt.mode;
      renderCombatBar(engine.getSnapshot());
      renderActiveMatch();
    });

    list.appendChild(btn);
  }
  combatBarEl.appendChild(list);

  const hintRow = el('div', 'combat-hint-row');
  hintRow.appendChild(
    el('span', '', '點擊地圖上標記紅框的目標區域即可發動攻擊（紅字閃爍代表有友軍誤傷風險）')
  );
  combatBarEl.appendChild(hintRow);
  combatBarEl.hidden = false;
}

// =========================================================================
// BUILDING SPAWN ROOM-ORDERING BAR (SECTION 3.4)
// =========================================================================

function checkAndHandleBuildingSpawnInterrupt() {
  const snap = engine.getSnapshot();
  const top =
    snap.interrupt_stack.length > 0
      ? snap.interrupt_stack[snap.interrupt_stack.length - 1]
      : null;

  if (!top || top.type !== 'INT_BUILDING_SPAWN') return;
  const rooms = top.payload?.room_zone_ids || [];

  if (rooms.length <= 1) {
    runCoreIntent(() => engine.resolveBuildingSpawn(rooms.length === 1 ? rooms : null));
    return;
  }

  // Multi-room building reveal: highlight rooms for click ordering + 1-click Auto Order
  closeAllPopovers({ keepBuildingOrder: true });
  uiState.mode = 'building_order';
  uiState.buildingOrderRooms = [...rooms];
  uiState.buildingOrderPicked = [];
  renderBuildingOrderBar();
  renderActiveMatch();
}

function renderBuildingOrderBar() {
  if (uiState.mode !== 'building_order') {
    buildingOrderBarEl.hidden = true;
    return;
  }
  buildingOrderBarEl.innerHTML = '';

  const header = el('div', 'combat-bar-header');
  header.appendChild(
    el(
      'span',
      '',
      `🏢 建築物破門生成順序 (${uiState.buildingOrderPicked.length}/${uiState.buildingOrderRooms.length} 房間)`
    )
  );
  buildingOrderBarEl.appendChild(header);

  const row = el('div', 'combat-hint-row');
  row.appendChild(el('span', '', '依序點擊高亮房間排定抽牌順序，或直接點擊自動順序：'));

  const btnAuto = el('button', 'btn-primary-sm', '⚡ 自動順序 / Auto Order');
  btnAuto.type = 'button';
  btnAuto.id = 'btn-building-auto-order';
  btnAuto.addEventListener('click', () => {
    const remaining = uiState.buildingOrderRooms.filter(
      (r) => !uiState.buildingOrderPicked.includes(r)
    );
    const fullOrder = [...uiState.buildingOrderPicked, ...remaining];
    closeAllPopovers();
    resolveBuildingOrderChoice(fullOrder);
  });

  row.appendChild(btnAuto);
  buildingOrderBarEl.appendChild(row);
  buildingOrderBarEl.hidden = false;
}

// =========================================================================
// CORE ACTION DISPATCHERS (SINGLE MUTATION BOUNDARY)
// =========================================================================

function runCoreIntent(fn) {
  clearBanner();
  try {
    const res = fn();
    renderActiveMatch();
    autoSaveCurrentMatch();
    return res;
  } catch (err) {
    showBanner(`Core Error: ${err?.message || String(err)}`);
    renderActiveMatch();
    return null;
  }
}

function executeSearchAction(carId = null) {
  const snap = engine.getSnapshot();
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  if (!active) return;

  const useFreeSearch = (active.free_actions?.search || 0) > 0;
  const res = runCoreIntent(() =>
engine.performAction(ENGINE_ACTIONS.SEARCH, { carId, useFreeSearch })
  );
  if (!res) return;

  if (res.free_reorganize_available) {
    uiState.freeReorganizeForSurvivorId = active.id;
  }
  const drawnIds = Array.isArray(res.drawn_cards)
    ? res.drawn_cards.map((d) => d.card?.card_id).filter(Boolean)
    : [];
  if (drawnIds.length > 0) {
    uiState.lastSearchDrawnCards = drawnIds;
  }

  const overflowCards = Array.isArray(res.overflow_cards) ? res.overflow_cards : [];

  // Handle Aaahh!! informational interrupt cleanly via full-screen red flash + alert + acknowledgeInterrupt()
  if (res.aaahh_interrupt) {
    document.body.classList.remove('aaahh-screen-flash');
    void document.body.offsetWidth;
    document.body.classList.add('aaahh-screen-flash');
    setTimeout(() => document.body.classList.remove('aaahh-screen-flash'), 950);

    const freshSnap = engine.getSnapshot();
    vfxController.showSpawnFlashCard({
      isAaahh: true,
      isCrisis: true,
      dangerLevel: freshSnap.team_max_danger_level,
      zoneId: active.zone_id,
      popText: res.aaahh_interrupt.spawned_zombie_id
        ? '😱 AAAHH!! 1 隻行屍伏擊出現！'
        : '😱 AAAHH!! 模型不足觸發額外行動！',
      snapMeta: freshSnap.mission_meta,
      onConfirm: () => {
        const sNow = engine.getSnapshot();
        const top = sNow.interrupt_stack[sNow.interrupt_stack.length - 1];
        if (top && top.type === 'INT_AAAHH_SPAWN') {
          runCoreIntent(() => engine.acknowledgeInterrupt({ acknowledged: true }));
        }
        if (overflowCards.length > 0) {
          openTradeModalForActive('free_search', overflowCards);
        }
      },
    });
  } else if (drawnIds.length > 0) {
    // Show drawn equipment card artwork in a centered reveal popup (tap anywhere to close)
    const oldReveal = document.getElementById('search-reveal-backdrop');
    if (oldReveal) oldReveal.remove();

    const backdrop = document.createElement('div');
    backdrop.id = 'search-reveal-backdrop';
    backdrop.className = 'search-reveal-backdrop';

    const row = document.createElement('div');
    row.className = 'search-reveal-row';
    drawnIds.forEach((cardId) => {
      const cardBox = document.createElement('div');
      cardBox.className = 'search-reveal-card';
      const img = document.createElement('img');
      img.alt = cardId;
      img.src = `./assets/equipment/${cardId}.png`;
      cardBox.appendChild(img);
      row.appendChild(cardBox);
    });

    const hint = document.createElement('div');
    hint.className = 'search-reveal-hint';
    hint.textContent =
      overflowCards.length > 0
        ? '背包已滿！點擊任意處選擇保留或棄置 / Tap to manage overflow'
        : '點擊任意處繼續 / Tap to continue';

    backdrop.appendChild(row);
    backdrop.appendChild(hint);

    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      if (backdrop.parentNode) backdrop.remove();
      if (overflowCards.length > 0) {
        openTradeModalForActive('free_search', overflowCards);
      }
    };
    backdrop.addEventListener('click', dismiss, { once: true });
    document.body.appendChild(backdrop);
    setTimeout(dismiss, 2800);
  } else if (overflowCards.length > 0) {
    openTradeModalForActive('free_search', overflowCards);
  }
  renderActiveMatch();
}

function executeOpenDoor(targetZoneId) {
  const res = runCoreIntent(() =>
    engine.performAction(ENGINE_ACTIONS.OPEN_DOOR, { targetZoneId })
  );
  if (!res) return;
  if (res.interrupt_pushed) {
    checkAndHandleBuildingSpawnInterrupt();
  }
}

function openTradeModalForActive(mode = 'trade', overflowCards = []) {
  const snap = engine.getSnapshot();
  modalController.openTradeModal({
    mode,
    snap,
    catalogs,
    overflowCards,
    onImmediateDiscard: ({ slotArea, slotIndex }) => {
      const res = runCoreIntent(() =>
        engine.performAction(ENGINE_ACTIONS.DISCARD_CARD, { slotArea, slotIndex })
      );
      return res ? engine.getSnapshot() : null;
    },
    onConfirmFreeReorg: (layout) => {
      uiState.freeReorganizeForSurvivorId = null;
      runCoreIntent(() =>
        engine.performAction(ENGINE_ACTIONS.FREE_REORGANIZE_AFTER_SEARCH, { layout })
      );
    },
    onConfirmTrade: (params) => {
      uiState.freeReorganizeForSurvivorId = null;
      runCoreIntent(() => engine.performAction(ENGINE_ACTIONS.REORGANIZE_AND_TRADE, params));
    },
    onOpenCraft: (recipeId) => openCraftModalForActive(recipeId),
  });
}

function openCraftModalForActive(recipeId) {
  const snap = engine.getSnapshot();
  modalController.openCraftModal({
    recipeId,
    snap,
    catalogs,
    onConfirmCraft: ({ recipeId: rId, equipToHand, swapOutHandIndex }) => {
      runCoreIntent(() =>
        engine.performAction(ENGINE_ACTIONS.CRAFT_ITEM, {
          recipeId: rId,
          equipToHand,
          swapOutHandIndex,
        })
      );
    },
  });
}

function handleTriggerActiveSkill(skillId) {
  const snap = engine.getSnapshot();
  const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
  if (!active) return;

  if (skillId === 'ninja') {
    runCoreIntent(() =>
      engine.performAction(ENGINE_ACTIONS.SKILL_TOGGLE_NINJA, { enabled: !active.ninja_active })
    );
  } else if (skillId === 'loud') {
    runCoreIntent(() => engine.performAction(ENGINE_ACTIONS.SKILL_LOUD, { amount: 1 }));
  } else if (skillId === 'lock_it_down') {
    const openDoors = computeDoorHighlights(snap, true);
    if (!openDoors || openDoors.size === 0) {
      showBanner('目前區域相鄰沒有可關閉的開啟大門 / No adjacent open doors to lock.');
      return;
    }
    if (openDoors.size === 1) {
      const only = Array.from(openDoors.values())[0];
      runCoreIntent(() =>
        engine.performAction(ENGINE_ACTIONS.SKILL_LOCK_IT_DOWN, {
          targetZoneId: only.targetZoneId,
        })
      );
      return;
    }
    closeAllPopovers();
    uiState.mode = 'lock_door';
    renderActiveMatch();
  } else if (skillId === 'born_leader') {
    const candidates = snap.survivors.filter(
      (s) => s.id !== active.id && s.is_alive && !s.has_activated_this_turn
    );
    if (candidates.length === 0) return;
    modalController.openSkillPickerModal({
      title: '⚡ Born Leader · 選擇隊友',
      subtitle: '選擇 1 名本回合尚未行動的隊友獲得額外免費行動（ADJ-16）',
      options: candidates.map((c) => ({
        value: c.id,
        label: c.name,
        detail: `AP ${c.ap_remaining} · ${c.zone_id}`,
      })),
      onSelect: (recipientId) => {
        runCoreIntent(() =>
          engine.performAction(ENGINE_ACTIONS.SKILL_BORN_LEADER, { recipientId })
        );
      },
    });
  } else if (skillId === 'medic') {
    const wounded = snap.survivors.filter(
      (s) => s.is_alive && s.zone_id === active.zone_id && (s.wounds_count || 0) > 0
    );
    if (wounded.length === 0) return;
    modalController.openSkillPickerModal({
      title: '➕ Medic · 選擇治療對象',
      subtitle: '免費移除同區域 1 名倖存者的 1 張傷口卡',
      options: wounded.map((w) => ({
        value: w.id,
        label: w.name,
        detail: `Wounds: ${w.wounds_count}`,
      })),
      onSelect: (targetSurvivorId) => {
        runCoreIntent(() =>
          engine.performAction(ENGINE_ACTIONS.SKILL_MEDIC, { targetSurvivorId })
        );
      },
    });
  } else if (skillId === 'destiny') {
    if (uiState.lastSearchDrawnCards.length === 0) return;
    modalController.openSkillPickerModal({
      title: '🃏 Destiny · 選擇棄置重抽卡牌',
      subtitle: '棄置剛抽到的 1 張裝備卡並免費重抽 1 張',
      options: uiState.lastSearchDrawnCards.map((cid) => ({
        value: cid,
        label: lookupEquipmentDef(catalogs.equipment, cid)?.name || cid,
        detail: cid,
      })),
      onSelect: (discardCardId) => {
        runCoreIntent(() =>
          engine.performAction(ENGINE_ACTIONS.SKILL_DESTINY, { discardCardId })
        );
      },
    });
  } else if (skillId === '1_reroll_per_turn' || skillId === 'lucky') {
    // Bug Fix #7: Pass real total_dice from last combat roll (or prompt 1..6 if none) and replay on #dice-stage
    const dispatchReroll = (diceCount) => {
      const res = runCoreIntent(() =>
        engine.performAction(ENGINE_ACTIONS.SKILL_REROLL, { diceCount })
      );
      if (res && Array.isArray(res.rolls) && res.rolls.length > 0) {
        const meta = uiState.lastCombatRoll;
        const accuracy = meta?.accuracy || 4;
        const rollBonus = meta?.rollBonus || 0;
        const hits = res.rolls.filter((r) => Math.min(6, r + rollBonus) >= accuracy).length;
        vfxController.showDiceRoll(
          {
            rolls: res.rolls,
            accuracy,
            roll_bonus: rollBonus,
            hits,
            weapon_ids: [...(meta?.weaponIds || []), 'REROLL'],
            zone_id: meta?.zoneId || active.zone_id,
          },
          engine.getSnapshot().mission_meta
        );
      }
    };

    if (uiState.lastCombatRoll && uiState.lastCombatRoll.totalDice >= 1) {
      dispatchReroll(uiState.lastCombatRoll.totalDice);
    } else {
      modalController.openSkillPickerModal({
        title: '🎲 重擲骰子 / Re-Roll Dice',
        subtitle: '請選擇本次要重擲的骰子數量（1–6 顆）：',
        options: [1, 2, 3, 4, 5, 6].map((n) => ({
          value: n,
          label: `${n} 顆骰子 / ${n} ${n === 1 ? 'Die' : 'Dice'}`,
          detail: `${n}d6`,
        })),
        onSelect: (count) => dispatchReroll(Number(count)),
      });
    }
  }
}

// =========================================================================
// BOARD INTERACTION ROUTERS
// =========================================================================

function selectOrActivateSurvivorFromBoard(survivorId, clickPos = null) {
  const snap = engine.getSnapshot();
  const target = snap.survivors.find((s) => s.id === survivorId);
  if (!target) return;

  closeAllPopovers();
  uiState.inspectedSurvivorId = survivorId;

  if (
    snap.current_phase === 'STATE_02_PLAYERS_PHASE' &&
    snap.active_survivor_id === null &&
    target.is_alive &&
    !target.has_activated_this_turn
  ) {
    runCoreIntent(() => engine.activateSurvivor(survivorId));
  }

  renderActiveMatch();

  const freshSnap = engine.getSnapshot();
  if (
    freshSnap.current_phase === 'STATE_02_PLAYERS_PHASE' &&
    freshSnap.active_survivor_id === survivorId
  ) {
    openRadialMenuForActive(clickPos);
  }
}

function handleBoardZoneClick(zoneId, clickPos) {
  const snap = engine.getSnapshot();

  if (uiState.mode === 'move') {
    const hl = computeMoveHighlights(snap);
    const info = hl?.get(zoneId);
    if (info) {
      closeAllPopovers();
      runCoreIntent(() =>
        engine.performAction(ENGINE_ACTIONS.MOVE, {
          targetZoneOrPath: info.path,
          useFreeMove: info.useFree,
        })
      );
      return;
    }
    closeAllPopovers();
    renderActiveMatch();
    return;
  }

  if (uiState.mode === 'drive') {
    const hl = computeDriveHighlights(snap);
    const info = hl?.get(zoneId);
    if (info) {
      closeAllPopovers();
      runCoreIntent(() =>
        engine.performAction(ENGINE_ACTIONS.DRIVE_A_CAR, { pathZoneIds: info.path })
      );
      return;
    }
    closeAllPopovers();
    renderActiveMatch();
    return;
  }

  if (uiState.mode === 'combat') {
    const hl = computeCombatHighlights(snap);
    const info = hl?.get(zoneId);
    if (info) {
      const active = snap.survivors.find((s) => s.id === snap.active_survivor_id);
      const useFreeCombat = (active?.free_actions?.combat || 0) > 0;
      const weaponSlotIndices = [...uiState.combatSelectedSlots];
      const mode = uiState.combatMode;
      closeAllPopovers();
      if (mode === 'melee') {
        runCoreIntent(() =>
          engine.performAction(ENGINE_ACTIONS.MELEE_COMBAT, {
            weaponSlotIndices,
            useFreeCombat,
          })
        );
      } else {
        runCoreIntent(() =>
          engine.performAction(ENGINE_ACTIONS.RANGED_COMBAT, {
            weaponSlotIndices,
            targetZoneId: zoneId,
            useFreeCombat,
          })
        );
      }
      return;
    }
    closeAllPopovers();
    renderActiveMatch();
    return;
  }

  if (uiState.mode === 'building_order') {
    if (
      uiState.buildingOrderRooms.includes(zoneId) &&
      !uiState.buildingOrderPicked.includes(zoneId)
    ) {
      uiState.buildingOrderPicked.push(zoneId);
      if (uiState.buildingOrderPicked.length === uiState.buildingOrderRooms.length) {
        const order = [...uiState.buildingOrderPicked];
        closeAllPopovers();
        resolveBuildingOrderChoice(order);
      } else {
        renderBuildingOrderBar();
        renderActiveMatch();
      }
    }
    return;
  }

  // Idle mode: select active survivor in zone (or first alive here); teammates switch cleanly in right sidebar
  const aliveHere = snap.survivors.filter((s) => s.is_alive && s.zone_id === zoneId);
  if (aliveHere.length >= 1) {
    const preferred =
      aliveHere.find((s) => s.id === snap.active_survivor_id) ||
      aliveHere.find((s) => !s.has_activated_this_turn) ||
      aliveHere[0];
    selectOrActivateSurvivorFromBoard(preferred.id, clickPos);
    return;
  }

  closeAllPopovers();
  renderActiveMatch();
}

function handleBoardDoorClick(_doorId, targetZoneId) {
  if (uiState.mode === 'door') {
    closeAllPopovers();
    executeOpenDoor(targetZoneId);
  } else if (uiState.mode === 'lock_door') {
    closeAllPopovers();
    runCoreIntent(() =>
      engine.performAction(ENGINE_ACTIONS.SKILL_LOCK_IT_DOWN, { targetZoneId })
    );
  }
}

// =========================================================================
// REACTIVE PENDING_INPUT MODALS, CHARACTER ID PAGE & GAME OVER OVERLAY
// =========================================================================

function resolveBuildingOrderChoice(order) {
  const snap = engine.getSnapshot();
  if (snap.pending_input?.prompt_type === 'BUILDING_SPAWN_ROOM_ORDER') {
    handleResolvePendingInput(order);
  } else {
    runCoreIntent(() => engine.resolveBuildingSpawn(order));
  }
}

function handleResolvePendingInput(choice) {
  const res = runCoreIntent(() => engine.resolvePendingInput(choice));
  if (res === null) return;

  const freshSnap = engine.getSnapshot();
  if (freshSnap.current_phase === 'STATE_99_GAME_OVER') {
    renderGameOverOverlay(freshSnap);
    return;
  }

  // If still in Zombies' Phase / End Phase and no further pending input, resume cleanly
  const zombiePhases = new Set([
    'STATE_03A_ZOMBIE_ACT_1',
    'STATE_03B_RUNNER_ACT_2',
    'STATE_03C_ZOMBIE_SPAWN',
    'STATE_04_END_PHASE',
  ]);
  if (freshSnap.pending_input === null && zombiePhases.has(freshSnap.current_phase)) {
    runZombieAndEndPhase();
  }
}

function syncPendingInputUi(snap) {
  if (!snap || !modalController) return;

  if (snap.pending_input === null) {
    if (modalController.getCurrentPendingKey() !== null) {
      modalController.close(true);
    }
    return;
  }

  const pending = snap.pending_input;

  if (pending.prompt_type === 'BUILDING_SPAWN_ROOM_ORDER') {
    const rooms = pending.payload?.room_zone_ids || [];
    if (uiState.mode !== 'building_order' || uiState.buildingOrderRooms.join(',') !== rooms.join(',')) {
      closeAllPopovers({ keepBuildingOrder: true });
      uiState.mode = 'building_order';
      uiState.buildingOrderRooms = [...rooms];
      uiState.buildingOrderPicked = [];
      renderBuildingOrderBar();
    }
    return;
  }

  const pendingKey = JSON.stringify(pending);
  if (modalController.getCurrentPendingKey() === pendingKey && modalController.isOpen()) {
    return;
  }

  closeAllPopovers();
  modalController.openPendingInputModal({
    pendingInput: pending,
    pendingKey,
    snap,
    catalogs,
    onPulseZones: (zoneIds) => {
      for (const zid of zoneIds) {
        vfxController.playZonePulse(zid, 'crisis', snap.mission_meta);
      }
    },
    onResolve: (choice) => handleResolvePendingInput(choice),
  });
}

function openCharacterIdSubpage(survivorId) {
  if (!engine || !modalController) return;
  closeAllPopovers();
  const snap = engine.getSnapshot();
  modalController.openCharacterIdPage({
    overlayEl: charIdOverlayEl,
    snap,
    catalogs,
    roster: engine.getSurvivorRoster(),
    initialSurvivorId: survivorId || uiState.inspectedSurvivorId,
    onClose: () => {
      renderActiveMatch();
    },
  });
}

function renderGameOverOverlay(snap) {
  if (!snap || !gameOverOverlayEl) return;

  const isGameOver =
    snap.current_phase === 'STATE_99_GAME_OVER' || Boolean(snap.game_over);
  if (!isGameOver) {
    gameOverOverlayEl.hidden = true;
    return;
  }

  closeAllPopovers();
  modalController?.close(true);

  const goPayload = uiState.lastGameOverPayload || {};
  const outcome =
    goPayload.outcome ||
    snap.game_over?.outcome ||
    (snap.game_over_reason === 'MISSION_VICTORY' ? 'WIN' : 'LOSS');
  const isWin = outcome === 'WIN';
  const reason =
    goPayload.reason ||
    snap.game_over?.reason ||
    snap.game_over_reason ||
    (isWin ? 'MISSION_VICTORY' : 'ALL_SURVIVORS_DEAD');

  const reasonLabels = {
    MISSION_VICTORY: '全體目標達成，成功撤離！ / All Mission Objectives Completed!',
    ALL_SURVIVORS_DEAD: '全體倖存者皆已陣亡 / All Survivors Eliminated',
    SURVIVOR_DIED_LOSS_CONDITION: '關鍵倖存者陣亡導致任務失敗 / Critical Survivor Lost',
  };

  gameOverOverlayEl.innerHTML = '';
  const card = el('div', `game-over-card ${isWin ? 'is-win' : 'is-loss'}`);
  card.dataset.outcome = outcome;

  card.append(
    el('div', 'game-over-kicker', `M${snap.mission?.mission_id ?? '--'} · ${snap.mission_meta?.name ?? 'Mission'}`),
    el('h1', 'game-over-title', isWin ? 'MISSION COMPLETE' : 'YOU DIE'),
    el('div', 'game-over-reason', reasonLabels[reason] || String(reason))
  );

  const aliveCount = (snap.survivors || []).filter((s) => s.is_alive).length;
  const totalCount = (snap.survivors || []).length;

  const statsRow = el('div', 'game-over-stats');
  const mkStat = (lbl, val) => {
    const box = el('div', 'go-stat-box');
    box.append(el('span', 'go-stat-lbl', lbl), el('span', 'go-stat-val', val));
    return box;
  };
  statsRow.append(
    mkStat('存活回合 / Turns', String(snap.turn_number ?? 1)),
    mkStat('擊殺喪屍 / Kills', String(uiState.sessionKills)),
    mkStat('生還隊員 / Survivors', `${aliveCount} / ${totalCount}`)
  );
  card.appendChild(statsRow);

  const squadRow = el('div', 'game-over-squad');
  for (const s of snap.survivors || []) {
    squadRow.appendChild(
      el(
        'span',
        `go-surv-pill ${s.is_alive ? 'is-alive' : 'is-dead'}`,
        `${s.is_alive ? '♥' : '☠'} ${s.name} (${s.xp || 0} XP)`
      )
    );
  }
  card.appendChild(squadRow);

  const actions = el('div', 'game-over-actions');
  const btnRestart = el('button', 'btn-primary-sm', '🔄 重新開始 / Restart Mission');
  btnRestart.type = 'button';
  btnRestart.id = 'btn-gameover-restart';
  btnRestart.addEventListener('click', () => {
    gameOverOverlayEl.hidden = true;
    launchMission(uiState.lastLaunchedMissionId, uiState.lastLaunchedSurvivorIds);
  });

  const btnTitle = el('button', 'btn-secondary-sm', '🏠 返回主畫面 / Return to Title');
  btnTitle.type = 'button';
  btnTitle.id = 'btn-gameover-title';
  btnTitle.addEventListener('click', () => {
    gameOverOverlayEl.hidden = true;
    clearBanner();
    createFreshEngine();
    setScreen('title');
  });

  actions.append(btnRestart, btnTitle);
  card.appendChild(actions);

  gameOverOverlayEl.appendChild(card);
  gameOverOverlayEl.hidden = false;
}

// ---- Launch & Render Active Match ----
function launchMission(missionId, survivorIds) {
  clearBanner();
  closeAllPopovers();
  try {
    uiState.logEntries = [];
    uiState.lastLaunchedMissionId = missionId;
    uiState.lastLaunchedSurvivorIds = [...survivorIds];

    createFreshEngine();
    setScreen('match');

    engine.startMission(missionId, survivorIds);
    const snapAfterStart = engine.getSnapshot();
    const firstAlive = snapAfterStart.survivors.find((s) => s.is_alive);
    if (firstAlive) {
      engine.activateSurvivor(firstAlive.id);
      uiState.inspectedSurvivorId = firstAlive.id;
    } else {
      uiState.inspectedSurvivorId = null;
    }

    renderActiveMatch();
    mapRenderer.fitToStage({ resetOrientation: true });
    autoSaveCurrentMatch();
  } catch (err) {
    showBanner(`Core Error: ${err?.message || String(err)}`);
  }
}

function renderActiveMatch() {
  if (!engine || uiState.screen !== 'match') return;
  const snap = engine.getSnapshot();

  const validInspected = snap.survivors.some((s) => s.id === uiState.inspectedSurvivorId)
    ? uiState.inspectedSurvivorId
    : snap.active_survivor_id || snap.survivors[0]?.id || null;
  uiState.inspectedSurvivorId = validInspected;

  // Section 3.1: Reactive PENDING_INPUT interactive decision modals (replaces raw JSON banner dumps)
  syncPendingInputUi(snap);

  // Section 3.4: End-of-Game screens (MISSION COMPLETE / YOU DIE)
  if (snap.current_phase === 'STATE_99_GAME_OVER' || snap.game_over) {
    renderGameOverOverlay(snap);
  }

  const viewOpts = {
    inspectedSurvivorId: uiState.inspectedSurvivorId,
    moveHighlights: uiState.mode === 'move' ? computeMoveHighlights(snap) : null,
    driveHighlights: uiState.mode === 'drive' ? computeDriveHighlights(snap) : null,
    doorHighlights:
      uiState.mode === 'door'
        ? computeDoorHighlights(snap, false)
        : uiState.mode === 'lock_door'
          ? computeDoorHighlights(snap, true)
          : null,
    combatHighlights: uiState.mode === 'combat' ? computeCombatHighlights(snap) : null,
    buildingOrderHighlights:
      uiState.mode === 'building_order'
        ? { rooms: uiState.buildingOrderRooms, pickedOrder: uiState.buildingOrderPicked }
        : null,
  };

  mapRenderer.render(snap, viewOpts);

  if (uiState.mode === 'combat') {
    renderCombatBar(snap);
  }

  renderSidebar({
    scrollBodyEl: sidebarScrollBodyEl,
    pinnedFooterEl: sidebarPinnedFooterEl,
    snap,
    catalogs,
    roster: engine.getSurvivorRoster(),
    inspectedSurvivorId: uiState.inspectedSurvivorId,
    freeReorganizeAvailable:
      Boolean(snap.active_survivor_id) &&
      uiState.freeReorganizeForSurvivorId === snap.active_survivor_id,
    lastSearchDrawnCards: uiState.lastSearchDrawnCards,
    callbacks: {
      onCycleSurvivor: (delta) => {
        const list = snap.survivors || [];
        if (list.length === 0) return;
        const idx = Math.max(
          0,
          list.findIndex((s) => s.id === uiState.inspectedSurvivorId)
        );
        const nextIdx = (idx + delta + list.length) % list.length;
        uiState.inspectedSurvivorId = list[nextIdx].id;
        closeAllPopovers();
        renderActiveMatch();
      },
      onSelectSquadMate: (mateId) => {
        selectOrActivateSurvivorFromBoard(mateId, null);
      },
      onOpenCharacterId: (survivorId) => {
        openCharacterIdSubpage(survivorId);
      },
      onActivateSurvivor: (survivorId) => {
        closeAllPopovers();
        runCoreIntent(() => engine.activateSurvivor(survivorId));
        uiState.inspectedSurvivorId = survivorId;
        renderActiveMatch();
      },
      onAdvanceSurvivor: handleAdvanceSurvivor,
      onEndPlayersPhase: handleEndPlayersPhase,
      onResumeZombiePhase: handleResumeZombiePhase,
      onOpenFreeReorganize: () => openTradeModalForActive('free_search'),
      onOpenCraftModal: (recipeId) => openCraftModalForActive(recipeId),
      onReloadWeapon: (handSlotIndex) => {
        runCoreIntent(() => engine.performAction(ENGINE_ACTIONS.RELOAD, { handSlotIndex }));
      },
      onTriggerSkill: handleTriggerActiveSkill,
    },
  });
}

function handleAdvanceSurvivor() {
  clearBanner();
  closeAllPopovers();
  try {
    const snap = engine.getSnapshot();
    if (snap.active_survivor_id !== null) {
      engine.endSurvivorActivation();
    }
    const nextSnap = engine.getSnapshot();
    const nextUnactivated = nextSnap.survivors.find(
      (s) => s.is_alive && !s.has_activated_this_turn
    );
    if (nextUnactivated) {
      engine.activateSurvivor(nextUnactivated.id);
      uiState.inspectedSurvivorId = nextUnactivated.id;
    }
    renderActiveMatch();
  } catch (err) {
    showBanner(`Core Error: ${err?.message || String(err)}`);
  }
}

function handleEndPlayersPhase() {
  clearBanner();
  closeAllPopovers();
  try {
    engine.endPlayersPhase();
    runZombieAndEndPhase();
  } catch (err) {
    showBanner(`Core Error: ${err?.message || String(err)}`);
  }
}

function handleResumeZombiePhase() {
  clearBanner();
  closeAllPopovers();
  try {
    runZombieAndEndPhase();
  } catch (err) {
    showBanner(`Core Error: ${err?.message || String(err)}`);
  }
}

function runZombieAndEndPhase() {
  const zRes = engine.advanceZombiesPhaseToEnd();
  if (zRes.status === 'PENDING_INPUT') {
    renderActiveMatch();
    return;
  }
  const snap = engine.getSnapshot();
  if (snap.current_phase === 'STATE_04_END_PHASE') {
    engine.advanceEndPhase({ autoBeginPlayersPhase: true });
    const nextTurnSnap = engine.getSnapshot();
    const firstAlive = nextTurnSnap.survivors.find((s) => s.is_alive);
    if (firstAlive && nextTurnSnap.current_phase === 'STATE_02_PLAYERS_PHASE') {
      engine.activateSurvivor(firstAlive.id);
      uiState.inspectedSurvivorId = firstAlive.id;
    }
  }
  renderActiveMatch();
}

// ---- Wire Controls & Boot ----
function bindStaticEvents() {
  btnBannerDismiss.addEventListener('click', clearBanner);

  btnNewGame.addEventListener('click', () => {
    tryLockLandscape();
    openWizard();
  });

  if (btnLoadGame) {
    btnLoadGame.addEventListener('click', () => {
      tryLockLandscape();
      try {
        const saved = SaveManager.load();
        if (!saved) {
          refreshTitleLoadButton();
          showBanner('尚無可用存檔 / No Save Found.');
          return;
        }
        resumeFromSavePayload(saved);
      } catch (err) {
        showBanner(`讀取存檔失敗 / Load Error: ${err?.message || String(err)}`);
        refreshTitleLoadButton();
      }
    });
  }

  btnWizardCancel.addEventListener('click', () => {
    clearBanner();
    setScreen('title');
  });

  btnWizardBack.addEventListener('click', () => {
    if (uiState.wizardStep > 1) {
      uiState.wizardStep -= 1;
      renderWizard();
    }
  });

  btnWizardNext.addEventListener('click', () => {
    if (uiState.wizardStep < 3) {
      uiState.wizardStep += 1;
      if (uiState.wizardStep === 3) {
        const roster = getAvailableRoster().map((s) => s.id);
        if (uiState.selectedSurvivorIds.length !== uiState.selectedSurvivorCount) {
          uiState.selectedSurvivorIds = roster.slice(0, uiState.selectedSurvivorCount);
        }
      }
      renderWizard();
    }
  });

  btnWizardRandom.addEventListener('click', randomizeSurvivorSelection);

  btnWizardStart.addEventListener('click', () => {
    tryLockLandscape();
    launchMission(uiState.selectedMissionId, uiState.selectedSurvivorIds);
  });

  // Camera toolbar
  btnCamReset.addEventListener('click', () => mapRenderer.resetView());
  btnCamZoomOut.addEventListener('click', () => mapRenderer.zoomBy(1 / 1.18));
  btnCamZoomIn.addEventListener('click', () => mapRenderer.zoomBy(1.18));
  btnCamRotL.addEventListener('click', () => mapRenderer.rotateBy(-90));
  btnCamRotR.addEventListener('click', () => mapRenderer.rotateBy(90));
  btnCamTilt.addEventListener('click', () => mapRenderer.toggleTilt());

  // Prevent clicks & touches inside floating overlays from bleeding to background map / dismiss
  for (const overlay of [
    radialMenuEl,
    vehiclePopoverEl,
    moreSubmenuEl,
    combatBarEl,
    buildingOrderBarEl,
    spawnFlashSlotEl,
  ]) {
    overlay.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    overlay.addEventListener('touchstart', (ev) => ev.stopPropagation(), { passive: false });
    overlay.addEventListener('click', (ev) => ev.stopPropagation());
  }

  // Clicking empty stage background dismisses popovers (or skips non-crisis spawn flash)
  leftStageEl.addEventListener('click', (ev) => {
    if (
      ev.target.closest(
        '.radial-menu, .popover-card, .combat-bar, .building-order-bar, .camera-toolbar, .hud-top-right, .floating-drawer, .system-menu-backdrop, .spawn-flash-slot, .dice-stage'
      )
    ) {
      return;
    }
    if (!spawnFlashSlotEl.hidden && !spawnFlashSlotEl.querySelector('.is-crisis')) {
      vfxController.skipCurrentOverlay();
    }
    if (uiState.mode !== 'building_order') {
      closeAllPopovers();
      renderActiveMatch();
    }
  });

  // Top-right HUD drawers & system menu
  btnToggleLog.addEventListener('click', () => setLogDrawerOpen(!uiState.logDrawerOpen));
  btnCloseLog.addEventListener('click', () => setLogDrawerOpen(false));

  btnToggleSystem.addEventListener('click', () => setSystemMenuOpen(!uiState.systemMenuOpen));
  btnCloseSystem.addEventListener('click', () => setSystemMenuOpen(false));
  systemMenuBackdropEl.addEventListener('click', (ev) => {
    if (ev.target === systemMenuBackdropEl) setSystemMenuOpen(false);
  });

  if (btnSysSaveNow) {
    btnSysSaveNow.addEventListener('click', () => {
      setSystemMenuOpen(false);
      autoSaveCurrentMatch({ showToast: true });
    });
  }

  if (btnSysExportSave) {
    btnSysExportSave.addEventListener('click', () => {
      setSystemMenuOpen(false);
      try {
        const payload = engine.exportSavePayload();
        const filename = SaveManager.downloadJsonBackup(payload);
        showBanner(`📤 已匯出存檔 / Exported: ${filename}`, 'info');
      } catch (err) {
        showBanner(`匯出失敗 / Export Error: ${err?.message || String(err)}`);
      }
    });
  }

  if (btnSysImportSave && inputImportSave) {
    btnSysImportSave.addEventListener('click', () => {
      inputImportSave.value = '';
      inputImportSave.click();
    });
    inputImportSave.addEventListener('change', async (ev) => {
      const file = ev.target?.files?.[0];
      if (!file) return;
      setSystemMenuOpen(false);
      try {
        const text = await file.text();
        const payload = SaveManager.parseUploadedJson(text);
        resumeFromSavePayload(payload);
        showBanner(`📥 已載入存檔 / Imported: ${file.name}`, 'info');
      } catch (err) {
        showBanner(`匯入失敗 / Import Error: ${err?.message || String(err)}`);
      }
    });
  }

  btnSysSpeed.addEventListener('click', () => {
    uiState.speedMode = uiState.speedMode === '1x' ? '2x' : '1x';
    btnSysSpeed.textContent = `⏩ 動畫速度 / Speed: ${uiState.speedMode}`;
    vfxController.setSpeedMultiplier(uiState.speedMode === '2x' ? 2 : 1);
  });

  btnSysRestart.addEventListener('click', () => {
    setSystemMenuOpen(false);
    launchMission(uiState.lastLaunchedMissionId, uiState.lastLaunchedSurvivorIds);
  });

  btnSysTitle.addEventListener('click', () => {
    setSystemMenuOpen(false);
    clearBanner();
    createFreshEngine();
    setScreen('title');
  });

  window.addEventListener('resize', () => {
    if (uiState.screen === 'match' && mapRenderer) {
      mapRenderer.fitToStage({ resetOrientation: false });
    }
  });
}

async function boot() {
  btnNewGame.disabled = true;
  if (btnLoadGame) btnLoadGame.disabled = true;
  tryLockLandscape();
  bindStaticEvents();

  mapRenderer = new MapRenderer({
    stageEl: leftStageEl,
    boardWorldEl,
    tilesLayerEl,
    boardOverlayEl,
    onSelectSurvivor: (survivorId, info) => {
      selectOrActivateSurvivorFromBoard(survivorId, info);
    },
    onZoneClick: (zoneId, info) => {
      handleBoardZoneClick(zoneId, info);
    },
    onDoorClick: (doorId, targetZoneId) => {
      handleBoardDoorClick(doorId, targetZoneId);
    },
    onVehicleClick: (carId, info) => {
      openVehiclePopover(carId, info);
    },
    onCameraChange: ({ scale, isTilted }) => {
      camZoomReadoutEl.textContent = `${Math.round(scale * 100)}%`;
      btnCamTilt.classList.toggle('is-active', Boolean(isTilted));
    },
  });

  vfxController = new VfxController({
    leftStageEl,
    diceStageEl,
    spawnFlashEl: spawnFlashSlotEl,
    deathCutinEl,
    mapRenderer,
  });

  modalController = new ModalController({
    backdropEl: modalBackdropEl,
    containerEl: modalContainerEl,
  });

  try {
    validatedGameData = await loadAllFromBrowser('./data');
    createFreshEngine();
    btnNewGame.disabled = false;
    refreshTitleLoadButton();
    titleBootStatusEl.textContent = `Season 1 資料已驗證 · ${engine.getMissionList().length} Missions · Ready`;
  } catch (err) {
    titleBootStatusEl.textContent = '資料載入失敗 / Boot Failed';
    showBanner(`Boot Error: ${err?.message || String(err)}`);
  }
}

boot();
