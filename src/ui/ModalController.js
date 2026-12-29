/**
 * Zombicide V4 — Interactive Modal Controller (M2B-2, Strictly Dumb UI)
 *
 * Manages:
 * 1. Tap-to-Swap Reorganize & Trade Modal (1 AP `REORGANIZE_AND_TRADE` AND
 *    0 AP `FREE_REORGANIZE_AFTER_SEARCH`), preserving `is_loaded === false` (Q10)
 *    and locking Wounded cards red.
 * 2. 0-AP Crafting Modal (`craft_molotov`, `craft_sniper_rifle`) with `2 cocktails`
 *    ×2 indicator and Hand/Reserve placement + swap-out picker.
 * 3. Compact Skill Target Picker Modal (`Born leader`, `Medic`, `Destiny`, `Loud`).
 *
 * Holds ONLY ephemeral modal draft selections until Confirm dispatches to GameEngine.
 */

import { AssetRegistry, applyImageAsset } from './AssetRegistry.js';
import {
  createDangerBarElement,
  detectCraftableRecipes,
  dismissSkillTooltip,
  formatEquipmentStats,
  lookupEquipmentDef,
  showSkillTooltip,
} from './SidebarRenderer.js';

function el(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = String(text);
  return node;
}

function survivorHasHoard(survivor) {
  return (survivor?.unlocked_skills || []).some((sk) => String(sk).toLowerCase() === 'hoard');
}

function survivorHasTwoCocktails(survivor) {
  return (survivor?.unlocked_skills || []).some((sk) => {
    const low = String(sk).toLowerCase();
    return low === '2_cocktails_are_better_than_1' || low === '2 cocktails are better than 1';
  });
}

export class ModalController {
  /**
   * @param {{
   *   backdropEl: HTMLElement,
   *   containerEl: HTMLElement
   * }} options
   */
  constructor({ backdropEl, containerEl }) {
    this.backdropEl = backdropEl;
    this.containerEl = containerEl;
    this._onClose = null;
    this._isLocked = false;
    this._currentPendingKey = null;

    this.backdropEl.addEventListener('click', (ev) => {
      if (ev.target === this.backdropEl && !this._isLocked) {
        this.close();
      }
    });
  }

  close(force = false) {
    if (this._isLocked && !force) return;
    this._isLocked = false;
    this._currentPendingKey = null;
    this.backdropEl.hidden = true;
    this.containerEl.innerHTML = '';
    const cb = this._onClose;
    this._onClose = null;
    if (typeof cb === 'function') cb();
  }

  isOpen() {
    return !this.backdropEl.hidden;
  }

  getCurrentPendingKey() {
    return this._currentPendingKey;
  }

  // =========================================================================
  // 1. TAP-TO-SWAP REORGANIZE & TRADE MODAL (1 AP OR 0-AP POST-SEARCH FREE)
  // =========================================================================

