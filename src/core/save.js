// Versioned saves: IndexedDB, falling back to localStorage, then memory.
import { SAVE_VERSION, setupCup, jobOffers, strengthRank, indexWorld } from './career.js';
import { setRatingShift } from './player.js';
import { seasonStart, sellSeasonTickets, stDefault } from './matchday.js';
import { commercialStart, autoSign } from './commercial.js';
import { initFacilities } from './infra.js';
import { setClock, finOf, itemise, post } from './ledger.js';
import { startRep, clamp } from './manager.js';
import { stream } from './rng.js';
import { upgradeV2 } from './negotiation.js';

const DB = 'bg27-club-xi', LEGACY_DB = 'bg27-gaffer', STORE = 'saves', SLOTS = [1, 2, 3];
let dbp = null, mode = 'idb';
const mem = new Map();

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  }).then(async db => { await migrateLegacy(db); return db; })
    .catch(() => { mode = tryLocal() ? 'local' : 'memory'; migrateLegacyLocal(); return null; });
  return dbp;
}

/** One-time copy of saves made under the game's previous storage name. */
async function migrateLegacy(db) {
  const done = await new Promise(res => { const r = db.transaction(STORE).objectStore(STORE).get('migrated'); r.onsuccess = () => res(!!r.result); r.onerror = () => res(true); });
  if (done) return;
  const entries = await new Promise(res => {
    try {
      const r = indexedDB.open(LEGACY_DB);
      r.onupgradeneeded = () => r.transaction.abort(); // no legacy database: do not create one
      r.onerror = () => res([]);
      r.onsuccess = () => {
        const old = r.result;
        if (!old.objectStoreNames.contains(STORE)) { old.close(); return res([]); }
        const out = [], cur = old.transaction(STORE).objectStore(STORE).openCursor();
        cur.onsuccess = () => { const c = cur.result; if (c) { out.push([c.key, c.value]); c.continue(); } else { old.close(); res(out); } };
        cur.onerror = () => { old.close(); res([]); };
      };
    } catch { res([]); }
  });
  await new Promise(res => {
    const tx = db.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE);
    for (const [k, v] of entries) st.put(v, k);
    st.put(true, 'migrated');
    tx.oncomplete = res; tx.onerror = res;
  });
}
function migrateLegacyLocal() {
  try {
    if (localStorage.getItem(`${DB}:migrated`)) return;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith(`${LEGACY_DB}:`)) localStorage.setItem(`${DB}:${k.slice(LEGACY_DB.length + 1)}`, localStorage.getItem(k));
    }
    localStorage.setItem(`${DB}:migrated`, '1');
  } catch { /* storage unavailable */ }
}
function tryLocal() { try { localStorage.setItem('_t', '1'); localStorage.removeItem('_t'); return true; } catch { return false; } }

