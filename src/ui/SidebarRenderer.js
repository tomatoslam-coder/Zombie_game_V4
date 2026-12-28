/**
 * Zombicide V4 — Unified Right Tactical Sidebar Renderer (M2B-2, Strictly Dumb UI)
 *
 * Pure presentation renderer consuming ONLY `engine.getSnapshot()` and read-only
 * catalogs (`equipment`, `skills`). Stores zero game state.
 *
 * Fix #6: 100% XSS-safe DOM creation (`textContent` for all dynamic strings — zero unsafe innerHTML).
 * Section 3.5 & 3.6: Auto-detected 0-AP Craft buttons, Post-Search Free Reorganize quick chip,
 * Active Skill trigger buttons, and Reload (1 AP) quick action on unloaded hand weapons.
 */

import { AssetRegistry, applyImageAsset } from './AssetRegistry.js';

const PHASE_LABELS = Object.freeze({
  STATE_00_SETUP: '設定中 / Setup',
  STATE_01_TURN_START: '回合開始 / Turn Start',
  STATE_02_PLAYERS_PHASE: "玩家階段 / Players' Phase",
  STATE_03A_ZOMBIE_ACT_1: '喪屍行動 / Zombie Act',
  STATE_03B_RUNNER_ACT_2: '奔跑者行動 / Runner Act',
  STATE_03C_ZOMBIE_SPAWN: '喪屍生成 / Zombie Spawn',
  STATE_04_END_PHASE: '回合結束 / End Phase',
  STATE_99_GAME_OVER: '遊戲結束 / Game Over',
});

function el(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = String(text);
  return node;
}

export function lookupEquipmentDef(equipmentCatalog, cardId) {
  if (!equipmentCatalog || !cardId) return null;
  const normalized = cardId === 'sawed_off' ? 'sawed_off_shotgun' : cardId;
  const all = [
    ...(equipmentCatalog.items || []),
    ...(equipmentCatalog.derived_items || []),
  ];
  return all.find((item) => item.id === normalized || item.id === cardId) || null;
}

export function resolveSkillMeta(skillCatalog, rawSkill) {
  const key = String(rawSkill || '').trim();
  if (!key) return { id: '', name: '', description: '' };
  if (skillCatalog && skillCatalog[key]) {
    return skillCatalog[key];
  }
  const lower = key.toLowerCase();
  if (skillCatalog) {
    for (const entry of Object.values(skillCatalog)) {
      if (
        entry.name.toLowerCase() === lower ||
        (Array.isArray(entry.aliases) && entry.aliases.some((a) => a.toLowerCase() === lower))
      ) {
        return entry;
      }
    }
  }
  return { id: lower, name: key.replace(/_/g, ' '), description: '' };
}

export function formatEquipmentStats(def) {
  if (!def) return '';
  if (Array.isArray(def.profiles) && def.profiles.length > 0) {
    return def.profiles
      .map((p) => {
        const range = p.range_min === p.range_max ? `R${p.range_min}` : `R${p.range_min}-${p.range_max}`;
        if (p.damage === 'kill_all') {
          return `${range} · KILL ALL`;
        }
        return `${range} · ${p.dice}d · ${p.accuracy}+ · D${p.damage}`;
      })
      .join(' / ');
  }
  if (def.active_in_bag) return '被動道具 / Active in Bag';
  if (def.combine_with) return `可合成 / Craft + ${def.combine_with.replace(/_/g, ' ')}`;
  return def.category ? def.category.toUpperCase() : '';
}

/**
 * Compute exact horizontal percentage along BG_DANGER_BAR.png (44 discrete numbered slots: 0..43).
 * @param {number} xp
 * @returns {{ clampedXp: number, markerPercent: number, progressPercent: number }}
 */
export function computeDangerTrackMetrics(xp) {
  const clampedXp = Math.max(0, Math.min(43, Math.floor(Number(xp) || 0)));
  const markerPercent = ((clampedXp + 0.5) / 44) * 100;
  const progressPercent = ((clampedXp + 1) / 44) * 100;
  return { clampedXp, markerPercent, progressPercent };
}

export function formatNextDangerHint(xp) {
  const val = Math.max(0, Math.floor(Number(xp) || 0));
  if (val < 7) return `差 ${7 - val} → 黃`;
  if (val < 19) return `差 ${19 - val} → 橙`;
  if (val < 43) return `差 ${43 - val} → 紅`;
  return 'MAX';
}

/**
 * Build the official BG_DANGER_BAR.png + sliding MARKER.png functional XP progress bar.
 * @param {number} xp
 * @param {string} dangerLevel
 * @param {'sidebar'|'char-id'} [variant='sidebar']
 * @returns {HTMLElement}
 */