  /**
   * @param {{
   *   mode: 'trade' | 'free_search',
   *   snap: object,
   *   catalogs: { equipment: object, skills: object },
   *   overflowCards?: object[],
   *   onImmediateDiscard?: (params: { slotArea: 'hand'|'reserve', slotIndex: number }) => object | null,
   *   onConfirmFreeReorg: (layout: { hand_slots: object[], reserve_slots: object[] }) => void,
   *   onConfirmTrade: (params: object) => void,
   *   onOpenCraft: (recipeId: string) => void
   * }} opts
   */
  openTradeModal({
    mode,
    snap,
    catalogs,
    overflowCards = [],
    onImmediateDiscard = null,
    onConfirmFreeReorg,
    onConfirmTrade,
    onOpenCraft,
  }) {
    let liveSnap = snap;
    const getActive = () =>
      (liveSnap.survivors || []).find((s) => s.id === liveSnap.active_survivor_id) || null;
    if (!getActive()) return;

    const getEligiblePartners = () => {
      const active = getActive();
      if (!active || mode !== 'trade') return [];
      return (liveSnap.survivors || []).filter(
        (s) =>
          s.id !== active.id &&
          s.is_alive &&
          s.zone_id === active.zone_id &&
          s.in_car_id === null
      );
    };

    const hasPendingOverflow = Array.isArray(overflowCards) && overflowCards.length > 0;
    let selectedPartnerId = getEligiblePartners()[0]?.id || null;
    let uidCounter = 1;

    const tagCards = (cards, originOwner, originArea) =>
      (cards || []).map((c, idx) => ({
        uid: `c_${uidCounter++}`,
        card: structuredClone(c),
        originOwner, // 'self' | 'partner' | 'overflow'
        originArea, // 'hand' | 'reserve' | 'overflow'
        originIndex: idx,
      }));

    // Ephemeral modal draft slots (fixed-length arrays with null for empty slots)
    let draft = null;
    let selectedSlot = null; // { side: 'self'|'partner'|'overflow', area: 'hand'|'reserve'|'overflow', index: number }

    const initDraft = (preserveOverflow = null) => {
      const active = getActive();
      const eligiblePartners = getEligiblePartners();
      const partner = eligiblePartners.find((p) => p.id === selectedPartnerId) || null;
      const selfResCap = survivorHasHoard(active) ? 4 : 3;
      const partResCap = partner ? (survivorHasHoard(partner) ? 4 : 3) : 0;

      const pad = (arr, cap) => {
        const out = [...arr.slice(0, cap)];
        while (out.length < cap) out.push(null);
        return out;
      };

      const overflowEntries =
        preserveOverflow !== null
          ? preserveOverflow
          : hasPendingOverflow
            ? tagCards(overflowCards, 'overflow', 'overflow')
            : [];

      draft = {
        self: {
          survivor: active,
          hand: pad(tagCards(active.hand_slots, 'self', 'hand'), 2),
          reserve: pad(tagCards(active.reserve_slots, 'self', 'reserve'), selfResCap),
        },
        partner: partner
          ? {
              survivor: partner,
              hand: pad(tagCards(partner.hand_slots, 'partner', 'hand'), 2),
              reserve: pad(tagCards(partner.reserve_slots, 'partner', 'reserve'), partResCap),
            }
          : null,
        overflow: {
          overflow: overflowEntries,
        },
      };
      selectedSlot = null;
    };

    initDraft();

    const getEntry = (ref) => {
      if (!ref || !draft[ref.side]) return null;
      return draft[ref.side][ref.area]?.[ref.index] || null;
    };

    const setEntry = (ref, val) => {
      draft[ref.side][ref.area][ref.index] = val;
    };

    const isWoundEntry = (entry) =>
      Boolean(entry && (entry.card.is_wound || entry.card.card_id === 'wounded'));

    const findFirstEmptySlot = (side) => {
      const target = draft[side];
      if (!target) return null;
      for (let i = 0; i < target.hand.length; i++) {
        if (target.hand[i] === null) return { side, area: 'hand', index: i };
      }
      for (let i = 0; i < target.reserve.length; i++) {
        if (target.reserve[i] === null) return { side, area: 'reserve', index: i };
      }
      return null;
    };

    const handleSlotTap = (side, area, index) => {
      const clickedRef = { side, area, index };
      const clickedEntry = getEntry(clickedRef);

      // Wounded cards are strictly locked red — cannot select, swap, trade, or discard
      if (isWoundEntry(clickedEntry)) {
        return;
      }

      if (!selectedSlot) {
        if (clickedEntry) {
          selectedSlot = clickedRef;
          render();
        }
        return;
      }

      // Clicking same slot deselects
      if (
        selectedSlot.side === side &&
        selectedSlot.area === area &&
        selectedSlot.index === index
      ) {
        selectedSlot = null;
        render();
        return;
      }

      // Tap-to-swap / move between any two non-Wounded slots (including overflow tray)
      const srcEntry = getEntry(selectedSlot);
      setEntry(selectedSlot, clickedEntry);
      setEntry(clickedRef, srcEntry);
      selectedSlot = null;
      render();
    };

    const handleSendToOther = () => {
      if (!selectedSlot || !draft.partner || selectedSlot.side === 'overflow') return;
      const entry = getEntry(selectedSlot);
      if (!entry || isWoundEntry(entry)) return;
      const otherSide = selectedSlot.side === 'self' ? 'partner' : 'self';
      const empty = findFirstEmptySlot(otherSide);
      if (!empty) return;
      setEntry(empty, entry);
      setEntry(selectedSlot, null);
      selectedSlot = null;
      render();
    };

    const handleDiscardSelected = () => {
      if (!selectedSlot) return;
      const entry = getEntry(selectedSlot);
      if (!entry || isWoundEntry(entry)) return;

      // Bug #3: Immediate 0-AP DISCARD_CARD for active survivor's own live card
      if (
        typeof onImmediateDiscard === 'function' &&
        entry.originOwner === 'self' &&
        (entry.originArea === 'hand' || entry.originArea === 'reserve')
      ) {
        const updatedSnap = onImmediateDiscard({
          slotArea: entry.originArea,
          slotIndex: entry.originIndex,
        });
        if (updatedSnap) {
          liveSnap = updatedSnap;
          // Preserve any overflow cards currently still in the overflow tray
          const remainingOverflow = draft.overflow.overflow.filter(Boolean);
          initDraft(remainingOverflow);
          render();
        }
        return;
      }

      setEntry(selectedSlot, null);
      selectedSlot = null;
      render();
    };

    const handleConfirm = () => {
      const selfHand = draft.self.hand.filter(Boolean).map((e) => e.card);
      const selfReserve = draft.self.reserve.filter(Boolean).map((e) => e.card);

      if (mode === 'free_search') {
        this._isLocked = false;
        this.close(true);
        onConfirmFreeReorg({ hand_slots: selfHand, reserve_slots: selfReserve });
        return;
      }

      const partner = draft.partner;
      if (!partner) {
        this.close();
        onConfirmTrade({
          partnerId: null,
          giveToPartner: [],
          takeFromPartner: [],
          selfLayout: { hand_slots: selfHand, reserve_slots: selfReserve },
          partnerLayout: null,
        });
        return;
      }

      const partnerHand = partner.hand.filter(Boolean).map((e) => e.card);
      const partnerReserve = partner.reserve.filter(Boolean).map((e) => e.card);

      // Determine which original self cards ended up on partner side, and vice-versa
      const partnerEntries = [...partner.hand, ...partner.reserve].filter(Boolean);
      const selfEntries = [...draft.self.hand, ...draft.self.reserve].filter(Boolean);

      const giveToPartner = partnerEntries
        .filter((e) => e.originOwner === 'self')
        .map((e) => ({ slotArea: e.originArea, slotIndex: e.originIndex }));

      const takeFromPartner = selfEntries
        .filter((e) => e.originOwner === 'partner')
        .map((e) => ({ slotArea: e.originArea, slotIndex: e.originIndex }));

      this.close();
      onConfirmTrade({
        partnerId: partner.survivor.id,
        giveToPartner,
        takeFromPartner,
        selfLayout: { hand_slots: selfHand, reserve_slots: selfReserve },
        partnerLayout: { hand_slots: partnerHand, reserve_slots: partnerReserve },
      });
    };

    const renderSlotButton = (sideKey, areaKey, entry, idx) => {
      const isSelected =
        selectedSlot &&
        selectedSlot.side === sideKey &&
        selectedSlot.area === areaKey &&
        selectedSlot.index === idx;
      const isWound = isWoundEntry(entry);
      const isUnloaded = Boolean(entry && entry.card.requires_reload && entry.card.is_loaded === false);

      const slotBtn = el(
        'button',
        `trade-slot${entry ? ' is-filled' : ' is-empty'}${isSelected ? ' is-selected' : ''}${
          isWound ? ' is-wound' : ''
        }${isUnloaded ? ' is-unloaded' : ''}${sideKey === 'overflow' ? ' is-overflow-slot' : ''}`
      );
      slotBtn.type = 'button';
      slotBtn.dataset.side = sideKey;
      slotBtn.dataset.area = areaKey;
      slotBtn.dataset.index = String(idx);
      if (isWound) slotBtn.disabled = true;

      if (!entry) {
        slotBtn.appendChild(
          el(
            'span',
            'trade-empty-txt',
            areaKey === 'hand' ? `Hand ${idx + 1}` : areaKey === 'overflow' ? '棄置區' : `Bag ${idx + 1}`
          )
        );
      } else {
        const def = lookupEquipmentDef(catalogs.equipment, entry.card.card_id);
        const name = isWound ? 'Wounded' : def?.name || entry.card.card_id.replace(/_/g, ' ');
        const thumbWrap = el('div', 'trade-thumb-wrap');
        const img = el('img', 'trade-thumb-img');
        img.alt = name;
        applyImageAsset(img, AssetRegistry.getEquipmentAsset(entry.card.card_id, name));
        thumbWrap.appendChild(img);
        if (isUnloaded) {
          thumbWrap.appendChild(el('span', 'equip-badge badge-unloaded', '空彈 / UNLOADED'));
        }
        if (isWound) {
          thumbWrap.appendChild(el('span', 'equip-badge badge-wound', '🔒 WOUND'));
        }
        slotBtn.append(thumbWrap, el('div', 'trade-card-name', name));
      }

      slotBtn.addEventListener('click', () => handleSlotTap(sideKey, areaKey, idx));
      return slotBtn;
    };

    const renderPane = (sideKey, titleText) => {
      const sideData = draft[sideKey];
      const pane = el('div', 'trade-pane');
      const header = el('div', 'trade-pane-header');
      header.appendChild(el('span', 'trade-pane-title', titleText));
      pane.appendChild(header);

      const buildGroup = (areaKey, label) => {
        pane.appendChild(el('div', 'trade-group-label', label));
        const grid = el(
          'div',
          `trade-slot-grid cols-${sideData[areaKey].length === 2 ? '2' : sideData[areaKey].length === 4 ? '2' : '3'}`
        );

        sideData[areaKey].forEach((entry, idx) => {
          grid.appendChild(renderSlotButton(sideKey, areaKey, entry, idx));
        });

        pane.appendChild(grid);
      };

      buildGroup('hand', '雙手 / Hand (2)');
      buildGroup('reserve', `背包 / Reserve (${sideData.reserve.length})`);
      return pane;
    };

    if (hasPendingOverflow) {
      this._isLocked = true;
    }

    const render = () => {
      const active = getActive();
      const eligiblePartners = getEligiblePartners();
      this.containerEl.innerHTML = '';
      const modal = el('div', 'modal-card modal-trade');
      modal.dataset.modalType = mode === 'free_search' ? 'free_reorganize' : 'trade';

      const top = el('div', 'modal-header');
      top.append(
        el(
          'h3',
          'modal-title',
          hasPendingOverflow
            ? '📦 背包已滿！選擇保留或棄置新裝備 (0 AP)'
            : mode === 'free_search'
              ? '✨ 搜索後免費整理 / Free Reorganize (0 AP)'
              : '🎒 整理與交易 / Reorganize & Trade (1 AP)'
        )
      );
      if (!hasPendingOverflow) {
        const closeBtn = el('button', 'drawer-close-btn', '✕');
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', () => this.close());
        top.appendChild(closeBtn);
      }
      modal.appendChild(top);

      // Bug #1: Newly drawn overflow tray (player swaps into Hand/Reserve or leaves here to discard)
      if (hasPendingOverflow && draft.overflow.overflow.length > 0) {
        const ovPane = el('div', 'trade-pane trade-overflow-pane');
        ovPane.appendChild(
          el(
            'div',
            'trade-group-label trade-overflow-label',
            '🆕 新抽到的溢出裝備（點擊此區裝備再點下方欄位即可交換；留在此區將於確認後棄置）'
          )
        );
        const ovGrid = el(
          'div',
          `trade-slot-grid cols-${Math.min(3, Math.max(1, draft.overflow.overflow.length))}`
        );
        draft.overflow.overflow.forEach((entry, idx) => {
          ovGrid.appendChild(renderSlotButton('overflow', 'overflow', entry, idx));
        });
        ovPane.appendChild(ovGrid);
        modal.appendChild(ovPane);
      }

      // Partner selector tabs if multiple same-zone teammates exist
      if (mode === 'trade' && eligiblePartners.length > 0) {
        const tabs = el('div', 'trade-partner-tabs');
        tabs.appendChild(el('span', 'trade-tabs-lbl', '交易對象:'));
        for (const p of eligiblePartners) {
          const tab = el(
            'button',
            `partner-tab-btn${p.id === selectedPartnerId ? ' is-active' : ''}`,
            p.name
          );
          tab.type = 'button';
          tab.addEventListener('click', () => {
            selectedPartnerId = p.id;
            initDraft();
            render();
          });
          tabs.appendChild(tab);
        }
        modal.appendChild(tabs);
      }

      // Inline 0-AP Craft buttons if active survivor currently holds ingredients
      const craftables = detectCraftableRecipes(active);
      if (craftables.length > 0 && !hasPendingOverflow) {
        const craftStrip = el('div', 'modal-craft-strip');
        for (const rec of craftables) {
          const cBtn = el('button', 'btn-craft-glow', rec.label);
          cBtn.type = 'button';
          cBtn.dataset.recipeId = rec.recipeId;
          cBtn.addEventListener('click', () => {
            this.close();
            onOpenCraft(rec.recipeId);
          });
          craftStrip.appendChild(cBtn);
        }
        modal.appendChild(craftStrip);
      }

      // Main panes
      const panesWrap = el('div', `trade-panes${draft.partner ? ' has-partner' : ''}`);
      panesWrap.appendChild(renderPane('self', `${active.name} (本角色)`));
      if (draft.partner) {
        panesWrap.appendChild(renderPane('partner', `${draft.partner.survivor.name} (同格隊友)`));
      }
      modal.appendChild(panesWrap);

      // Contextual tap-to-swap action bar
      const actionRow = el('div', 'trade-selection-bar');
      const selEntry = getEntry(selectedSlot);
      if (selEntry) {
        const def = lookupEquipmentDef(catalogs.equipment, selEntry.card.card_id);
        const selName = def?.name || selEntry.card.card_id;
        actionRow.appendChild(
          el('span', 'trade-sel-hint', `已選擇：${selName}（點選另一格交換，或執行下方操作）`)
        );
        const btnWrap = el('div', 'trade-sel-btns');
        if (draft.partner && selectedSlot.side !== 'overflow') {
          const otherSide = selectedSlot.side === 'self' ? 'partner' : 'self';
          const canSend = findFirstEmptySlot(otherSide) !== null;
          const sendBtn = el('button', 'btn-secondary-sm', '⇄ 送給對方 / Send');
          sendBtn.type = 'button';
          sendBtn.disabled = !canSend;
          sendBtn.addEventListener('click', handleSendToOther);
          btnWrap.appendChild(sendBtn);
        }
        const discBtn = el('button', 'btn-danger-sm', '🗑 棄置 (0 AP)');
        discBtn.type = 'button';
        discBtn.id = 'btn-trade-discard-0ap';
        discBtn.addEventListener('click', handleDiscardSelected);
        btnWrap.appendChild(discBtn);
        actionRow.appendChild(btnWrap);
      } else {
        actionRow.appendChild(
          el('span', 'trade-sel-hint', '點擊任一張非傷口卡牌，再點擊目標欄位即可移動或交換；點擊「棄置 (0 AP)」會立即免費丟棄。')
        );
      }
      modal.appendChild(actionRow);

      // Footer
      const footer = el('div', 'modal-footer');
      if (!hasPendingOverflow) {
        const cancelBtn = el('button', 'btn-secondary-sm', '關閉 / Close');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', () => this.close());
        footer.appendChild(cancelBtn);
      }

      const confirmBtn = el(
        'button',
        'btn-primary-sm',
        mode === 'free_search' ? '確認免費整理 (0 AP)' : '確認整理 / 交易 (1 AP)'
      );
      confirmBtn.type = 'button';
      confirmBtn.id = 'btn-trade-confirm';
      confirmBtn.addEventListener('click', handleConfirm);

      footer.appendChild(confirmBtn);
      modal.appendChild(footer);

      this.containerEl.appendChild(modal);
      this.backdropEl.hidden = false;
    };

    render();
  }