async function put(key, val) {
  const db = await open();
  if (db) return new Promise((res, rej) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(val, key); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  if (mode === 'local') { try { localStorage.setItem(`${DB}:${key}`, JSON.stringify(val)); return; } catch { mode = 'memory'; } }
  mem.set(key, val);
}
async function get(key) {
  const db = await open();
  if (db) return new Promise((res, rej) => { const r = db.transaction(STORE).objectStore(STORE).get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  if (mode === 'local') { try { const v = localStorage.getItem(`${DB}:${key}`); return v ? JSON.parse(v) : undefined; } catch { /* fall through */ } }
  return mem.get(key);
}
async function del(key) {
  const db = await open();
  if (db) return new Promise(res => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete(key); tx.oncomplete = res; });
  if (mode === 'local') try { localStorage.removeItem(`${DB}:${key}`); } catch { /* ignore */ }
  mem.delete(key);
}

/** Upgrade older save structures to the current version. */
export function migrate(data) {
  if (!data || typeof data !== 'object' || !data.world) throw new Error('Not a BG27 Club XI save');
  if (data.version > SAVE_VERSION) throw new Error('Save is from a newer version of the game');
  if (!data.version || data.version < 2) upgradeV2(data); // v1 → v2: negotiations, loans, wage budget
  if (data.version < 3) { if (!data.cup) { setupCup(data); if (data.round > 3) data.cup = null; } data.version = 3; } // v2 → v3: National Cup (mid-season upgrades join it next season)
  if (data.version < 4) { data.ledger ||= {}; data.version = 4; } // v3 → v4: finance ledger and club reports
  if (data.version < 5) { data.reviews ||= []; data.version = 5; } // v4 → v5: season reviews
  if (data.version < 6) { // v5 → v6: manager reputation, job market, board drivers and requests
    const club = data.world.clubs.find(x => x.id === data.userClubId), h = data.history || [];
    const first = h[0]?.div ?? club.division;
    const est = startRep(first) + h.reduce((t, s) => t + (s.met ? 3 : -3) + (s.promoted ? 5 : 0) - (s.relegated ? 7 : 0) + (s.cup === 'Winners' ? 4 : 0) + (s.pos === 1 ? 4 : 0), 0);
    data.rep ??= +clamp(est, 5, 90).toFixed(1);
    data.repLog ||= [];
    data.spells ||= [{ clubId: club.id, name: club.name, season: h[0]?.season ?? data.season, round: 0 }];
    data.board.drivers ||= {};
    data.offers ??= data.sacked ? { season: data.season, round: data.round, sacked: true, list: jobOffers(data, true, stream(data.seed, data.season, data.round, 'jobs')) } : null;
    data.version = 6;
  }
  if (data.version < 7) { // v6 → v7: the finance ledger (ledger.js) replaces the per-season totals in data.ledger
    const W = data.world, me = W.clubs.find(x => x.id === data.userClubId), old = data.ledger || {};
    setClock(W, data.season, data.round);
    for (const cl of W.clubs) { cl.balance = Math.round(cl.balance); finOf(cl, data.season); }
    const cur = old[data.season] || {}, sum = Object.values(cur).reduce((t, v) => t + v, 0);
    Object.assign(me.fin, { cur: { ...cur }, open: me.balance - sum });
    me.fin.hist = Object.keys(old).map(Number).filter(s => s < data.season).sort((a, b) => a - b).map(s => ({ s, open: null, close: null, cur: { ...old[s] }, att: null }));
    itemise(me, true, data.season);
    delete data.ledger;
    data.version = 7;
  }
  if (data.version < 8) { // v7 → v8: supporters, rivals and ticket prices (matchday.js); prices start at each division's normal level
    seasonStart(data, cl => strengthRank(data, cl.id));
    data.version = 8;
  }
  if (data.version < 9) { // v8 → v9: commercial deals, broadcasting and season tickets (commercial.js, matchday.js)
    const W = data.world, me = W.clubs.find(x => x.id === data.userClubId);
    setClock(W, data.season, data.round);
    for (const cl of W.clubs) if (cl.supp) cl.supp.stp ||= stDefault(cl);
    if (data.round === 0) sellSeasonTickets(data, post, 'ai'); // pre-season: sales open as normal
    else for (const cl of W.clubs) if (cl.supp) cl.supp.st = { s: data.season, n: 0, price: cl.supp.stp, prev: 0 }; // first sale next summer
    commercialStart(data);
    if (data.round > 0) autoSign(data, me); // mid-season: the safest offers, so income carries on
    data.version = 9;
  }
  if (data.version < 10) { initFacilities(data.world); data.version = 10; } // v9 → v10: six facilities (infra.js); AI clubs at their division's usual commercial and hospitality level
  if (data.version < 11) { data.fctl = null; data.version = 11; } // v10 → v11: financial control, budget moves and loans (strategy.js) start empty
  if (data.version < 12) { data.events ||= null; data.version = 12; } // v11 → v12: club events (events.js) start empty
  if (data.tactics?.style === 'Counter') data.tactics.style = 'Counter-attacking'; // engine 3.0 named the eight playing styles
  // Engine 6.0: an older save starts its wage index at today's level (no jump); a newer one carries its own.
  if (data.world.rlv0 == null) indexWorld(data.world, true); else setRatingShift(data.world.rshift || 0);
  return data;
}

export const storageMode = () => mode;
export async function saveSlot(slot, career) {
  career.savedAt = Date.now(); career.slot = slot;
  await put(`slot${slot}`, career);
  await put(`meta${slot}`, meta(career));
}
export async function loadSlot(slot) { const d = await get(`slot${slot}`); return d ? migrate(d) : null; }
export async function deleteSlot(slot) { await del(`slot${slot}`); await del(`meta${slot}`); }
export async function listSlots() { return Promise.all(SLOTS.map(async s => ({ slot: s, meta: await get(`meta${s}`) }))); }
export async function getPref(k, d) { try { return (await get(`pref:${k}`)) ?? d; } catch { return d; } }
export async function setPref(k, v) { try { await put(`pref:${k}`, v); } catch { /* ignore */ } }

function meta(c) {
  const club = c.world.clubs.find(x => x.id === c.userClubId);
  return { manager: c.manager, club: club.name, badge: club.badge, division: club.division, season: c.season, round: c.round, savedAt: c.savedAt, sacked: c.sacked };
}
export const exportJSON = c => JSON.stringify(c);
export const importJSON = text => migrate(JSON.parse(text));