export function createDangerBarElement(xp, dangerLevel = 'BLUE', variant = 'sidebar') {
  const { clampedXp, markerPercent, progressPercent } = computeDangerTrackMetrics(xp);
  const dangerKey = String(dangerLevel || 'BLUE').toLowerCase();

  const wrap = el('div', `danger-bar-widget danger-bar-${variant} danger-lvl-${dangerKey}`);
  wrap.dataset.xp = String(clampedXp);
  wrap.dataset.markerPct = markerPercent.toFixed(2);

  const stage = el('div', 'danger-bar-stage');

  const trackImg = el('img', 'danger-bar-track-img');
  trackImg.alt = `Danger Level Track (${clampedXp}/43 XP)`;
  trackImg.draggable = false;
  applyImageAsset(trackImg, AssetRegistry.getUiAsset('bg_danger_bar'));

  // Subtle lit highlight from 0 up to current XP + soft dim over unreached range
  const litBar = el('div', 'danger-bar-lit');
  litBar.style.width = `${progressPercent.toFixed(2)}%`;

  const unreached = el('div', 'danger-bar-unreached');
  unreached.style.left = `${progressPercent.toFixed(2)}%`;

  const markerImg = el('img', 'danger-bar-marker-img');
  markerImg.alt = `XP Marker (${clampedXp})`;
  markerImg.draggable = false;
  markerImg.style.left = `${markerPercent.toFixed(2)}%`;
  applyImageAsset(markerImg, AssetRegistry.getUiAsset('marker'));

  stage.append(trackImg, litBar, unreached, markerImg);
  wrap.appendChild(stage);
  return wrap;
}

// ============================================================================
// SHARED FLOATING SKILL DESCRIPTION TOOLTIP POPOVER (Sidebar + Character ID)
// ============================================================================

let _skillTooltipEl = null;
let _skillTooltipAnchor = null;
let _skillTooltipGlobalBound = false;

function ensureSkillTooltipElement() {
  if (_skillTooltipEl && document.body.contains(_skillTooltipEl)) {
    return _skillTooltipEl;
  }
  const tip = el('div', 'skill-tooltip-popover');
  tip.id = 'skill-tooltip-popover';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  tip.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  tip.addEventListener('click', (ev) => ev.stopPropagation());
  document.body.appendChild(tip);
  _skillTooltipEl = tip;

  if (!_skillTooltipGlobalBound) {
    _skillTooltipGlobalBound = true;
    document.addEventListener('pointerdown', (ev) => {
      if (!_skillTooltipEl || _skillTooltipEl.hidden) return;
      if (_skillTooltipEl.contains(ev.target)) return;
      if (_skillTooltipAnchor && _skillTooltipAnchor.contains(ev.target)) return;
      dismissSkillTooltip();
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') dismissSkillTooltip();
    });
  }
  return _skillTooltipEl;
}

export function dismissSkillTooltip() {
  if (_skillTooltipEl) {
    _skillTooltipEl.hidden = true;
    _skillTooltipEl.innerHTML = '';
  }
  if (_skillTooltipAnchor) {
    _skillTooltipAnchor.classList.remove('is-tooltip-open');
    _skillTooltipAnchor = null;
  }
}

/**
 * Show or toggle a floating skill description tooltip anchored near `anchorEl`.
 * @param {HTMLElement} anchorEl
 * @param {{ name: string, description: string, tierKey?: string, tierLabel?: string, isUnlocked?: boolean }} meta
 */
