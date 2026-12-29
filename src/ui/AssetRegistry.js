/**
 * Zombicide V4 — Central Asset Registry & Inline SVG Fallback Generator (M2B-1)
 *
 * Maps Season 1 tiles, survivors, zombies, equipment, tokens, and vehicles to
 * local `./assets/...` files, with crisp inline SVG data-URI fallbacks whenever
 * a specific artwork file is absent (zero broken <img> elements permitted).
 *
 * Pure ES6 module — safe to import in both Browser and Node.js test environments.
 */

const OFFICIAL_TILE_FILES = new Set([
  '1B.jpg', '1C.jpg', '2B.jpg', '2C.jpg', '3B.jpg', '3C.jpg',
  '4B.jpg', '4C.jpg', '4D.jpg', '4E.jpg', '5B.jpg', '5C.jpg',
  '5D.jpg', '5E.jpg', '5F.jpg', '6B.jpg', '6C.jpg', '7B.jpg',
]);

const SURVIVOR_STANDEE_FILES = Object.freeze({
  amy: 'amy_standee.png',
  doug: 'doug_standee.png',
  josh: 'josh_standee.png',
  ned: 'ned_standee.png',
  phil: 'phil_standee.png',
  wanda: 'wanda_standee.png',
});

const SURVIVOR_ACCENT_COLORS = Object.freeze({
  wanda: '#ec4899',
  amy: '#a855f7',
  doug: '#38bdf8',
  josh: '#f59e0b',
  ned: '#22c55e',
  phil: '#3b82f6',
});

const ZOMBIE_STANDEE_FILES = Object.freeze({
  walker: 'walker_standee.png',
  runner: 'runner_standee.png',
  fatty: 'fatty_standee.png',
  abomination: 'abomination_standee.png',
});

const EQUIPMENT_CARD_FILES = Object.freeze({
  aaahh: 'aaahh.png',
  baseball_bat: 'baseball_bat.png',
  canned_food: 'canned_food.png',
  chainsaw: 'chainsaw.png',
  crowbar: 'crowbar.png',
  evil_twins: 'evil_twins.png',
  fire_axe: 'fire_axe.png',
  flashlight: 'flashlight.png',
  gasoline: 'gasoline.png',
  glass_bottle: 'glass_bottle.png',
  goalie_mask: 'goalie_mask.png',
  katana: 'katana.png',
  ma_shotgun: 'ma_shotgun.png',
  machete: 'machete.png',
  molotov: 'molotov.png',
  pan: 'pan.png',
  pistol: 'pistol.png',
  plenty_of_ammo: 'plenty_of_ammo.png',
  plenty_of_shells: 'plenty_of_shells.png',
  rice: 'rice.png',
  rifle: 'rifle.png',
  sawed_off: 'sawed_off_shotgun.png',
  sawed_off_shotgun: 'sawed_off_shotgun.png',
  scope: 'scope.png',
  shotgun: 'shotgun.png',
  submachine_gun: 'submachine_gun.png',
  water: 'water.png',
  wounded: 'wounded.png',
});

const TOKEN_FILES = Object.freeze({
  blue_spawn: 'blue_spawn.png',
  red_spawn: 'red_spawn.png',
  blue_X: 'blue_X.png',
  green_X: 'green_X.png',
  red_X: 'red_X.png',
  door_closed_blue: 'door_closed_blue.png',
  door_closed_green: 'door_closed_green.png',
  door_closed_red: 'door_closed_red.png',
  door_open_blue: 'door_open_blue.png',
  door_open_green: 'door_open_green.png',
  door_open_red: 'door_open_red.png',
  exit: 'exit.png',
  noise: 'noise.png',
  pimpmobile: 'pimpmobile.png',
  player_start: 'player_start.png',
  police_car: 'police_car.png',
});

const UI_FILES = Object.freeze({
  bg_danger_bar: 'BG_DANGER_BAR.png',
  marker: 'MARKER.png',
  bg_tint: 'BG_TINT.png',
});

/**
 * Encode an SVG string safely into a data URI.
 * @param {string} svg
 * @returns {string}
 */
