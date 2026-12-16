// Developer-only: does the projection get the size of a tactical change right?
//
//   node tools/projcheck.mjs [pairs=1500]      ONLY=Attacking,Low block runs some changes; SPLIT=1 adds underdog/favourite thirds; TAG=x draws a fresh set of matches
//
// For each tactical option, plays the same matches twice from kick-off (same seed, so the same luck): once with the
// side's AI-chosen tactics and once with one option changed. Compares the actual change in xG for and against with
// the change projectXg predicts. Ratio = actual / projected; 1 means the projection sizes the change right.
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { cpus } from 'os';
import { fileURLToPath } from 'url';
import { generateWorld } from '../src/core/gen.js';
import { simulate } from '../src/core/engine.js';
import { setupPair } from '../src/core/ai.js';
import { stream } from '../src/core/rng.js';
import { projectXg } from '../src/core/tactics.js';

export const CHANGES = {
  'Attacking': { mentality: 'Attacking' }, 'Defensive': { mentality: 'Defensive' },
  'High press': { press: 'High' }, 'Low press': { press: 'Low' },
  'Wide': { width: 'Wide' }, 'Narrow': { width: 'Narrow' },
  'Possession': { style: 'Possession' }, 'Counter-attacking': { style: 'Counter-attacking' }, 'Direct': { style: 'Direct' },
  'Gegenpressing': { style: 'Gegenpressing' }, 'Low block': { style: 'Low block' }, 'Wing play': { style: 'Wing play' }, 'Tiki-taka': { style: 'Tiki-taka' },
};
let W = null; const world = () => (W ||= generateWorld('projcheck-world'));
const squadOf = c => c.squad.map(id => ({ ...world().players[id] }));

export function pair(i, name) {
  const rng = stream('projcheck' + (process.env.TAG || ''), name, i), d = i % 4, pool = world().clubs.filter(c => c.division === d);
  const h = rng.pick(pool); let a = rng.pick(pool); while (a === h) a = rng.pick(pool);
  const hp = squadOf(h), ap = squadOf(a);
  for (const p of [...hp, ...ap]) p.fitness = 85 + rng.int(0, 15);
  const [hs, as] = setupPair(h, hp, a, ap, rng);
  const base = { ...hs.tactics, mentality: 'Balanced', press: 'Medium', width: 'Balanced', style: 'Balanced' };
  const alt = { ...base, ...CHANGES[name] };
  const run = th => simulate({ seed: `projcheck${process.env.TAG || ''}|${name}|${i}`, home: { club: h, players: hp.map(p => ({ ...p })), xi: hs.xi, subs: hs.subs, tactics: th, auto: { subs: true, tactics: false } }, away: { club: a, players: ap.map(p => ({ ...p })), xi: as.xi, subs: as.subs, tactics: as.tactics, auto: { subs: true, tactics: false } } });
  const A = run(base), B = run(alt), pre = A.pre;
  const proj = t => [projectXg(pre[0], t, pre[1], as.tactics).xg, projectXg(pre[1], as.tactics, pre[0], t).xg];
  const pa = proj(base), pb = proj(alt);
  return { edge: pa[0] - pa[1], dxf: B.stats[0].xg - A.stats[0].xg, dxa: B.stats[1].xg - A.stats[1].xg, pxf: pb[0] - pa[0], pxa: pb[1] - pa[1] };
}

if (!isMainThread) {
  const out = []; for (const [i, name] of workerData.jobs) out.push({ name, ...pair(i, name) });
  parentPort.postMessage(out);
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const N = +(process.argv[2] || 1500), K = cpus().length, jobs = Array.from({ length: K }, () => []);
  const names = Object.keys(CHANGES).filter(k => !process.env.ONLY || process.env.ONLY.split(',').includes(k));
  let n = 0; for (const name of names) for (let i = 0; i < N; i++) jobs[n++ % K].push([i, name]);
  const t0 = Date.now();
  const rows = (await Promise.all(jobs.map(j => new Promise((ok, bad) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { jobs: j } }); w.on('message', ok); w.on('error', bad); })))).flat();
  const mean = a => a.reduce((t, v) => t + v, 0) / a.length, se = a => { const m = mean(a); return Math.sqrt(a.reduce((t, v) => t + (v - m) ** 2, 0) / (a.length - 1) / a.length); };
  const f = v => (v >= 0 ? '+' : '') + v.toFixed(3);
  console.log(`${N} pairs per change, ${((Date.now() - t0) / 1000).toFixed(0)} s. Change from Balanced/Medium/Balanced; xG per match for the side changing.\n`);
  console.log('change              actual dxG for (±se)   projected   actual dxG against (±se)   projected');
  for (let name of names) {
    const all = rows.filter(x => x.name === name).sort((a, b) => a.edge - b.edge);
    // Each change overall, then by strength: the third of matches where the side was the clearest underdog / favourite.
    const k = Math.floor(all.length / 3);
    for (const [lab, r] of [['', all], [' (underdog)', all.slice(0, k)], [' (favourite)', all.slice(-k)]]) {
    if (lab && !process.env.SPLIT) continue;
    name = name + lab;
    const af = r.map(x => x.dxf), aa = r.map(x => x.dxa);
    console.log(`${name.padEnd(19)} ${f(mean(af))} (±${se(af).toFixed(3)})      ${f(mean(r.map(x => x.pxf)))}      ${f(mean(aa))} (±${se(aa).toFixed(3)})         ${f(mean(r.map(x => x.pxa)))}`);
    name = name.replace(lab, '');
    }
  }
}
