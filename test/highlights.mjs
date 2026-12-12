// Key highlights: built only from recorded engine frames, never change the result, and stay sparse and well formed.
import { previewWorld, newCareer, matchConfig, quickRound, SEASON_END } from '../src/core/career.js';
import { createMatch, step, finish } from '../src/core/engine.js';
import { candidates, shows, totalMs } from '../src/core/highlights.js';

let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const w = previewWorld('hl-test'), c = newCareer(w, w.clubs.find(x => x.division === 1).id, 'H');
const N = 80, cfgs = [];
while (cfgs.length < N) { const cfg = matchConfig(c, 'interactive'); if (cfg) cfgs.push(cfg); quickRound(c); if (c.round >= SEASON_END || c.sacked) { c.round = 0; c.sacked = false; } }

const WORDS = { goal: ['GOAL'], save: ['SAVED'], block: ['BLOCKED'], miss: ['OFF THE POST', 'OFF THE CROSSBAR', 'OVER', 'WIDE'] };
const cnt = { extended: 0, key: 0, goals: 0 };
let goals = 0, goalHl = 0, keyGoals = 0, bad = { players: 0, pos: 0, overlap: 0, word: 0, ms: 0, ids: 0, same: 0 };
for (const cfg of cfgs) {
  const plain = finish(createMatch(JSON.parse(JSON.stringify(cfg))));
  const st = createMatch({ ...JSON.parse(JSON.stringify(cfg)), record: true });
  const ps = [...cfg.home.players, ...cfg.away.players], nm = new Map(ps.map(p => [p.id, p.name])), gks = new Set(ps.filter(p => p.pos === 'GK').map(p => p.id));
  let prev = [], minT = -1, lastT1 = -1;
  while (!st.done) {
    const ev = step(st), fr = st.rec.splice(0), cs = candidates(ev, prev.concat(fr), { names: ['Home', 'Away'], nameOf: id => nm.get(id), gks, minT });
    if (cs.length) minT = cs[cs.length - 1].t1;
    const gl = ev.filter(e => e.type === 'goal'); goals += gl.length;
    goalHl += gl.filter(g => cs.some(h => h.ev.id === g.id)).length;
    for (const h of cs) {
      for (const m of Object.keys(cnt)) if (shows(h.tier, m)) cnt[m]++;
      if (shows(h.tier, 'key') && h.ev.type === 'goal') keyGoals++;
      if (h.players.length < 2 || h.players.length > 6) bad.players++;
      if (new Set(h.players.map(p => p.id)).size !== h.players.length) bad.ids++;
      if (h.steps.some(s => Object.values(s.pos || {}).some(p => !Number.isFinite(p[0]) || !Number.isFinite(p[1])))) bad.pos++;
      if (h.t0 <= lastT1 || h.t1 < h.t0) bad.overlap++;
      lastT1 = h.t1;
      if (WORDS[h.ev.type] && !WORDS[h.ev.type].includes(h.lines.word)) bad.word++;
      const ms = totalMs(h); if (ms < 2500 || ms > 7000) bad.ms++;
    }
    prev = fr;
  }
  const r = finish(st);
  if (r.score.join() !== plain.score.join() || r.stats[0].xg !== plain.stats[0].xg) bad.same++;
}
check(goalHl === goals, `every goal gets a highlight (${goalHl}/${goals})`);
const per = m => cnt[m] / N;
check(per('key') >= 4 && per('key') <= 10, `Key mode: ${per('key').toFixed(1)} highlights a match (4-10)`);
check(per('extended') > per('key') && per('extended') <= 24, `Extended mode: ${per('extended').toFixed(1)} a match`);
check(cnt.goals === goals, `Goals-only mode shows exactly the goals`);
check(keyGoals / cnt.key < 0.5, `goals are ${(keyGoals / cnt.key * 100).toFixed(0)}% of Key highlights, so a highlight does not give the result away`);
for (const [k, v] of Object.entries(bad)) check(v === 0, `${N} matches: ${k} ok${v ? ` (${v} bad)` : ''}`);
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