function svgToDataUri(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Generate a crisp SVG standee/portrait fallback for custom or unmapped survivors.
 * @param {string} label
 * @param {string} [accent='#f97316']
 * @returns {string}
 */
export function makeSurvivorFallbackSvg(label = 'SURVIVOR', accent = '#f97316') {
  const initials = escapeXml(String(label || 'S').slice(0, 2).toUpperCase());
  const safeName = escapeXml(String(label || 'Survivor').slice(0, 12));
  return svgToDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 180">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#27272a"/>
          <stop offset="100%" stop-color="#121215"/>
        </linearGradient>
      </defs>
      <rect x="6" y="6" width="108" height="168" rx="14" fill="url(#bg)" stroke="${accent}" stroke-width="4"/>
      <circle cx="60" cy="58" r="24" fill="${accent}" opacity="0.25" stroke="${accent}" stroke-width="3"/>
      <path d="M26 146 C28 106, 92 106, 94 146 Z" fill="${accent}" opacity="0.3" stroke="${accent}" stroke-width="3"/>
      <text x="60" y="66" text-anchor="middle" fill="#fafafa" font-size="22" font-weight="800" font-family="system-ui, sans-serif">${initials}</text>
      <text x="60" y="164" text-anchor="middle" fill="#f4f4f5" font-size="12" font-weight="700" font-family="system-ui, sans-serif">${safeName}</text>
    </svg>
  `);
}

/**
 * Generate a crisp SVG fallback standee for any zombie type.
 * @param {string} zombieType
 * @returns {string}
 */
export function makeZombieFallbackSvg(zombieType = 'walker') {
  const colors = {
    walker: '#84cc16',
    runner: '#f97316',
    fatty: '#a855f7',
    abomination: '#dc2626',
  };
  const c = colors[zombieType] || '#84cc16';
  const code = escapeXml(String(zombieType || 'Z').slice(0, 3).toUpperCase());
  return svgToDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 150">
      <rect x="6" y="6" width="88" height="138" rx="12" fill="#18181b" stroke="${c}" stroke-width="4"/>
      <circle cx="50" cy="48" r="18" fill="${c}" opacity="0.28" stroke="${c}" stroke-width="3"/>
      <path d="M22 126 L36 74 L64 74 L78 126 Z" fill="${c}" opacity="0.24" stroke="${c}" stroke-width="3"/>
      <text x="50" y="140" text-anchor="middle" fill="#fafafa" font-size="13" font-weight="800" font-family="monospace">${code}</text>
    </svg>
  `);
}

/**
 * Generate a crisp SVG equipment card fallback (used for derived `sniper_rifle` or missing cards).
 * @param {string} itemId
 * @param {string} [label]
 * @returns {string}
 */
export function makeEquipmentFallbackSvg(itemId = 'item', label = null) {
  const isSniper = itemId === 'sniper_rifle';
  const isWound = itemId === 'wounded';
  const accent = isWound ? '#ef4444' : isSniper ? '#f97316' : '#a1a1aa';
  const title = escapeXml(
    (label || String(itemId).replace(/_/g, ' ').toUpperCase()).slice(0, 16)
  );
  const icon = isSniper
    ? `<circle cx="70" cy="74" r="24" fill="none" stroke="#f97316" stroke-width="3"/>
       <line x1="70" y1="42" x2="70" y2="106" stroke="#f97316" stroke-width="2.5"/>
       <line x1="38" y1="74" x2="102" y2="74" stroke="#f97316" stroke-width="2.5"/>
       <circle cx="70" cy="74" r="5" fill="#facc15"/>`
    : `<rect x="34" y="54" width="72" height="38" rx="8" fill="${accent}" opacity="0.22" stroke="${accent}" stroke-width="3"/>`;

  return svgToDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 200">
      <defs>
        <linearGradient id="cardBg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#27272a"/>
          <stop offset="100%" stop-color="#141418"/>
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="132" height="192" rx="10" fill="url(#cardBg)" stroke="${accent}" stroke-width="3"/>
      <rect x="12" y="14" width="116" height="24" rx="4" fill="#09090b" opacity="0.8"/>
      <text x="70" y="30" text-anchor="middle" fill="#fafafa" font-size="10.5" font-weight="800" font-family="system-ui, sans-serif">${title}</text>
      ${icon}
      <text x="70" y="176" text-anchor="middle" fill="${accent}" font-size="10" font-weight="700" font-family="monospace">${isSniper ? 'CRAFTED · R1-3' : 'EQUIPMENT'}</text>
    </svg>
  `);
}

/**
 * Generate a crisp inline SVG fallback for Manhole indicators (no Drive PNG).
 * @returns {string}
 */
export function makeManholeFallbackSvg() {
  return svgToDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
      <circle cx="32" cy="32" r="28" fill="#27272a" stroke="#71717a" stroke-width="4"/>
      <circle cx="32" cy="32" r="21" fill="#18181b" stroke="#a1a1aa" stroke-width="2" stroke-dasharray="6 4"/>
      <line x1="16" y1="24" x2="48" y2="24" stroke="#71717a" stroke-width="3"/>
      <line x1="14" y1="32" x2="50" y2="32" stroke="#71717a" stroke-width="3"/>
      <line x1="16" y1="40" x2="48" y2="40" stroke="#71717a" stroke-width="3"/>
    </svg>
  `);
}