  // =========================================================================
  // 2. 0-AP CRAFTING MODAL (`craft_molotov` / `craft_sniper_rifle`)
  // =========================================================================

  /**
   * @param {{
   *   recipeId: string,
   *   snap: object,
   *   catalogs: { equipment: object, skills: object },
   *   onConfirmCraft: (params: { recipeId: string, equipToHand: boolean, swapOutHandIndex: number | null }) => void
   * }} opts
   */
  openCraftModal({ recipeId, snap, catalogs, onConfirmCraft }) {
    const active = (snap.survivors || []).find((s) => s.id === snap.active_survivor_id);
    if (!active) return;

    const recipes = catalogs.equipment?.crafting_recipes || [];
    const recipe = recipes.find((r) => r.id === recipeId);
    if (!recipe) return;

    const inputDefs = recipe.inputs.map((id) => ({
      id,
      def: lookupEquipmentDef(catalogs.equipment, id),
    }));
    const outputDef = lookupEquipmentDef(catalogs.equipment, recipe.output);
    const isDoubleMolotov = recipe.output === 'molotov' && survivorHasTwoCocktails(active);

    // Check whether hands will be full after consuming recipe inputs
    const remainingHandAfterConsume = [];
    const consumedOnce = new Set();
    (active.hand_slots || []).forEach((c, idx) => {
      if (recipe.inputs.includes(c.card_id) && !consumedOnce.has(c.card_id)) {
        consumedOnce.add(c.card_id);
      } else {
        remainingHandAfterConsume.push({ card: c, origIdx: idx });
      }
    });
    const handsFullAfterConsume = remainingHandAfterConsume.length >= 2;

    let equipToHand = true;
    let swapOutHandIndex = handsFullAfterConsume ? 0 : null;

    const render = () => {
      this.containerEl.innerHTML = '';
      const modal = el('div', 'modal-card modal-craft');
      modal.dataset.modalType = 'craft';
      modal.dataset.recipeId = recipeId;

      const top = el('div', 'modal-header');
      top.appendChild(el('h3', 'modal-title', '🔧 0-AP 道具合成 / Free Crafting'));
      const closeBtn = el('button', 'drawer-close-btn', '✕');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', () => this.close());
      top.appendChild(closeBtn);
      modal.appendChild(top);

      // Recipe formula visual: [Input A] + [Input B] -> [Output]
      const formula = el('div', 'craft-formula-row');

      const makeMiniCard = (id, def, badgeText = null) => {
        const cardBox = el('div', 'craft-mini-card');
        const name = def?.name || id.replace(/_/g, ' ');
        const img = el('img', 'craft-mini-img');
        img.alt = name;
        applyImageAsset(img, AssetRegistry.getEquipmentAsset(id, name));
        cardBox.appendChild(img);
        if (badgeText) {
          cardBox.appendChild(el('span', 'craft-mult-badge', badgeText));
        }
        cardBox.appendChild(el('div', 'craft-mini-name', name));
        return cardBox;
      };

      formula.appendChild(makeMiniCard(inputDefs[0].id, inputDefs[0].def));
      formula.appendChild(el('span', 'craft-op', '+'));
      formula.appendChild(makeMiniCard(inputDefs[1].id, inputDefs[1].def));
      formula.appendChild(el('span', 'craft-op craft-arrow', '→'));
      formula.appendChild(
        makeMiniCard(recipe.output, outputDef, isDoubleMolotov ? '×2' : null)
      );
      modal.appendChild(formula);

      if (outputDef) {
        modal.appendChild(
          el('div', 'craft-output-stats', `${outputDef.name} · ${formatEquipmentStats(outputDef)}`)
        );
      }

      // Placement choice: Hand vs Reserve
      const placeBlock = el('div', 'craft-placement-block');
      placeBlock.appendChild(el('div', 'trade-group-label', '合成後放置位置 / Placement'));
      const placeBtns = el('div', 'craft-place-btns');

      const handBtn = el(
        'button',
        `btn-choice-pill${equipToHand ? ' is-selected' : ''}`,
        '✋ 裝備到手部 (Hand)'
      );
      handBtn.type = 'button';
      handBtn.addEventListener('click', () => {
        equipToHand = true;
        if (handsFullAfterConsume && swapOutHandIndex === null) swapOutHandIndex = 0;
        render();
      });

      const resBtn = el(
        'button',
        `btn-choice-pill${!equipToHand ? ' is-selected' : ''}`,
        '🎒 放入背包 (Reserve)'
      );
      resBtn.type = 'button';
      resBtn.addEventListener('click', () => {
        equipToHand = false;
        swapOutHandIndex = null;
        render();
      });

      placeBtns.append(handBtn, resBtn);
      placeBlock.appendChild(placeBtns);

      if (equipToHand && handsFullAfterConsume) {
        placeBlock.appendChild(
          el('div', 'trade-group-label', '雙手已滿，選擇換入背包的手部裝備 / Swap Out Hand Slot')
        );
        const swapRow = el('div', 'craft-place-btns');
        (active.hand_slots || []).forEach((c, idx) => {
          const def = lookupEquipmentDef(catalogs.equipment, c.card_id);
          const sBtn = el(
            'button',
            `btn-choice-pill${swapOutHandIndex === idx ? ' is-selected' : ''}`,
            `Hand ${idx + 1}: ${def?.name || c.card_id}`
          );
          sBtn.type = 'button';
          sBtn.addEventListener('click', () => {
            swapOutHandIndex = idx;
            render();
          });
          swapRow.appendChild(sBtn);
        });
        placeBlock.appendChild(swapRow);
      }
      modal.appendChild(placeBlock);

      const footer = el('div', 'modal-footer');
      const cancelBtn = el('button', 'btn-secondary-sm', '取消 / Cancel');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => this.close());

      const confirmBtn = el('button', 'btn-primary-sm', '確認合成 (0 AP) / Craft');
      confirmBtn.type = 'button';
      confirmBtn.id = 'btn-craft-confirm';
      confirmBtn.addEventListener('click', () => {
        this.close();
        onConfirmCraft({ recipeId, equipToHand, swapOutHandIndex });
      });

      footer.append(cancelBtn, confirmBtn);
      modal.appendChild(footer);

      this.containerEl.appendChild(modal);
      this.backdropEl.hidden = false;
    };