export function showSkillTooltip(anchorEl, { name, description, tierKey = 'blue', tierLabel = '', isUnlocked = true }) {
  if (!anchorEl || !name) return;
  const tip = ensureSkillTooltipElement();

  // Tapping the same skill again dismisses the tooltip
  if (!tip.hidden && _skillTooltipAnchor === anchorEl) {
    dismissSkillTooltip();
    return;
  }

  if (_skillTooltipAnchor && _skillTooltipAnchor !== anchorEl) {
    _skillTooltipAnchor.classList.remove('is-tooltip-open');
  }
  _skillTooltipAnchor = anchorEl;
  _skillTooltipAnchor.classList.add('is-tooltip-open');

  tip.innerHTML = '';
  tip.dataset.skillName = name;

  const head = el('div', 'skill-tooltip-head');
  if (tierLabel) {
    head.appendChild(el('span', `skill-tooltip-tier tier-${tierKey}`, tierLabel));
  }
  head.appendChild(el('span', 'skill-tooltip-name', name));
  head.appendChild(
    el('span', `skill-tooltip-status ${isUnlocked ? 'is-unlocked' : 'is-locked'}`, isUnlocked ? 'UNLOCKED' : 'LOCKED')
  );

  const body = el(
    'p',
    'skill-tooltip-desc',
    description && description.trim()
      ? description.trim()
      : 'Official Season 1 Survivor Skill.'
  );

  tip.append(head, body);
  tip.hidden = false;

  // Measure and position cleanly within viewport bounds
  const anchorRect = anchorEl.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  const pad = 12;

  let left = anchorRect.left + anchorRect.width / 2 - tipRect.width / 2;
  left = Math.max(pad, Math.min(vw - tipRect.width - pad, left));

  let top = anchorRect.top - tipRect.height - 10;
  if (top < pad) {
    top = anchorRect.bottom + 10;
  }
  if (top + tipRect.height > vh - pad) {
    top = Math.max(pad, vh - tipRect.height - pad);
  }

  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

/**
 * Detect available 0-AP crafting recipes for a survivor purely from their current snapshot slots.
 * @param {object} survivor
 * @returns {Array<{ recipeId: string, label: string, outputId: string }>}
 */
export function detectCraftableRecipes(survivor) {
  if (!survivor || !survivor.is_alive) return [];
  const ids = new Set(
    [...(survivor.hand_slots || []), ...(survivor.reserve_slots || [])]
      .filter((c) => c && !c.is_wound)
      .map((c) => c.card_id)
  );
  const recipes = [];
  if (ids.has('glass_bottle') && ids.has('gasoline')) {
    recipes.push({
      recipeId: 'craft_molotov',
      label: '🔥 合成燃燒瓶 (0 AP)',
      outputId: 'molotov',
    });
  }
  if (ids.has('rifle') && ids.has('scope')) {
    recipes.push({
      recipeId: 'craft_sniper_rifle',
      label: '🎯 合成狙擊槍 (0 AP)',
      outputId: 'sniper_rifle',
    });
  }
  return recipes;
}

function getActiveSkillActionSpec(skillId, survivor, snap, lastSearchDrawnCards) {
  const uses = survivor.skill_uses_this_turn || {};
  const inCar = survivor.in_car_id !== null;
  switch (skillId) {
    case 'ninja':
      return {
        skillId: 'ninja',
        label: survivor.ninja_active ? '🥷 Ninja: ON (0 噪音)' : '🥷 Ninja: OFF',
        active: Boolean(survivor.ninja_active),
        disabled: false,
      };
    case 'born_leader': {
      const hasRecipient = (snap.survivors || []).some(
        (s) => s.id !== survivor.id && s.is_alive && !s.has_activated_this_turn
      );
      return {
        skillId: 'born_leader',
        label: uses.born_leader >= 1 ? '已使用 / Born Leader' : '⚡ 贈送行動 / Born Leader',
        disabled: uses.born_leader >= 1 || !hasRecipient,
      };
    }
    case 'medic': {
      const hasWounded = (snap.survivors || []).some(
        (s) => s.is_alive && s.zone_id === survivor.zone_id && (s.wounds_count || 0) > 0
      );
      return {
        skillId: 'medic',
        label: uses.medic >= 1 ? '已使用 / Medic' : '➕ 治療同格 / Medic (0 AP)',
        disabled: uses.medic >= 1 || !hasWounded,
      };
    }
    case 'loud':
      return {
        skillId: 'loud',
        label: uses.loud >= 1 ? '已使用 / Loud' : '📢 虛擬噪音 / Loud (0 AP)',
        disabled: uses.loud >= 1,
      };
    case 'lock_it_down':
      return {
        skillId: 'lock_it_down',
        label: '🔒 關門 / Lock It Down (1 AP)',
        disabled: inCar || (survivor.ap_remaining || 0) < 1,
      };
    case 'destiny': {
      const hasDrawn = Array.isArray(lastSearchDrawnCards) && lastSearchDrawnCards.length > 0;
      return {
        skillId: 'destiny',
        label: uses.destiny >= 1 ? '已使用 / Destiny' : '🃏 重抽搜索卡 / Destiny',
        disabled: uses.destiny >= 1 || !hasDrawn,
      };
    }
    case '1_reroll_per_turn':
    case 'lucky':
      return {
        skillId,
        label:
          skillId === '1_reroll_per_turn' && uses.reroll >= 1
            ? '已使用 / Re-roll'
            : `🎲 重擲骰子 / ${skillId === 'lucky' ? 'Lucky' : 'Re-roll'}`,
        disabled: skillId === '1_reroll_per_turn' && uses.reroll >= 1,
      };
    default:
      return null;
  }
}

/**
 * Pure XSS-safe render function for the right scrollable sidebar + pinned bottom button.
 */
export function renderSidebar({
  scrollBodyEl,
  pinnedFooterEl,
  snap,
  catalogs,
  roster = [],
  inspectedSurvivorId,
  freeReorganizeAvailable = false,
  lastSearchDrawnCards = [],
  callbacks,
}) {
  if (!snap) return;

  const survivors = snap.survivors || [];
  const rosterById = new Map((roster || []).map((r) => [r.id, r]));
  const selectedSurvivor =
    survivors.find((s) => s.id === inspectedSurvivorId) ||
    survivors.find((s) => s.id === snap.active_survivor_id) ||
    survivors[0] ||
    null;

  const isSelectedActive =
    Boolean(selectedSurvivor) &&
    selectedSurvivor.id === snap.active_survivor_id &&
    snap.current_phase === 'STATE_02_PLAYERS_PHASE' &&
    selectedSurvivor.is_alive;

  const isInspectingNonActive =
    Boolean(selectedSurvivor) && selectedSurvivor.id !== snap.active_survivor_id;

  const canActivateSelected =
    Boolean(selectedSurvivor) &&
    snap.current_phase === 'STATE_02_PLAYERS_PHASE' &&
    snap.active_survivor_id === null &&
    selectedSurvivor.is_alive &&
    !selectedSurvivor.has_activated_this_turn;

  scrollBodyEl.innerHTML = '';

  // =========================================================================
  // 1. MISSION & GLOBAL TELEMETRY (XSS-Safe DOM)
  // =========================================================================
  const telemetryCard = el('section', 'sidebar-card telemetry-card');
  telemetryCard.dataset.sidebarSection = 'telemetry';
  const danger = String(snap.team_max_danger_level || 'BLUE').toUpperCase();
  const missionTitle = `M${snap.mission?.mission_id ?? '--'} · ${snap.mission_meta?.name ?? 'Mission'}`;
  const phaseText = PHASE_LABELS[snap.current_phase] || snap.current_phase;
  const noisePoolRem = snap.noise_token_pool_remaining ?? 18;
  const noisePoolMax = snap.noise_token_pool_max ?? 18;
  const miniPool = snap.miniature_pool || { walker: 0, runner: 0, fatty: 0, abomination: 0 };

  const telHeader = el('div', 'telemetry-header');
  const titleDiv = el('div', 'mission-title-text', missionTitle);
  titleDiv.title = missionTitle;
  const dangerBadge = el('span', `danger-badge danger-${danger.toLowerCase()}`, danger);
  telHeader.append(titleDiv, dangerBadge);

  const metaRow = el('div', 'telemetry-meta-row');
  metaRow.append(
    el('span', 'turn-pill', `Turn ${snap.turn_number}`),
    el('span', 'phase-pill', phaseText)
  );

  const poolsRow = el('div', 'telemetry-pools');
  const noiseChip = el('div', 'pool-chip');
  noiseChip.title = 'Physical Noise Token Pool Remaining (ADJ-06)';
  noiseChip.append(
    el('span', 'pool-label', '噪音池'),
    el('span', 'pool-value', `${noisePoolRem}/${noisePoolMax}`)
  );

  const miniChip = el('div', 'pool-chip pool-minis');
  miniChip.title = 'Remaining Physical Zombie Miniatures (ADJ-04)';
  for (const [k, v] of [
    ['W', miniPool.walker],
    ['R', miniPool.runner],
    ['F', miniPool.fatty],
    ['A', miniPool.abomination],
  ]) {
    const item = el('span', 'mini-item');
    item.append(el('b', '', k), document.createTextNode(String(v)));
    miniChip.appendChild(item);
  }

  poolsRow.append(noiseChip, miniChip);
  telemetryCard.append(telHeader, metaRow, poolsRow);
  scrollBodyEl.appendChild(telemetryCard);

  // =========================================================================
  // 2. MISSION OBJECTIVES CHECKLIST (XSS-Safe DOM)
  // =========================================================================
  const objCard = el('section', 'sidebar-card objectives-card');
  objCard.dataset.sidebarSection = 'objectives';
  const objectives = snap.mission?.objectives || [];
  const completedCount = objectives.filter((o) => o.completed).length;

  const objHeader = el('div', 'sidebar-section-title');
  objHeader.append(
    el('span', '', '任務目標 / Objectives'),
    el('span', 'section-count', `${completedCount}/${objectives.length}`)
  );
  objCard.appendChild(objHeader);

  const objList = el('ul', 'objectives-list');
  if (objectives.length > 0) {
    for (const obj of objectives) {
      const li = el('li', `objective-row${obj.completed ? ' is-done' : ''}`);
      const colorTag = obj.unlocks_door_color
        ? ` · 開鎖 ${String(obj.unlocks_door_color).toUpperCase()}`
        : obj.type && obj.type !== 'STANDARD'
          ? ` · ${String(obj.type).toUpperCase()}`
          : '';
      li.append(
        el('span', 'obj-check', obj.completed ? '✓' : '○'),
        el('span', 'obj-text', `${obj.id}${colorTag}`),
        el('span', 'obj-xp', `+${obj.xp_reward ?? 5} XP`)
      );
      objList.appendChild(li);
    }
  } else {
    const li = el('li', 'objective-row is-info');
    const exitNote = snap.mission_meta?.exit_zone_id
      ? `抵達撤離點 / Reach Exit (${snap.mission_meta.exit_zone_id})`
      : '達成任務撤離或物資條件 / Complete Mission Conditions';
    li.append(el('span', 'obj-check', '★'), el('span', 'obj-text', exitNote));
    objList.appendChild(li);
  }
  objCard.appendChild(objList);
  scrollBodyEl.appendChild(objCard);

  // =========================================================================
  // 3. SELECTED / ACTIVE SURVIVOR CARD (XSS-Safe DOM)
  // =========================================================================
  if (selectedSurvivor) {
    const survCard = el(
      'section',
      `sidebar-card survivor-card${isInspectingNonActive ? ' is-inspecting' : ' is-active-turn'}${
        !selectedSurvivor.is_alive ? ' is-dead' : ''
      }`
    );
    survCard.dataset.selectedSurvivorId = selectedSurvivor.id;

    // Header + Switcher (◀ / ▶)
    const header = el('div', 'survivor-switcher-row');
    const btnPrev = el('button', 'icon-nav-btn', '◀');
    btnPrev.type = 'button';
    btnPrev.id = 'btn-survivor-prev';
    btnPrev.title = 'Previous Survivor';
    btnPrev.addEventListener('click', () => callbacks.onCycleSurvivor(-1));

    const nameBlock = el('div', 'survivor-name-block');
    const nameLine = el('div', 'survivor-name-line');
    nameLine.append(
      el('span', 'survivor-name', selectedSurvivor.name),
      el('span', `survivor-danger-dot danger-${String(selectedSurvivor.danger_level || 'BLUE').toLowerCase()}`)
    );

    const badgesLine = el('div', 'survivor-badges-line');
    if (!selectedSurvivor.is_alive) {
      badgesLine.appendChild(el('span', 'status-pill pill-dead', '已陣亡 / DEAD'));
    } else if (selectedSurvivor.id === snap.active_survivor_id) {
      badgesLine.appendChild(el('span', 'status-pill pill-active', '行動中 / ACTIVE'));
    } else if (isInspectingNonActive) {
      badgesLine.appendChild(el('span', 'status-pill pill-inspecting', '檢視中 / INSPECTING'));
    }
    if (
      selectedSurvivor.is_alive &&
      selectedSurvivor.has_activated_this_turn &&
      selectedSurvivor.id !== snap.active_survivor_id
    ) {
      badgesLine.appendChild(el('span', 'status-pill pill-done', '已結束 / DONE'));
    }
    nameBlock.append(nameLine, badgesLine);

    const btnNext = el('button', 'icon-nav-btn', '▶');
    btnNext.type = 'button';
    btnNext.id = 'btn-survivor-next';
    btnNext.title = 'Next Survivor';
    btnNext.addEventListener('click', () => callbacks.onCycleSurvivor(1));

    header.append(btnPrev, nameBlock, btnNext);
    survCard.appendChild(header);

    // Portrait + Vitals (clicking portrait opens full-screen Character ID & Skill Tree subpage)
    const bodyRow = el('div', 'survivor-profile-row');
    const portraitBtn = el('button', 'survivor-portrait-frame is-clickable');
    portraitBtn.type = 'button';
    portraitBtn.id = 'btn-open-char-id';
    portraitBtn.title = '點擊檢視角色檔案與技能樹 / View Character ID & Skill Tree';
    portraitBtn.style.borderColor = AssetRegistry.getSurvivorAccentColor(selectedSurvivor.id);
    const portraitImg = el('img', 'survivor-portrait-img');
    portraitImg.alt = selectedSurvivor.name;
    applyImageAsset(portraitImg, AssetRegistry.getSurvivorPortraitAsset(selectedSurvivor));
    portraitBtn.appendChild(portraitImg);
    portraitBtn.addEventListener('click', () => {
      if (typeof callbacks.onOpenCharacterId === 'function') {
        callbacks.onOpenCharacterId(selectedSurvivor.id);
      }
    });

    const vitals = el('div', 'survivor-vitals');

    // HP Hearts
    const hpLine = el('div', 'vital-line');
    hpLine.appendChild(el('span', 'vital-lbl', 'HP'));
    const heartsGroup = el('span', 'hearts-group');
    const wounds = selectedSurvivor.wounds_count ?? 0;
    const hpRemaining = Math.max(0, 2 - wounds);
    for (let i = 0; i < hpRemaining; i++) heartsGroup.appendChild(el('span', 'heart-full', '♥'));
    for (let i = 0; i < Math.min(2, wounds); i++) heartsGroup.appendChild(el('span', 'heart-empty', '♡'));
    hpLine.appendChild(heartsGroup);

    // AP Diamonds
    const apLine = el('div', 'vital-line');
    apLine.appendChild(el('span', 'vital-lbl', 'AP'));
    const apGroup = el('span', 'ap-group');
    const apCount = Math.max(0, selectedSurvivor.ap_remaining ?? 0);
    if (apCount > 0) {
      for (let i = 0; i < apCount; i++) apGroup.appendChild(el('span', 'ap-diamond', '◆'));
    } else {
      apGroup.appendChild(el('span', 'ap-zero', '0 AP'));
    }
    apLine.appendChild(apGroup);
    vitals.append(hpLine, apLine);

    // Free Action Chips
    const fa = selectedSurvivor.free_actions || {};
    const freeChips = [];
    if (fa.move > 0) freeChips.push(`+Move ${fa.move}`);
    if (fa.combat > 0) freeChips.push(`+Combat ${fa.combat}`);
    if (fa.search > 0) freeChips.push(`+Search ${fa.search}`);
    if (fa.melee > 0) freeChips.push(`+Melee ${fa.melee}`);
    if (fa.ranged > 0) freeChips.push(`+Ranged ${fa.ranged}`);
    if (freeChips.length > 0) {
      const faRow = el('div', 'free-actions-row');
      for (const chipTxt of freeChips) {
        faRow.appendChild(el('span', 'free-action-chip', chipTxt));
      }
      vitals.appendChild(faRow);
    }

    const locText = selectedSurvivor.in_car_id
      ? `🚗 ${selectedSurvivor.in_car_id} (${selectedSurvivor.car_seat === 'DRIVER' ? '司機' : '乘客'})`
      : `📍 ${selectedSurvivor.zone_id || '--'}`;
    vitals.appendChild(el('div', 'survivor-location-line', locText));

    bodyRow.append(portraitBtn, vitals);
    survCard.appendChild(bodyRow);

    if (canActivateSelected) {
      const actBtn = el('button', 'btn-activate-survivor', `▶ 啟動 ${selectedSurvivor.name} 行動 / Activate`);
      actBtn.type = 'button';
      actBtn.addEventListener('click', () => callbacks.onActivateSurvivor(selectedSurvivor.id));
      survCard.appendChild(actBtn);
    }

    // Official Functional XP / Danger Bar (BG_DANGER_BAR.png + sliding MARKER.png)
    const xp = selectedSurvivor.xp ?? 0;
    const xpBlock = el('div', 'xp-bar-block');
    const xpHeader = el('div', 'xp-header-row');
    xpHeader.append(
      el('span', 'xp-header-label', `${xp} XP · ${selectedSurvivor.danger_level || 'BLUE'}`),
      el('span', 'xp-value-text', formatNextDangerHint(xp))
    );
    xpBlock.append(xpHeader, createDangerBarElement(xp, selectedSurvivor.danger_level, 'sidebar'));
    survCard.appendChild(xpBlock);
    survCard.dataset.sidebarSection = 'survivor';
    scrollBodyEl.appendChild(survCard);

    // =========================================================================
    // 3. SKILLS SECTION — COMPACT 4-TIER LIST (藍/黃/橙/紅) + TAP-FOR-TOOLTIP
    // =========================================================================
    const skillsCard = el('section', 'sidebar-card skills-card');
    skillsCard.dataset.sidebarSection = 'skills';
    const unlocked = selectedSurvivor.unlocked_skills || [];
    const unlockedLower = new Set(unlocked.map((sk) => String(sk).toLowerCase()));
    const rosterDef = rosterById.get(selectedSurvivor.id) || null;
    const skillTree = rosterDef?.skills || selectedSurvivor.skills || {};

    const skHeader = el('div', 'sidebar-section-title');
    skHeader.append(
      el('span', '', '角色技能 / Skills'),
      el('span', 'section-count', `${unlocked.length}/4`)
    );
    skillsCard.appendChild(skHeader);

    const resolveUnlockedInTier = (rawTier) => {
      const list = Array.isArray(rawTier) ? rawTier : rawTier ? [rawTier] : [];
      for (const skId of list) {
        const meta = resolveSkillMeta(catalogs.skills, skId);
        if (
          unlockedLower.has(String(skId).toLowerCase()) ||
          unlockedLower.has(String(meta.id).toLowerCase()) ||
          unlockedLower.has(String(meta.name).toLowerCase())
        ) {
          return { meta, unlocked: true };
        }
      }
      return null;
    };

    const tierRows = [
      { key: 'blue', prefix: '藍:', badgeLabel: 'BLUE', alwaysShowDefault: true },
      { key: 'yellow', prefix: '黃:', badgeLabel: 'YELLOW', alwaysShowDefault: true },
      { key: 'orange', prefix: '橙:', badgeLabel: 'ORANGE', alwaysShowDefault: false },
      { key: 'red', prefix: '紅:', badgeLabel: 'RED', alwaysShowDefault: false },
    ];

    const skillList = el('ul', 'skills-tier-list');
    for (const tier of tierRows) {
      const rawTier = skillTree[tier.key];
      const matched = resolveUnlockedInTier(rawTier);
      let meta = matched ? matched.meta : null;
      let isTierUnlocked = Boolean(matched);

      if (!meta && tier.alwaysShowDefault) {
        const firstRaw = Array.isArray(rawTier) ? rawTier[0] : rawTier;
        if (firstRaw) {
          meta = resolveSkillMeta(catalogs.skills, firstRaw);
        }
      }

      const li = el(
        'li',
        `skill-tier-row tier-${tier.key}${isTierUnlocked ? ' is-unlocked' : ' is-locked'}`
      );
      li.dataset.tier = tier.key;

      const mainLine = el('div', 'skill-tier-main');
      mainLine.appendChild(el('span', `skill-tier-prefix prefix-${tier.key}`, tier.prefix));

      if (meta && meta.name) {
        const nameBtn = el(
          'button',
          `skill-tier-name-btn${isTierUnlocked ? ' is-unlocked' : ' is-locked'}`,
          meta.name
        );
        nameBtn.type = 'button';
        nameBtn.dataset.skillId = meta.id;
        nameBtn.dataset.skillName = meta.name;
        nameBtn.title = '點擊檢視技能說明 / Tap for skill description';
        nameBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          showSkillTooltip(nameBtn, {
            name: meta.name,
            description: meta.description,
            tierKey: tier.key,
            tierLabel: tier.badgeLabel,
            isUnlocked: isTierUnlocked,
          });
        });
        mainLine.appendChild(nameBtn);

        if (isSelectedActive && isTierUnlocked) {
          const actionSpec = getActiveSkillActionSpec(
            meta.id,
            selectedSurvivor,
            snap,
            lastSearchDrawnCards
          );
          if (actionSpec) {
            const skBtn = el(
              'button',
              `btn-skill-trigger is-compact${actionSpec.active ? ' is-toggled-on' : ''}`,
              actionSpec.label
            );
            skBtn.type = 'button';
            skBtn.dataset.skillId = actionSpec.skillId;
            skBtn.disabled = Boolean(actionSpec.disabled);
            skBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              if (typeof callbacks.onTriggerSkill === 'function') {
                callbacks.onTriggerSkill(actionSpec.skillId);
              }
            });
            mainLine.appendChild(skBtn);
          }
        }
      } else {
        mainLine.appendChild(el('span', 'skill-tier-dash', '—'));
      }

      li.appendChild(mainLine);
      skillList.appendChild(li);
    }

    skillsCard.appendChild(skillList);
    scrollBodyEl.appendChild(skillsCard);

    // =========================================================================
    // 4. EQUIPMENT CARDS — ART ONLY (ABOVE FOLD AT 1280x720) + 0-AP CRAFT / RELOAD
    // =========================================================================
    const equipCard = el('section', 'sidebar-card equipment-card');
    equipCard.id = 'sidebar-equipment-card';
    equipCard.dataset.sidebarSection = 'equipment';
    const hasHoard = unlocked.some((sk) => String(sk).toLowerCase() === 'hoard');
    const reserveCap = hasHoard ? 4 : 3;
    const handSlots = selectedSurvivor.hand_slots || [];
    const reserveSlots = selectedSurvivor.reserve_slots || [];

    const eqHeader = el('div', 'sidebar-section-title');
    eqHeader.append(
      el('span', '', '角色裝備 / Equipment'),
      el('span', 'section-count', `${handSlots.length}/2 · ${reserveSlots.length}/${reserveCap}`)
    );
    equipCard.appendChild(eqHeader);

    // Auto-detected 0-AP Crafting buttons & Post-Search Free Reorganize quick action
    if (isSelectedActive) {
      const craftables = detectCraftableRecipes(selectedSurvivor);
      if (craftables.length > 0 || freeReorganizeAvailable) {
        const quickStrip = el('div', 'equip-quick-actions');
        if (freeReorganizeAvailable) {
          const freeBtn = el('button', 'btn-free-reorg-chip', '✨ 免費整理 (0 AP) / Free Reorganize');
          freeBtn.type = 'button';
          freeBtn.id = 'btn-free-reorg-sidebar';
          freeBtn.addEventListener('click', () => {
            if (typeof callbacks.onOpenFreeReorganize === 'function') {
              callbacks.onOpenFreeReorganize();
            }
          });
          quickStrip.appendChild(freeBtn);
        }
        for (const rec of craftables) {
          const cBtn = el('button', 'btn-craft-glow', rec.label);
          cBtn.type = 'button';
          cBtn.dataset.recipeId = rec.recipeId;
          cBtn.addEventListener('click', () => {
            if (typeof callbacks.onOpenCraftModal === 'function') {
              callbacks.onOpenCraftModal(rec.recipeId);
            }
          });
          quickStrip.appendChild(cBtn);
        }
        equipCard.appendChild(quickStrip);
      }
    }

    const handGrid = el('div', 'equip-slot-grid cols-2 is-hand-row');
    for (let i = 0; i < 2; i++) {
      handGrid.appendChild(
        createEquipmentSlotElement(handSlots[i] || null, 'hand', catalogs.equipment, {
          canReload: isSelectedActive && (selectedSurvivor.ap_remaining || 0) >= 1,
          onReload: () => callbacks.onReloadWeapon?.(i),
        })
      );
    }
    equipCard.appendChild(handGrid);

    const resGrid = el('div', `equip-slot-grid cols-${reserveCap === 4 ? '4' : '3'} is-reserve-row`);
    for (let i = 0; i < reserveCap; i++) {
      resGrid.appendChild(
        createEquipmentSlotElement(reserveSlots[i] || null, 'reserve', catalogs.equipment, {})
      );
    }
    equipCard.appendChild(resGrid);
    scrollBodyEl.appendChild(equipCard);

    // =========================================================================
    // 5. BELOW THE FOLD: CLEAN SQUAD ROSTER (ZERO `同格` BADGES)
    // =========================================================================
    const rosterList = survivors.filter((s) => s.is_alive && s.id !== selectedSurvivor.id);

    if (rosterList.length > 0) {
      const squadCard = el('section', 'sidebar-card same-zone-squad-card');
      squadCard.id = 'same-zone-squad-strip';
      squadCard.dataset.sidebarSection = 'squad';
      const sqHeader = el('div', 'sidebar-section-title');
      sqHeader.append(
        el('span', '', '倖存者列表 / SQUAD'),
        el('span', 'section-count', `${rosterList.length}`)
      );
      squadCard.appendChild(sqHeader);

      const chipWrap = el('div', 'same-zone-chips');
      for (const mate of rosterList) {
        const isMateActive = mate.id === snap.active_survivor_id;
        const chip = el(
          'button',
          `squad-mate-chip${isMateActive ? ' is-active' : ''}${mate.has_activated_this_turn ? ' is-done' : ''}`
        );
        chip.type = 'button';
        chip.dataset.survivorId = mate.id;

        const thumb = el('img', 'squad-mate-thumb');
        thumb.alt = mate.name;
        applyImageAsset(thumb, AssetRegistry.getSurvivorPortraitAsset(mate));

        const info = el('div', 'squad-mate-info');
        const topRow = el('div', 'squad-mate-top');
        topRow.appendChild(el('span', 'squad-mate-name', mate.name));
        if (isMateActive) {
          topRow.appendChild(el('span', 'status-pill pill-active', 'ACT'));
        } else if (mate.has_activated_this_turn) {
          topRow.appendChild(el('span', 'status-pill pill-done', 'DONE'));
        }

        const apTxt = (mate.ap_remaining || 0) > 0 ? '◆'.repeat(mate.ap_remaining) : '0 AP';
        info.append(topRow, el('div', 'squad-mate-ap', apTxt));
        chip.append(thumb, info);

        chip.addEventListener('click', () => {
          if (typeof callbacks.onSelectSquadMate === 'function') {
            callbacks.onSelectSquadMate(mate.id);
          }
        });
        chipWrap.appendChild(chip);
      }

      squadCard.appendChild(chipWrap);
      scrollBodyEl.appendChild(squadCard);
    }
  }

  // =========================================================================
  // 6. PINNED BOTTOM ACTION BUTTON
  // =========================================================================
  pinnedFooterEl.innerHTML = '';
  const btn = el('button', 'btn-pinned-primary');
  btn.type = 'button';
  btn.id = 'btn-pinned-turn-action';

  const aliveUnactivated = survivors.filter(
    (s) => s.is_alive && !s.has_activated_this_turn && s.id !== snap.active_survivor_id
  );

  if (snap.current_phase === 'STATE_99_GAME_OVER') {
    const outcome = snap.game_over?.outcome || 'ENDED';
    btn.textContent = `對局結束 / Game Over (${outcome})`;
    btn.disabled = true;
  } else if (snap.pending_input !== null) {
    btn.textContent = `等待決策 / PENDING_INPUT (${snap.pending_input.prompt_type})`;
    btn.disabled = true;
    btn.classList.add('is-warning');
  } else if (snap.current_phase === 'STATE_02_PLAYERS_PHASE') {
    if (snap.active_survivor_id !== null || aliveUnactivated.length > 0) {
      btn.textContent = '結束此角色行動 / 下一位';
      btn.addEventListener('click', () => callbacks.onAdvanceSurvivor());
    } else {
      btn.textContent = "進入喪屍階段 / End Players' Phase";
      btn.classList.add('is-phase-end');
      btn.addEventListener('click', () => callbacks.onEndPlayersPhase());
    }
  } else if (
    snap.current_phase === 'STATE_03A_ZOMBIE_ACT_1' ||
    snap.current_phase === 'STATE_03B_RUNNER_ACT_2' ||
    snap.current_phase === 'STATE_03C_ZOMBIE_SPAWN' ||
    snap.current_phase === 'STATE_04_END_PHASE'
  ) {
    btn.textContent = '繼續結算喪屍階段 / Continue Phase';
    btn.classList.add('is-phase-end');
    btn.addEventListener('click', () => callbacks.onResumeZombiePhase());
  } else {
    btn.textContent = `目前階段: ${snap.current_phase}`;
    btn.disabled = true;
  }

  pinnedFooterEl.appendChild(btn);
}

