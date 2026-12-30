/**
 * Zombicide Season 1 V4 — Minimal Offline Service Worker
 *
 * Precaches index.html, manifest.json, src/, data/, and all assets/ files
 * for 100% offline play, with cache-first same-origin GET resolution.
 */

const CACHE_NAME = 'zombicide-v4-offline-v7';

const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './assets/equipment/aaahh.png',
  './assets/equipment/baseball_bat.png',
  './assets/equipment/canned_food.png',
  './assets/equipment/chainsaw.png',
  './assets/equipment/crowbar.png',
  './assets/equipment/evil_twins.png',
  './assets/equipment/fire_axe.png',
  './assets/equipment/flashlight.png',
  './assets/equipment/gasoline.png',
  './assets/equipment/glass_bottle.png',
  './assets/equipment/goalie_mask.png',
  './assets/equipment/katana.png',
  './assets/equipment/ma_shotgun.png',
  './assets/equipment/machete.png',
  './assets/equipment/molotov.png',
  './assets/equipment/pan.png',
  './assets/equipment/pistol.png',
  './assets/equipment/plenty_of_ammo.png',
  './assets/equipment/plenty_of_shells.png',
  './assets/equipment/rice.png',
  './assets/equipment/rifle.png',
  './assets/equipment/sawed_off_shotgun.png',
  './assets/equipment/scope.png',
  './assets/equipment/shotgun.png',
  './assets/equipment/submachine_gun.png',
  './assets/equipment/water.png',
  './assets/equipment/wounded.png',
  './assets/survivors/amy_standee.png',
  './assets/survivors/doug_standee.png',
  './assets/survivors/josh_standee.png',
  './assets/survivors/ned_standee.png',
  './assets/survivors/phil_standee.png',
  './assets/survivors/wanda_standee.png',
  './assets/tiles/1B.jpg',
  './assets/tiles/1C.jpg',
  './assets/tiles/2B.jpg',
  './assets/tiles/2C.jpg',
  './assets/tiles/3B.jpg',
  './assets/tiles/3C.jpg',
  './assets/tiles/4B.jpg',
  './assets/tiles/4C.jpg',
  './assets/tiles/4D.jpg',
  './assets/tiles/4E.jpg',
  './assets/tiles/5B.jpg',
  './assets/tiles/5C.jpg',
  './assets/tiles/5D.jpg',
  './assets/tiles/5E.jpg',
  './assets/tiles/5F.jpg',
  './assets/tiles/6B.jpg',
  './assets/tiles/6C.jpg',
  './assets/tiles/7B.jpg',
  './assets/tokens/blue_X.png',
  './assets/tokens/blue_spawn.png',
  './assets/tokens/contact-repaired.png',
  './assets/tokens/door_closed_blue.png',
  './assets/tokens/door_closed_green.png',
  './assets/tokens/door_closed_red.png',
  './assets/tokens/door_open_blue.png',
  './assets/tokens/door_open_green.png',
  './assets/tokens/door_open_red.png',
  './assets/tokens/exit.png',
  './assets/tokens/green_X.png',
  './assets/tokens/noise.png',
  './assets/tokens/pimpmobile.png',
  './assets/tokens/player_start.png',
  './assets/tokens/police_car.png',
  './assets/tokens/red_X.png',
  './assets/tokens/red_spawn.png',
  './assets/ui/BG_DANGER_BAR.png',
  './assets/ui/BG_TINT.png',
  './assets/ui/MARKER.png',
  './assets/zombies/abomination_standee.png',
  './assets/zombies/fatty_standee.png',
  './assets/zombies/runner_standee.png',
  './assets/zombies/walker_standee.png',
  './data/equipment_s1.json',
  './data/missions/mission_s1_m00.json',
  './data/missions/mission_s1_m01.json',
  './data/missions/mission_s1_m02.json',
  './data/missions/mission_s1_m03.json',
  './data/missions/mission_s1_m04.json',
  './data/missions/mission_s1_m05.json',
  './data/missions/mission_s1_m06.json',
  './data/missions/mission_s1_m07.json',
  './data/missions/mission_s1_m08.json',
  './data/missions/mission_s1_m09.json',
  './data/missions/mission_s1_m10.json',
  './data/spawn_s1.json',
  './data/survivors_s1.json',
  './data/zombicide_s1_tiles.json',
  './src/core/ActionEngine.js',
  './src/core/CombatEngine.js',
  './src/core/DataLoader.js',
  './src/core/DataValidator.js',
  './src/core/EventBus.js',
  './src/core/GameEngine.js',
  './src/core/GameState.js',
  './src/core/MissionAssembler.js',
  './src/core/NoiseEngine.js',
  './src/core/SkillEngine.js',
  './src/core/StateMachine.js',
  './src/core/TopologyEngine.js',
  './src/core/ZombieEngine.js',
  './src/ui/AssetRegistry.js',
  './src/ui/BrowserDataLoader.js',
  './src/ui/MapRenderer.js',
  './src/ui/ModalController.js',
  './src/ui/SaveManager.js',
  './src/ui/SidebarRenderer.js',
  './src/ui/VfxController.js',
  './src/ui/app.js',
  './src/ui/map_inspector.js',
  './src/ui/styles.css',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((resp) => {
          if (resp && resp.ok && resp.type === 'basic') {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return resp;
        })
        .catch(() => {
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('Offline resource unavailable', {
            status: 503,
            statusText: 'Service Unavailable',
          });
        });
    })
  );
});
