// Save upgrades: real saves written by earlier versions of the game (v1–v4) must load, play on and round-trip.
// Fixtures in test/fixtures were produced by running the game code from the commit that introduced each version.
import { readFileSync, readdirSync } from 'fs';
import { gunzipSync } from 'zlib';
import { migrate, exportJSON, importJSON } from '../src/core/save.js';
import { SAVE_VERSION, quickRound, endSeason, restoreRuntime, SEASON_END, userClub, ensureLineup } from '../src/core/career.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const dir = new URL('./fixtures/', import.meta.url);
const load = f => JSON.parse(gunzipSync(readFileSync(new URL(f, dir))).toString());
const keep = c => { if (c.sacked) { c.sacked = false; c.board.confidence = 50; } };
const play = (c, n) => { for (let i = 0; i < n; i++) { if (c.round >= SEASON_END) endSeason(c); else quickRound(c); keep(c); } };

function invariants(c, label) {
  const bad = [];
  const P = c.world.players;
  for (const cl of c.world.clubs) {
    if (!Number.isFinite(cl.balance)) bad.push(`${cl.name} balance ${cl.balance}`);
    for (const id of cl.squad) { const p = P[id]; if (!p) bad.push(`${cl.name} missing ${id}`); else if (p.clubId !== cl.id) bad.push(`${p.name} clubId ${p.clubId} in ${cl.name}`); }
    if (new Set(cl.squad).size !== cl.squad.length) bad.push(`${cl.name} duplicate squad ids`);
  }
  const user = userClub(c);
  for (const id of [...c.lineup.xi, ...c.lineup.subs]) if (!user.squad.includes(id)) bad.push(`lineup ${id} not in squad`);
  for (const p of Object.values(P)) {
    if (!Number.isFinite(p.ovr) || !Number.isFinite(p.morale) || !Number.isFinite(p.wage)) bad.push(`${p.name} non-finite stats`);
    if (p.loan && !c.world.clubs.some(x => x.id === p.loan.from)) bad.push(`${p.name} loan from unknown club`);
  }
  for (const t of c.talks || []) if (!P[t.pid]) bad.push(`talk ${t.id} for missing player`);
  if (!Array.isArray(c.talks) || !c.world.clubs.every(cl => cl.fin) || !Array.isArray(c.reviews)) bad.push('missing v2+ fields');
  if (typeof user.wageBudget !== 'number') bad.push('no wage budget');
  check(!bad.length, `${label}: world is consistent${bad.length ? ' — ' + bad.slice(0, 4).join('; ') : ''}`);
}

const files = readdirSync(dir).filter(f => f.endsWith('.json.gz')).sort();
check(files.length >= 6, `found ${files.length} fixtures`);
for (const f of files) {
  const raw = load(f), from = raw.version || 1, label = f.replace('.json.gz', '');
  const c = migrate(load(f));
  restoreRuntime(c);
  check(c.version === SAVE_VERSION, `${label}: v${from} → v${c.version}`);
  invariants(c, `${label} after upgrade`);
  // Upgrading twice changes nothing.
  check(JSON.stringify(migrate(JSON.parse(JSON.stringify(c)))) === JSON.stringify(c), `${label}: upgrade is idempotent`);
  if (from < 3) check(raw.round > 3 ? c.cup === null : !!c.cup, `${label}: cup ${raw.round > 3 ? 'joins next season' : 'starts this season'}`);
  // Open talks and loans from a v2 save keep working.
  if (raw.talks?.length) {
    const open = c.talks.filter(t => t.status === 'open');
    check(open.length === raw.talks.filter(t => t.status === 'open').length, `${label}: ${open.length} open talks kept`);
  }
  // Play to the end of the season and into the next.
  ensureLineup(c);
  const s0 = c.season;
  let err = null;
  try { while (c.season === s0) play(c, 1); play(c, 6); } catch (e) { err = e; }
  check(!err, `${label}: plays through season end${err ? ' — ' + err.stack.split('\n').slice(0, 2).join(' ') : ''}`);
  if (err) continue;
  invariants(c, `${label} next season`);
  check(c.reviews.length === 1 && c.reviews[0].season === s0, `${label}: season review stored for S${s0}`);
  check(!!c.cup && c.cup.season === c.season, `${label}: cup set up for S${c.season}`);
  check(Object.values(c.world.players).every(p => !p.loan), `${label}: last season's loans have ended`);
  // Export → import round-trip, then identical play from both copies.
  const copy = importJSON(exportJSON(c));
  check(JSON.stringify(copy) === JSON.stringify(c), `${label}: export/import round-trip`);
  play(c, 4); play(copy, 4);
  check(JSON.stringify(copy) === JSON.stringify(c), `${label}: deterministic after reload`);
}

// The same old save, upgraded twice independently, plays identically.
{
  const a = migrate(load('v1-end.json.gz')), b = migrate(load('v1-end.json.gz'));
  restoreRuntime(a); play(a, 8); restoreRuntime(b); play(b, 8);
  check(JSON.stringify(a) === JSON.stringify(b), 'v1 save: two upgrades play identically');
}
// Bad input is refused with a clear message.
{
  let m1 = '', m2 = '';
  try { migrate({ version: SAVE_VERSION + 1, world: {} }); } catch (e) { m1 = e.message; }
  try { importJSON('{"hello":1}'); } catch (e) { m2 = e.message; }
  check(/newer version/.test(m1), 'newer save refused');
  check(/Not a BG27/.test(m2), 'non-save refused');
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