function createEquipmentSlotElement(card, slotKind, equipmentCatalog, { canReload = false, onReload = null }) {
  const kindClass = slotKind === 'hand' ? 'is-hand-slot' : 'is-reserve-slot';
  if (!card) {
    const slot = el('div', `equip-slot is-empty ${kindClass}`);
    slot.dataset.slotKind = slotKind;
    return slot;
  }

  const isWound = Boolean(card.is_wound || card.card_id === 'wounded');
  const isUnloaded = Boolean(card.requires_reload && card.is_loaded === false);
  const def = lookupEquipmentDef(equipmentCatalog, card.card_id);
  const displayName = isWound
    ? 'Wounded'
    : def?.name || String(card.card_id).replace(/_/g, ' ');

  const slot = el(
    'div',
    `equip-slot is-filled is-art-only ${kindClass}${isWound ? ' is-wound' : ''}${isUnloaded ? ' is-unloaded' : ''}`
  );
  slot.dataset.cardId = card.card_id;
  slot.dataset.slotKind = slotKind;
  slot.title = displayName;

  const img = el('img', 'equip-art-img');
  img.alt = displayName;
  img.draggable = false;
  applyImageAsset(img, AssetRegistry.getEquipmentAsset(card.card_id, displayName));
  slot.appendChild(img);

  if (isUnloaded) {
    slot.appendChild(el('span', 'equip-badge badge-unloaded', '空彈'));
    if (canReload && typeof onReload === 'function') {
      const reloadBtn = el('button', 'btn-reload-quick is-overlay', '重裝 1AP');
      reloadBtn.type = 'button';
      reloadBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onReload();
      });
      slot.appendChild(reloadBtn);
    }
  }

  return slot;
}