    render();
  }

  // =========================================================================
  // 3. COMPACT SKILL TARGET PICKER MODAL (Born leader / Medic / Destiny / Loud)
  // =========================================================================

  /**
   * @param {{
   *   title: string,
   *   subtitle: string,
   *   options: Array<{ value: string | number, label: string, detail?: string }>,
   *   onSelect: (value: string | number) => void
   * }} opts
   */
  openSkillPickerModal({ title, subtitle, options, onSelect }) {
    this.containerEl.innerHTML = '';
    const modal = el('div', 'modal-card modal-skill-picker');

    const top = el('div', 'modal-header');
    top.appendChild(el('h3', 'modal-title', title));
    const closeBtn = el('button', 'drawer-close-btn', '✕');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.close());
    top.appendChild(closeBtn);
    modal.appendChild(top);

    modal.appendChild(el('div', 'skill-picker-sub', subtitle));

    const list = el('div', 'skill-picker-list');
    for (const opt of options) {
      const btn = el('button', 'skill-picker-option');
      btn.type = 'button';
      btn.appendChild(el('span', 'skill-opt-label', opt.label));
      if (opt.detail) {
        btn.appendChild(el('span', 'skill-opt-detail', opt.detail));
      }
      btn.addEventListener('click', () => {
        this.close();
        onSelect(opt.value);
      });
      list.appendChild(btn);
    }
    modal.appendChild(list);

    this.containerEl.appendChild(modal);
    this.backdropEl.hidden = false;
  }

  // =========================================================================
  // 4. FULL V4 PENDING_INPUT INTERACTIVE DECISION MODALS (M2B-3 SECTION 3.1)
  // =========================================================================

  /**
   * Renders a mandatory, non-dismissible dark-mode + warm-orange decision modal
   * wired strictly to `engine.resolvePendingInput(choice)`.
   *
   * Supports:
   * - WOUND_ALLOCATION (ADJ-02)
   * - EQUIPMENT_DISCARD_ON_WOUND (ADJ-13)
   * - IS_THAT_ALL_NEGATE_CHOICE
   * - RANGED_TARGET_PRIORITY_TIE (ADJ-10)
   * - ABOMINATION_SPLIT_CHOICE / ABOMINATION_PATH_CHOICE (ADJ-03)
   * - LEVEL_UP_SKILL_CHOICE (Orange 2-choose-1 / Red 3-choose-1)
   *
   * @param {{
   *   pendingInput: object,
   *   pendingKey: string,
   *   snap: object,
   *   catalogs: { equipment: object, skills: object },
   *   onResolve: (choice: any) => void,
   *   onPulseZones?: (zoneIds: string[]) => void
   * }} opts
   */
  openPendingInputModal({ pendingInput, pendingKey, snap, catalogs, onResolve, onPulseZones }) {
    if (!pendingInput || !pendingInput.prompt_type) return;

    this._isLocked = true;
    this._currentPendingKey = pendingKey;
    this.containerEl.innerHTML = '';

    const promptType = pendingInput.prompt_type;
    const payload = pendingInput.payload || {};
    const survById = new Map((snap.survivors || []).map((s) => [s.id, s]));
    const zombieById = new Map((snap.zombies || []).map((z) => [z.id, z]));
    const zoneById = new Map((snap.zones || []).map((z) => [z.zone_id, z]));

    const modal = el('div', `modal-card modal-pending pending-${promptType.toLowerCase()}`);
    modal.dataset.modalType = 'pending_input';
    modal.dataset.promptType = promptType;

    const resolveChoice = (val) => {
      this.close(true);
      onResolve(val);
    };

    const buildHeader = (titleText, pillText = null, pillClass = '') => {
      const top = el('div', 'modal-header pending-header');
      top.appendChild(el('h3', 'modal-title', titleText));
      if (pillText) {
        top.appendChild(el('span', `pending-pill ${pillClass}`, pillText));
      }
      modal.appendChild(top);
    };

    const hasGoalieMask = (surv) => {
      const all = [...(surv?.hand_slots || []), ...(surv?.reserve_slots || [])];
      return all.some((c) => c && c.card_id === 'goalie_mask');
    };

    if (promptType === 'WOUND_ALLOCATION') {
      const rem = Number(payload.wounds_remaining ?? 1);
      buildHeader('🩸 傷害分配 / Wound Allocation', `剩餘傷害: ${rem}`, 'pill-danger');
      modal.appendChild(
        el(
          'div',
          'pending-subtitle',
          `區域 ${payload.zone_id || '?'} 遭受攻擊（ADJ-02）。請選擇 1 名同區存活倖存者承受 1 點傷害：`
        )
      );

      const grid = el('div', 'pending-choice-grid cols-2');
      const choices = Array.isArray(payload.allowed_choices) ? payload.allowed_choices : [];
      for (const sid of choices) {
        const s = survById.get(sid);
        const btn = el('button', 'pending-choice-card is-survivor-card');
        btn.type = 'button';
        btn.dataset.choice = sid;

        const thumb = el('div', 'pending-card-thumb');
        const img = el('img');
        img.alt = s?.name || sid;
        if (s) applyImageAsset(img, AssetRegistry.getSurvivorPortraitAsset(s));
        thumb.appendChild(img);

        const body = el('div', 'pending-card-body');
        body.appendChild(el('div', 'pending-card-title', s?.name || sid));

        const maxW = s?.max_wounds || 2;
        const wounds = s?.wounds_count || 0;
        const hpLeft = Math.max(0, maxW - wounds);
        body.appendChild(
          el(
            'div',
            'pending-card-meta',
            `HP ${'♥'.repeat(hpLeft)}${'♡'.repeat(Math.max(0, maxW - hpLeft))} (${wounds}/${maxW} Wounds)`
          )
        );
        if (s && hasGoalieMask(s)) {
          body.appendChild(el('span', 'pending-tag tag-shield', '🛡 Goalie Mask (4+ 格擋)'));
        }
        if (hpLeft <= 1) {
          body.appendChild(el('span', 'pending-tag tag-fatal', '☠ 致命傷 / FATAL'));
        }

        btn.append(thumb, body);
        btn.addEventListener('click', () => resolveChoice(sid));
        grid.appendChild(btn);
      }
      modal.appendChild(grid);
    } else if (
      promptType === 'EQUIPMENT_DISCARD_ON_WOUND' ||
      promptType === 'IS_THAT_ALL_NEGATE_CHOICE'
    ) {
      const isNegate = promptType === 'IS_THAT_ALL_NEGATE_CHOICE';
      const s = survById.get(payload.survivor_id);
      const sName = s?.name || payload.survivor_id || 'Survivor';

      if (isNegate) {
        buildHeader(
          '🛡 這就完了嗎？ / Is That All You\'ve Got?',
          `剩餘傷害: ${payload.wounds_remaining ?? 1}`,
          'pill-accent'
        );
        modal.appendChild(
          el(
            'div',
            'pending-subtitle',
            `${sName} 可選擇棄置 1 張裝備卡抵消 1 點傷害，或點選下方跳過並承受傷害：`
          )
        );
      } else {
        buildHeader('🎒 受傷棄裝 / Discard Equipment (ADJ-13)', '強制棄置 1 張', 'pill-danger');
        modal.appendChild(
          el(
            'div',
            'pending-subtitle',
            `${sName} 承受了 1 張傷口卡（ADJ-13：即使有空格仍須棄置 1 張非傷口裝備卡）：`
          )
        );
      }

      const cardsList = Array.isArray(payload.cards)
        ? payload.cards
        : (payload.allowed_choices || [])
            .filter((c) => c !== 'SKIP')
            .map((key) => ({ slot_key: key, slot_area: 'slot', slot_index: 0, card_id: key }));

      const grid = el('div', 'pending-choice-grid cols-2');
      for (const item of cardsList) {
        const def = lookupEquipmentDef(catalogs.equipment, item.card_id);
        const name = def?.name || String(item.card_id || item.slot_key).replace(/_/g, ' ');
        const btn = el('button', 'pending-choice-card is-equip-card');
        btn.type = 'button';
        btn.dataset.choice = item.slot_key;

        const thumb = el('div', 'pending-card-thumb equip-thumb');
        const img = el('img');
        img.alt = name;
        applyImageAsset(img, AssetRegistry.getEquipmentAsset(item.card_id, name));
        thumb.appendChild(img);

        const body = el('div', 'pending-card-body');
        body.appendChild(el('div', 'pending-card-title', name));
        const areaLbl =
          item.slot_area === 'hand'
            ? `手部 Hand ${(item.slot_index ?? 0) + 1}`
            : `背包 Reserve ${(item.slot_index ?? 0) + 1}`;
        body.appendChild(el('div', 'pending-card-meta', areaLbl));
        if (def) {
          body.appendChild(el('div', 'pending-card-stats', formatEquipmentStats(def)));
        }

        btn.append(thumb, body);
        btn.addEventListener('click', () => resolveChoice(item.slot_key));
        grid.appendChild(btn);
      }
      modal.appendChild(grid);

      if (isNegate) {
        const footer = el('div', 'modal-footer');
        const skipBtn = el('button', 'btn-danger-sm pending-skip-btn', '跳過並承受傷害 / SKIP');
        skipBtn.type = 'button';
        skipBtn.id = 'btn-pending-skip';
        skipBtn.dataset.choice = 'SKIP';
        skipBtn.addEventListener('click', () => resolveChoice('SKIP'));
        footer.appendChild(skipBtn);
        modal.appendChild(footer);
      }
    } else if (promptType === 'RANGED_TARGET_PRIORITY_TIE') {
      const tier = String(payload.tier || 'WALKERS');
      const remHits = Number(payload.remaining_hits ?? 1);
      const dmg = Number(payload.damage_per_hit ?? 1);
      const isFriendlyFire = tier === 'SURVIVORS';

      const tierNames = {
        SURVIVORS: '⚠ 友軍誤傷 / Friendly Fire (Survivors)',
        WALKERS: '行屍 / Walkers',
        FATTIES_ABOMINATIONS: '胖屍 / 憎惡 / Fatties & Abominations',
        RUNNERS: '奔跑者 / Runners',
      };

      buildHeader(
        '🎯 遠程目標優先權 / Target Priority Tie',
        `剩餘命中: ${remHits} · 傷害 ${dmg}`,
        isFriendlyFire ? 'pill-danger' : 'pill-accent'
      );
      modal.appendChild(
        el(
          'div',
          `pending-subtitle${isFriendlyFire ? ' is-warning-text' : ''}`,
          `目標區域 ${payload.target_zone_id || '?'} · 當前優先階層：${tierNames[tier] || tier}。請選擇 1 個承受命中的目標：`
        )
      );

      const grid = el('div', 'pending-choice-grid cols-2');
      const choices = Array.isArray(payload.allowed_choices) ? payload.allowed_choices : [];
      for (const cid of choices) {
        const btn = el(
          'button',
          `pending-choice-card${isFriendlyFire ? ' is-friendly-fire' : ' is-zombie-card'}`
        );
        btn.type = 'button';
        btn.dataset.choice = cid;

        if (isFriendlyFire) {
          const s = survById.get(cid);
          const thumb = el('div', 'pending-card-thumb');
          const img = el('img');
          img.alt = s?.name || cid;
          if (s) applyImageAsset(img, AssetRegistry.getSurvivorPortraitAsset(s));
          thumb.appendChild(img);

          const body = el('div', 'pending-card-body');
          body.appendChild(el('div', 'pending-card-title', s?.name || cid));
          body.appendChild(el('span', 'pending-tag tag-fatal', '⚠ FRIENDLY FIRE'));
          body.appendChild(
            el('div', 'pending-card-meta', `Wounds: ${s?.wounds_count ?? 0}/${s?.max_wounds ?? 2}`)
          );
          btn.append(thumb, body);
        } else {
          const z = zombieById.get(cid);
          const zType = String(z?.type || 'walker').toLowerCase();
          const reqDmg = zType === 'abomination' ? 3 : zType === 'fatty' ? 2 : 1;
          const canKill = dmg >= reqDmg;

          const thumb = el('div', 'pending-card-thumb');
          const img = el('img');
          img.alt = zType;
          applyImageAsset(img, AssetRegistry.getZombieStandeeAsset(zType));
          thumb.appendChild(img);

          const body = el('div', 'pending-card-body');
          body.appendChild(el('div', 'pending-card-title', `${zType.toUpperCase()} (${cid})`));
          body.appendChild(
            el(
              'span',
              `pending-tag ${canKill ? 'tag-kill' : 'tag-bounce'}`,
              canKill ? `✓ 可擊殺 (需 ${reqDmg} 傷)` : `🛡 無法擊穿 (需 ${reqDmg} 傷)`
            )
          );
          btn.append(thumb, body);
        }

        btn.addEventListener('click', () => resolveChoice(cid));
        grid.appendChild(btn);
      }
      modal.appendChild(grid);
    } else if (promptType === 'COMBAT_REROLL_CHOICE') {
      const sourceId = payload.source_card_id || 'plenty_of_ammo';
      const sourceDef = lookupEquipmentDef(catalogs.equipment, sourceId);
      const sourceName =
        sourceDef?.name || (sourceId === 'plenty_of_shells' ? 'Plenty of Shells' : 'Plenty of Ammo');
      const rolls = Array.isArray(payload.rolls) ? payload.rolls : [];
      const acc = Number(payload.accuracy ?? 4);
      const bonus = Number(payload.roll_bonus ?? 0);
      const hits = Number(payload.hits ?? 0);

      buildHeader(`🎲 ${sourceName} 重擲選擇`, `命中 ${hits}/${rolls.length}`, 'pill-accent');
      modal.appendChild(
        el(
          'div',
          'pending-subtitle',
          `持有「${sourceName}」（門檻 ${acc}+${bonus > 0 ? `，含 +${bonus} 加成` : ''}）。請選擇保留本次擲骰結果，或將全部骰子重擲一次：`
        )
      );

      const diceRow = el('div', 'pending-reroll-dice-row');
      for (const r of rolls) {
        const isHit = Math.min(6, r + bonus) >= acc;
        diceRow.appendChild(
          el('span', `pending-reroll-die${isHit ? ' is-hit' : ' is-miss'}`, String(r))
        );
      }
      modal.appendChild(diceRow);

      const grid = el('div', 'pending-choice-grid cols-2');

      const keepBtn = el('button', 'pending-choice-card is-keep-card');
      keepBtn.type = 'button';
      keepBtn.dataset.choice = 'KEEP';
      const keepBody = el('div', 'pending-card-body');
      keepBody.appendChild(el('div', 'pending-card-title', '✓ 保留結果 / Keep Result'));
      keepBody.appendChild(el('div', 'pending-card-meta', `直接套用目前 ${hits} 次命中`));
      keepBtn.appendChild(keepBody);
      keepBtn.addEventListener('click', () => resolveChoice('KEEP'));

      const rerollBtn = el('button', 'pending-choice-card is-reroll-card');
      rerollBtn.type = 'button';
      rerollBtn.dataset.choice = 'REROLL';
      const rerollThumb = el('div', 'pending-card-thumb');
      const rImg = el('img');
      rImg.alt = sourceName;
      applyImageAsset(rImg, AssetRegistry.getEquipmentAsset(sourceId, sourceName));
      rerollThumb.appendChild(rImg);
      const rerollBody = el('div', 'pending-card-body');
      rerollBody.appendChild(el('div', 'pending-card-title', '🎲 全部重擲一次 / Re-roll All'));
      rerollBody.appendChild(el('div', 'pending-card-meta', '新結果將完全取代本次擲骰'));
      rerollBtn.append(rerollThumb, rerollBody);
      rerollBtn.addEventListener('click', () => resolveChoice('REROLL'));

      grid.append(keepBtn, rerollBtn);
      modal.appendChild(grid);
    } else if (
      promptType === 'ABOMINATION_SPLIT_CHOICE' ||
      promptType === 'ABOMINATION_PATH_CHOICE'
    ) {
      const choices = Array.isArray(payload.allowed_choices) ? payload.allowed_choices : [];
      buildHeader('👹 憎惡路徑選擇 / Abomination Path (ADJ-03)', '永不分裂', 'pill-danger');
      modal.appendChild(
        el(
          'div',
          'pending-subtitle',
          `憎惡位於 ${payload.from_zone || '?'}，多條最短路徑距離相等。請選擇憎惡本步要進入的相鄰區域：`
        )
      );

      if (typeof onPulseZones === 'function' && choices.length > 0) {
        onPulseZones(choices);
      }

      const grid = el('div', 'pending-choice-grid cols-2');
      for (const zid of choices) {
        const zInfo = zoneById.get(zid);
        const survCount = (snap.survivors || []).filter((s) => s.is_alive && s.zone_id === zid).length;
        const zomCount = (snap.zombies || []).filter((z) => z.zone_id === zid).length;

        const btn = el('button', 'pending-choice-card is-zone-card');
        btn.type = 'button';
        btn.dataset.choice = zid;

        const body = el('div', 'pending-card-body');
        body.appendChild(el('div', 'pending-card-title', `📍 ${zid}`));
        body.appendChild(
          el(
            'div',
            'pending-card-meta',
            `${zInfo?.zone_type || 'ZONE'} · 倖存者 ${survCount} · 喪屍 ${zomCount}`
          )
        );
        btn.appendChild(body);
        btn.addEventListener('click', () => resolveChoice(zid));
        grid.appendChild(btn);
      }
      modal.appendChild(grid);
    } else if (promptType === 'LEVEL_UP_SKILL_CHOICE') {
      const tier = String(payload.tier || 'ORANGE').toUpperCase();
      const s = survById.get(payload.survivor_id);
      const sName = s?.name || payload.survivor_id || 'Survivor';
      const choices = Array.isArray(payload.allowed_choices) ? payload.allowed_choices : [];

      buildHeader(
        `⭐ 升級技能選擇 / Level Up (${tier})`,
        `${sName} · ${choices.length} 選 1`,
        tier === 'RED' ? 'pill-danger' : 'pill-accent'
      );
      modal.appendChild(
        el(
          'div',
          'pending-subtitle',
          `${sName} 晉升至 ${tier} 危險等級！請選擇 1 項永久解鎖的技能：`
        )
      );

      const list = el('div', 'pending-skill-list');
      for (const skId of choices) {
        const def = catalogs.skills?.[skId];
        const skName = def?.name || skId.replace(/_/g, ' ');
        const skDesc = def?.description || '官方 Season 1 技能';

        const btn = el('button', `pending-skill-card tier-${tier.toLowerCase()}`);
        btn.type = 'button';
        btn.dataset.choice = skId;
        btn.append(
          el('div', 'pending-skill-name', `★ ${skName}`),
          el('div', 'pending-skill-desc', skDesc)
        );
        btn.addEventListener('click', () => resolveChoice(skId));
        list.appendChild(btn);
      }
      modal.appendChild(list);
    } else {
      // Fallback for any future core prompt type (fail-loudly interactive selector)
      buildHeader(`⚠ 核心決策請求 / ${promptType}`, 'REQUIRED', 'pill-accent');
      modal.appendChild(el('div', 'pending-subtitle', JSON.stringify(payload)));
      const list = el('div', 'skill-picker-list');
      const choices = Array.isArray(payload.allowed_choices) ? payload.allowed_choices : [];
      for (const c of choices) {
        const btn = el('button', 'skill-picker-option', String(c));
        btn.type = 'button';
        btn.dataset.choice = String(c);
        btn.addEventListener('click', () => resolveChoice(c));
        list.appendChild(btn);
      }
      modal.appendChild(list);
    }

    this.containerEl.appendChild(modal);
    this.backdropEl.hidden = false;
  }

  // =========================================================================
  // 5. FULL-SCREEN CHARACTER ID & 4-TIER SKILL TREE SUBPAGE (SECTION 3.3)
  // =========================================================================

  /**
   * Opens the opaque full-screen Character ID & Skill Tree overlay.
   *
   * @param {{
   *   overlayEl: HTMLElement,
   *   snap: object,
   *   catalogs: { equipment: object, skills: object },
   *   roster: object[],
   *   initialSurvivorId: string | null,
   *   onClose: () => void
   * }} opts
   */
  openCharacterIdPage({ overlayEl, snap, catalogs, roster, initialSurvivorId, onClose }) {
    if (!overlayEl || !snap) return;

    const survivors = snap.survivors || [];
    if (survivors.length === 0) return;

    let selectedId = survivors.some((s) => s.id === initialSurvivorId)
      ? initialSurvivorId
      : snap.active_survivor_id || survivors[0].id;

    const rosterById = new Map((roster || []).map((r) => [r.id, r]));

    const closePage = () => {
      dismissSkillTooltip();
      overlayEl.hidden = true;
      overlayEl.innerHTML = '';
      if (typeof onClose === 'function') onClose();
    };

    const renderPage = () => {
      dismissSkillTooltip();
      overlayEl.innerHTML = '';
      const surv = survivors.find((s) => s.id === selectedId) || survivors[0];
      const rosterDef = rosterById.get(surv.id) || null;
      const dangerKey = String(surv.danger_level || 'BLUE').toLowerCase();

      const shell = el('div', 'char-id-shell');

      // Official subtle BG_TINT.png texture backdrop
      const bgTintImg = el('img', 'char-id-bg-tint');
      bgTintImg.alt = '';
      bgTintImg.setAttribute('aria-hidden', 'true');
      bgTintImg.draggable = false;
      applyImageAsset(bgTintImg, AssetRegistry.getUiAsset('bg_tint'));
      shell.appendChild(bgTintImg);

      // Top bar with Back button
      const topbar = el('header', 'char-id-topbar');
      const backBtn = el('button', 'btn-char-id-back', '← 返回戰場地圖');
      backBtn.type = 'button';
      backBtn.id = 'btn-close-char-id';
      backBtn.addEventListener('click', closePage);

      topbar.append(
        backBtn,
        el('div', 'char-id-heading', '🪪 倖存者檔案與技能樹 / CHARACTER ID & SKILL TREE'),
        el('span', `danger-badge danger-${dangerKey}`, String(surv.danger_level || 'BLUE'))
      );
      shell.appendChild(topbar);

      // Squad switcher tabs
      const tabsBar = el('div', 'char-id-tabs');
      for (const mate of survivors) {
        const isCurrent = mate.id === surv.id;
        const tab = el(
          'button',
          `char-id-tab${isCurrent ? ' is-selected' : ''}${!mate.is_alive ? ' is-dead' : ''}`
        );
        tab.type = 'button';
        tab.dataset.survivorId = mate.id;

        const tImg = el('img', 'char-id-tab-img');
        tImg.alt = mate.name;
        applyImageAsset(tImg, AssetRegistry.getSurvivorPortraitAsset(mate));

        const tInfo = el('div', 'char-id-tab-info');
        tInfo.append(
          el('span', 'char-id-tab-name', mate.name),
          el(
            'span',
            'char-id-tab-sub',
            mate.is_alive ? `XP ${mate.xp || 0} · ${mate.ap_remaining || 0} AP` : '☠ DEAD'
          )
        );
        tab.append(tImg, tInfo);
        tab.addEventListener('click', () => {
          selectedId = mate.id;
          renderPage();
        });
        tabsBar.appendChild(tab);
      }
      shell.appendChild(tabsBar);

      // Main 2-column landscape dashboard (Left: Hero + Danger Bar + Art-Only Equipment | Right: Clean 4-Tier Skill Tree)
      const body = el('div', 'char-id-body');

      // ---- LEFT COLUMN ----
      const leftCol = el('div', 'char-id-left');

      // Hero header row: Portrait beside bold Name/Role + 2x2 Vitals + Official Danger Bar
      const heroRow = el('div', 'char-id-hero');
      const portraitBox = el('div', `char-id-portrait-box${!surv.is_alive ? ' is-dead' : ''}`);
      portraitBox.style.borderColor = AssetRegistry.getSurvivorAccentColor(surv.id);
      const pImg = el('img', 'char-id-portrait-img');
      pImg.alt = surv.name;
      applyImageAsset(pImg, AssetRegistry.getSurvivorPortraitAsset(surv));
      portraitBox.appendChild(pImg);

      const idBlock = el('div', 'char-id-identity');
      idBlock.append(
        el('h2', 'char-id-name', surv.name),
        el(
          'div',
          'char-id-role',
          `${surv.role || rosterDef?.role || 'Survivor'}${surv.is_custom ? ' · Custom' : ''}`
        )
      );

      const maxW = surv.max_wounds || 2;
      const wounds = surv.wounds_count || 0;
      const hpLeft = surv.is_alive ? Math.max(0, maxW - wounds) : 0;
      const xpVal = surv.xp || 0;

      const statsGrid = el('div', 'char-id-stats-grid');
      const mkStat = (lbl, val, extraClass = '') => {
        const box = el('div', `char-id-stat ${extraClass}`);
        box.append(el('span', 'char-id-stat-lbl', lbl), el('span', 'char-id-stat-val', val));
        return box;
      };
      statsGrid.append(
        mkStat('HP', `${'♥'.repeat(hpLeft)}${'♡'.repeat(Math.max(0, maxW - hpLeft))}`, 'stat-hp'),
        mkStat('AP', `${surv.ap_remaining || 0} / ${surv.ap_max || 3}`, 'stat-ap'),
        mkStat('XP', `${xpVal} / 43`, 'stat-xp'),
        mkStat('ZONE', surv.in_car_id ? `${surv.zone_id} (車內)` : surv.zone_id || '—', 'stat-zone')
      );
      idBlock.appendChild(statsGrid);

      heroRow.append(portraitBox, idBlock);
      leftCol.appendChild(heroRow);

      // Full-width Official BG_DANGER_BAR + Sliding MARKER
      leftCol.appendChild(createDangerBarElement(xpVal, surv.danger_level, 'char-id'));

      // Equipment Grid — ART ONLY (2 Hand + 3/4 Reserve, zero redundant text labels)
      const equipSec = el('section', 'char-id-section char-id-equip-sec');
      const reserveCap = survivorHasHoard(surv) ? 4 : 3;
      const handSlots = surv.hand_slots || [];
      const reserveSlots = surv.reserve_slots || [];
      equipSec.appendChild(
        el(
          'div',
          'char-id-sec-title',
          `當前裝備 / Equipment (${handSlots.length}/2 · ${reserveSlots.length}/${reserveCap})`
        )
      );

      const buildEquipTile = (slotKind, card) => {
        const kindClass = slotKind === 'hand' ? 'is-hand-slot' : 'is-reserve-slot';
        const isWound = Boolean(card && (card.is_wound || card.card_id === 'wounded'));
        const isUnloaded = Boolean(card && card.requires_reload && card.is_loaded === false);
        const box = el(
          'div',
          `char-id-equip-slot is-art-only ${kindClass}${card ? ' is-filled' : ' is-empty'}${
            isWound ? ' is-wound' : ''
          }${isUnloaded ? ' is-unloaded' : ''}`
        );
        box.dataset.slotKind = slotKind;
        if (card) {
          const def = lookupEquipmentDef(catalogs.equipment, card.card_id);
          const name = isWound ? 'Wounded' : def?.name || card.card_id.replace(/_/g, ' ');
          box.dataset.cardId = card.card_id;
          box.title = name;
          const img = el('img', 'char-id-equip-img');
          img.alt = name;
          img.draggable = false;
          applyImageAsset(img, AssetRegistry.getEquipmentAsset(card.card_id, name));
          box.appendChild(img);
          if (isUnloaded) {
            box.appendChild(el('span', 'equip-badge badge-unloaded', '空彈'));
          }
        }
        return box;
      };

      const handGrid = el('div', 'char-id-equip-grid cols-2 is-hand-row');
      for (let i = 0; i < 2; i++) {
        handGrid.appendChild(buildEquipTile('hand', handSlots[i] || null));
      }
      const resGrid = el('div', `char-id-equip-grid cols-${reserveCap === 4 ? '4' : '3'} is-reserve-row`);
      for (let i = 0; i < reserveCap; i++) {
        resGrid.appendChild(buildEquipTile('reserve', reserveSlots[i] || null));
      }
      equipSec.append(handGrid, resGrid);
      leftCol.appendChild(equipSec);

      // ---- RIGHT COLUMN: CLEAN 4-TIER SKILL TREE (TAP FOR FLOATING TOOLTIP) ----
      const rightCol = el('div', 'char-id-right');
      const treeSec = el('section', 'char-id-section char-id-tree-sec');
      const treeHeader = el('div', 'char-id-sec-title char-id-tree-title-row');
      treeHeader.append(
        el('span', '', '四階技能樹 / 4-Tier Skill Tree (BLUE → RED)'),
        el('span', 'char-id-tree-hint', '點擊技能名稱檢視說明 / Tap skill for info')
      );
      treeSec.appendChild(treeHeader);

      const unlockedSet = new Set(
        (surv.unlocked_skills || []).map((sk) => String(sk).toLowerCase())
      );
      const rawTree = rosterDef?.skills || surv.skills || {};
      const tiers = [
        { key: 'blue', label: 'BLUE · 0–6 XP', shortLabel: 'BLUE', badge: 'danger-blue' },
        { key: 'yellow', label: 'YELLOW · 7–18 XP', shortLabel: 'YELLOW', badge: 'danger-yellow' },
        { key: 'orange', label: 'ORANGE · 19–42 XP (2選1)', shortLabel: 'ORANGE', badge: 'danger-orange' },
        { key: 'red', label: 'RED · 43+ XP (3選1)', shortLabel: 'RED', badge: 'danger-red' },
      ];

      const treeList = el('div', 'skill-tree-tiers');
      for (const tier of tiers) {
        const tierRow = el('div', `skill-tree-tier tier-${tier.key}`);
        const tierHead = el('div', 'skill-tree-tier-head');
        tierHead.appendChild(el('span', `danger-badge ${tier.badge} tier-lg-badge`, tier.label));
        tierRow.appendChild(tierHead);

        const rawSkills = rawTree[tier.key];
        const skillIds = Array.isArray(rawSkills) ? rawSkills : rawSkills ? [rawSkills] : [];
        const nodesWrap = el('div', `skill-tree-nodes count-${Math.min(3, Math.max(1, skillIds.length))}`);

        for (const skId of skillIds) {
          const def = catalogs.skills?.[skId];
          const skName = def?.name || String(skId).replace(/_/g, ' ');
          const skDesc = def?.description || '';
          const isUnlocked =
            unlockedSet.has(String(skId).toLowerCase()) ||
            unlockedSet.has(String(skName).toLowerCase());

          const node = el(
            'button',
            `skill-tree-node tier-${tier.key}${isUnlocked ? ' is-unlocked' : ' is-locked'}`
          );
          node.type = 'button';
          node.dataset.skillId = String(skId);
          node.dataset.skillName = skName;
          node.title = '點擊檢視技能說明 / Tap for skill description';

          const titleLine = el('div', 'skill-tree-node-head');
          titleLine.append(
            el('span', 'skill-tree-node-name', skName),
            el(
              'span',
              `skill-tree-node-state ${isUnlocked ? 'state-unlocked' : 'state-locked'}`,
              isUnlocked ? 'UNLOCKED' : 'LOCKED'
            )
          );
          node.appendChild(titleLine);

          node.addEventListener('click', (ev) => {
            ev.stopPropagation();
            showSkillTooltip(node, {
              name: skName,
              description: skDesc,
              tierKey: tier.key,
              tierLabel: tier.shortLabel,
              isUnlocked,
            });
          });
          nodesWrap.appendChild(node);
        }

        tierRow.appendChild(nodesWrap);
        treeList.appendChild(tierRow);
      }
      treeSec.appendChild(treeList);
      rightCol.appendChild(treeSec);

      body.append(leftCol, rightCol);
      shell.appendChild(body);
      overlayEl.appendChild(shell);
      overlayEl.hidden = false;
    };

    renderPage();
  }
}