/**
 * Generate a crisp SVG fallback for vehicles or generic tokens.
 * @param {string} label
 * @param {string} [accent='#38bdf8']
 * @returns {string}
 */
export function makeTokenFallbackSvg(label = 'TOKEN', accent = '#f97316') {
  const safe = escapeXml(String(label).slice(0, 8).toUpperCase());
  return svgToDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">
      <circle cx="40" cy="40" r="34" fill="#18181b" stroke="${accent}" stroke-width="4"/>
      <text x="40" y="45" text-anchor="middle" fill="#fafafa" font-size="12" font-weight="800" font-family="monospace">${safe}</text>
    </svg>
  `);
}

export function getTileImageUrl(imageFile) {
  if (imageFile && OFFICIAL_TILE_FILES.has(imageFile)) {
    return `./assets/tiles/${imageFile}`;
  }
  return makeTokenFallbackSvg(imageFile || 'TILE', '#f97316');
}

export function getSurvivorAccentColor(survivorId) {
  const key = String(survivorId || '').toLowerCase();
  return SURVIVOR_ACCENT_COLORS[key] || '#f97316';
}

export function getSurvivorStandeeAsset(survivor) {
  const id = typeof survivor === 'string' ? survivor : survivor?.id;
  const name = typeof survivor === 'string' ? survivor : survivor?.name || id;
  const customSprite = typeof survivor === 'object' ? survivor?.sprite_asset : null;
  const fallback = makeSurvivorFallbackSvg(name, getSurvivorAccentColor(id));

  if (customSprite && typeof customSprite === 'string' && customSprite.trim().length > 0) {
    return { src: customSprite, fallback, isRealAsset: true };
  }
  const file = SURVIVOR_STANDEE_FILES[String(id || '').toLowerCase()];
  if (file) {
    return { src: `./assets/survivors/${file}`, fallback, isRealAsset: true };
  }
  return { src: fallback, fallback, isRealAsset: false };
}

export function getSurvivorPortraitAsset(survivor) {
  const id = typeof survivor === 'string' ? survivor : survivor?.id;
  const name = typeof survivor === 'string' ? survivor : survivor?.name || id;
  const customPortrait = typeof survivor === 'object' ? survivor?.portrait_asset : null;
  const fallback = makeSurvivorFallbackSvg(name, getSurvivorAccentColor(id));

  if (customPortrait && typeof customPortrait === 'string' && customPortrait.trim().length > 0) {
    return { src: customPortrait, fallback, isRealAsset: true };
  }
  const file = SURVIVOR_STANDEE_FILES[String(id || '').toLowerCase()];
  if (file) {
    return { src: `./assets/survivors/${file}`, fallback, isRealAsset: true };
  }
  return { src: fallback, fallback, isRealAsset: false };
}

export function getZombieStandeeAsset(zombieType) {
  const key = String(zombieType || 'walker').toLowerCase();
  const fallback = makeZombieFallbackSvg(key);
  const file = ZOMBIE_STANDEE_FILES[key];
  if (file) {
    return { src: `./assets/zombies/${file}`, fallback, isRealAsset: true };
  }
  return { src: fallback, fallback, isRealAsset: false };
}

export function getEquipmentAsset(itemId, itemName = null) {
  const key = String(itemId || '').toLowerCase();
  const fallback = makeEquipmentFallbackSvg(key, itemName);
  const file = EQUIPMENT_CARD_FILES[key];
  if (file) {
    return { src: `./assets/equipment/${file}`, fallback, isRealAsset: true };
  }
  return { src: fallback, fallback, isRealAsset: false };
}

export function getVehicleAsset(carType) {
  const key = String(carType || 'police_car').toLowerCase();
  const fallback = makeTokenFallbackSvg(key === 'pimpmobile' ? 'PIMP' : 'POLICE', '#facc15');
  const file = key === 'pimpmobile' ? TOKEN_FILES.pimpmobile : TOKEN_FILES.police_car;
  if (file) {
    return { src: `./assets/tokens/${file}`, fallback, isRealAsset: true };
  }
  return { src: fallback, fallback, isRealAsset: false };
}

/**
 * Resolve Door artwork based on live open state and color lock.
 * Closed = Red (or color-locked Blue/Green), Open = Green (or color-locked Blue/Green open).
 */
export function getDoorAsset({ isOpen = false, colorLock = null } = {}) {
  const color = colorLock ? String(colorLock).toLowerCase() : null;
  let tokenKey = isOpen ? 'door_open_green' : 'door_closed_red';
  if (color === 'blue') {
    tokenKey = isOpen ? 'door_open_blue' : 'door_closed_blue';
  } else if (color === 'green') {
    tokenKey = isOpen ? 'door_open_green' : 'door_closed_green';
  }
  const accent = isOpen ? '#22c55e' : color === 'blue' ? '#3b82f6' : color === 'green' ? '#22c55e' : '#ef4444';
  const fallback = makeTokenFallbackSvg(isOpen ? 'OPEN' : 'DOOR', accent);
  const file = TOKEN_FILES[tokenKey];
  return file
    ? { src: `./assets/tokens/${file}`, fallback, isRealAsset: true }
    : { src: fallback, fallback, isRealAsset: false };
}

export function getObjectiveAsset(objectiveType = 'STANDARD') {
  const key = String(objectiveType || 'STANDARD').toLowerCase();
  let tokenKey = 'red_X';
  let accent = '#ef4444';
  if (key === 'blue') {
    tokenKey = 'blue_X';
    accent = '#3b82f6';
  } else if (key === 'green') {
    tokenKey = 'green_X';
    accent = '#22c55e';
  }
  const fallback = makeTokenFallbackSvg('OBJ', accent);
  return { src: `./assets/tokens/${TOKEN_FILES[tokenKey]}`, fallback, isRealAsset: true };
}

export function getTokenAsset(tokenType) {
  const key = String(tokenType || '').toLowerCase();
  if (key === 'manhole') {
    const svg = makeManholeFallbackSvg();
    return { src: svg, fallback: svg, isRealAsset: false };
  }
  const map = {
    noise: ['noise', '#facc15'],
    red_spawn: ['red_spawn', '#ef4444'],
    blue_spawn: ['blue_spawn', '#3b82f6'],
    exit: ['exit', '#22c55e'],
    player_start: ['player_start', '#38bdf8'],
  };
  const entry = map[key];
  if (entry && TOKEN_FILES[entry[0]]) {
    return {
      src: `./assets/tokens/${TOKEN_FILES[entry[0]]}`,
      fallback: makeTokenFallbackSvg(key, entry[1]),
      isRealAsset: true,
    };
  }
  const fallback = makeTokenFallbackSvg(key || 'TKN', '#f97316');
  return { src: fallback, fallback, isRealAsset: false };
}

export function getUiAsset(uiKey) {
  const key = String(uiKey || '').toLowerCase();
  const file = UI_FILES[key];
  let fallback = makeTokenFallbackSvg(key || 'UI', '#f97316');
  if (key === 'bg_danger_bar') {
    fallback = svgToDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 34">
        <rect x="0" y="0" width="70" height="34" fill="#2563eb"/>
        <rect x="70" y="0" width="120" height="34" fill="#eab308"/>
        <rect x="190" y="0" width="240" height="34" fill="#f97316"/>
        <rect x="430" y="0" width="10" height="34" fill="#dc2626"/>
      </svg>
    `);
  } else if (key === 'marker') {
    fallback = svgToDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 48">
        <polygon points="2,2 22,2 22,30 12,46 2,30" fill="#18181b" stroke="#facc15" stroke-width="3"/>
      </svg>
    `);
  } else if (key === 'bg_tint') {
    fallback = svgToDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">
        <rect x="0" y="0" width="320" height="200" fill="#12141a"/>
      </svg>
    `);
  }
  if (file) {
    return { src: `./assets/ui/${file}`, fallback, isRealAsset: true };
  }
  return { src: fallback, fallback, isRealAsset: false };
}

/**
 * Attach a guaranteed zero-broken-image fallback handler to an <img> element.
 * @param {HTMLImageElement} imgEl
 * @param {{ src: string, fallback: string }} asset
 */
export function applyImageAsset(imgEl, asset) {
  imgEl.dataset.fallbackApplied = '0';
  imgEl.onerror = () => {
    if (imgEl.dataset.fallbackApplied === '1') return;
    imgEl.dataset.fallbackApplied = '1';
    imgEl.src = asset.fallback;
  };
  imgEl.src = asset.src;
}

export const AssetRegistry = Object.freeze({
  getTileImageUrl,
  getSurvivorAccentColor,
  getSurvivorStandeeAsset,
  getSurvivorPortraitAsset,
  getZombieAsset: getZombieStandeeAsset,
  getZombieStandeeAsset,
  getEquipmentAsset,
  getVehicleAsset,
  getDoorAsset,
  getObjectiveAsset,
  getTokenAsset,
  getUiAsset,
  applyImageAsset,
  makeSurvivorFallbackSvg,
  makeZombieFallbackSvg,
  makeEquipmentFallbackSvg,
  makeManholeFallbackSvg,
  makeTokenFallbackSvg,
});
