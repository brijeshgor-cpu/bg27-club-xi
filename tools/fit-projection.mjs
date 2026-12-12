// Developer-only: refit the projection model in src/core/tactics.js (PX and PP) to the current match engine.
//
//   node tools/fit-projection.mjs [matches=12000]
//
// Plays AI-picked line-ups from every division with random, fixed tactics (no in-match tactical changes;
// substitutions as normal), then fits, per attack type, a Poisson regression of the xG a side produced on
// the projection features, and a linear model of possession on the log-odds scale. Prints the two constants
// to paste over PX and PP, plus how well the refit model predicts a held-out fifth of the matches.
// Refit whenever the engine changes: previews, the assistant, AI managers and Manager Review all read it.
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { cpus } from 'os';
import { fileURLToPath } from 'url';
import { generateWorld } from '../src/core/gen.js';
import { simulate } from '../src/core/engine.js';
import { setupPair } from '../src/core/ai.js';
import { stream } from '../src/core/rng.js';
import { OPTIONS, ATTACK_TYPES, features, possFeatures, projectXg } from '../src/core/tactics.js';

let W = null; const world = () => (W ||= generateWorld('fit-world'));
const squadOf = c => c.squad.map(id => ({ ...world().players[id] }));
const randT = (rng, f) => ({ formation: f, mentality: rng.pick(OPTIONS.mentality), style: rng.pick(OPTIONS.style), press: rng.pick(OPTIONS.press), width: rng.pick(OPTIONS.width) });

function playOne(i) {
  const rng = stream('fit', i), d = i % 4, pool = world().clubs.filter(c => c.division === d);
  const h = rng.pick(pool); let a = rng.pick(pool); while (a === h) a = rng.pick(pool);
  const hp = squadOf(h), ap = squadOf(a);
  for (const p of [...hp, ...ap]) p.fitness = 85 + rng.int(0, 15);
  const [hs, as] = setupPair(h, hp, a, ap, rng);
  const th = randT(rng, hs.tactics.formation), ta = randT(rng, as.tactics.formation);
  const res = simulate({ seed: `fit|${i}`, home: { club: h, players: hp, xi: hs.xi, subs: hs.subs, tactics: th, auto: { subs: true, tactics: false } }, away: { club: a, players: ap, xi: as.xi, subs: as.subs, tactics: ta, auto: { subs: true, tactics: false } } });
  const T = [th, ta];
  return [0, 1].map(s => ({ x: features(res.pre[s], T[s], res.pre[1 - s], T[1 - s]), px: possFeatures(res.pre[s], T[s], res.pre[1 - s], T[1 - s]), y: Object.fromEntries(ATTACK_TYPES.map(t => [t, res.stats[s].byType[t].xg])), poss: res.stats[s].poss / 100, old: projectXg(res.pre[s], T[s], res.pre[1 - s], T[1 - s]) }));
}

if (!isMainThread) {
  const out = []; for (const i of workerData.ids) out.push(...playOne(i));
  parentPort.postMessage(out);
} else {
  const N = +(process.argv[2] || 12000), K = cpus().length, ids = Array.from({ length: K }, () => []);
  for (let i = 0; i < N; i++) ids[i % K].push(i);
  const t0 = Date.now();
  const rows = (await Promise.all(ids.map(chunk => new Promise((ok, bad) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { ids: chunk } }); w.on('message', ok); w.on('error', bad); })))).flat();
  console.error(`${N} matches in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  const test = rows.filter((_, i) => i % 10 >= 8), train = rows.filter((_, i) => i % 10 < 8);

  // Solve A b = c by Gaussian elimination with partial pivoting (with a small ridge for empty dummies).
  const solve = (A, c) => {
    const n = c.length, M = A.map((r, i) => [...r, c[i]]);
    for (let i = 0; i < n; i++) M[i][i] += 1e-6;
    for (let k = 0; k < n; k++) {
      let p = k; for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[p][k])) p = i;
      [M[k], M[p]] = [M[p], M[k]];
      for (let i = k + 1; i < n; i++) { const f = M[i][k] / M[k][k]; for (let j = k; j <= n; j++) M[i][j] -= f * M[k][j]; }
    }
    const b = Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) { let v = M[i][n]; for (let j = i + 1; j < n; j++) v -= M[i][j] * b[j]; b[i] = v / M[i][i]; }
    return b;
  };
  const dot = (w, x) => w.reduce((t, v, i) => t + v * x[i], 0);
  // Poisson regression (quasi-likelihood, so a continuous xG response is fine), by iteratively reweighted least squares.
  const poisson = (X, y) => {
    const p = X[0].length; let b = Array(p).fill(0); b[0] = Math.log(y.reduce((t, v) => t + v, 0) / y.length);
    for (let it = 0; it < 30; it++) {
      const A = Array.from({ length: p }, () => Array(p).fill(0)), c = Array(p).fill(0);
      X.forEach((x, r) => { const eta = dot(b, x), mu = Math.exp(eta), z = eta + (y[r] - mu) / mu; for (let i = 0; i < p; i++) { c[i] += mu * x[i] * z; for (let j = 0; j < p; j++) A[i][j] += mu * x[i] * x[j]; } });
      const nb = solve(A, c), diff = Math.max(...nb.map((v, i) => Math.abs(v - b[i]))); b = nb; if (diff < 1e-7) break;
    }
    return b;
  };
  const ols = (X, y) => {
    const p = X[0].length, A = Array.from({ length: p }, () => Array(p).fill(0)), c = Array(p).fill(0);
    X.forEach((x, r) => { for (let i = 0; i < p; i++) { c[i] += x[i] * y[r]; for (let j = 0; j < p; j++) A[i][j] += x[i] * x[j]; } });
    return solve(A, c);
  };
  const PX = {}; for (const t of ATTACK_TYPES) PX[t] = poisson(train.map(r => r.x), train.map(r => r.y[t]));
  const logit = v => { const q = Math.min(0.95, Math.max(0.05, v)); return Math.log(q / (1 - q)); };
  const PP = ols(train.map(r => r.px), train.map(r => logit(r.poss)));

  // Held-out check: correlation of projected with actual total xG, for the refit and the current model.
  const corr = (a, b) => { const ma = a.reduce((t, v) => t + v, 0) / a.length, mb = b.reduce((t, v) => t + v, 0) / b.length; let sab = 0, sa = 0, sb = 0; a.forEach((v, i) => { sab += (v - ma) * (b[i] - mb); sa += (v - ma) ** 2; sb += (b[i] - mb) ** 2; }); return sab / Math.sqrt(sa * sb); };
  const act = test.map(r => ATTACK_TYPES.reduce((t, k) => t + r.y[k], 0));
  const fresh = test.map(r => ATTACK_TYPES.reduce((t, k) => t + Math.exp(dot(PX[k], r.x)), 0)), cur = test.map(r => r.old.xg);
  const m = a => (a.reduce((t, v) => t + v, 0) / a.length).toFixed(3);
  console.error(`held-out xG per side: actual ${m(act)} · refit ${m(fresh)} (r ${corr(fresh, act).toFixed(3)}) · current ${m(cur)} (r ${corr(cur, act).toFixed(3)})`);
  console.error(`held-out possession r: refit ${corr(test.map(r => 1 / (1 + Math.exp(-dot(PP, r.px)))), test.map(r => r.poss)).toFixed(3)} · current ${corr(test.map(r => r.old.poss), test.map(r => r.poss)).toFixed(3)}`);
  const f3 = a => `[${a.map(v => v.toFixed(3)).join(', ')}]`;
  console.log(`const PX = {${ATTACK_TYPES.map(t => `${t}: ${f3(PX[t])}`).join(', ')}};`);
  console.log(`const PP = ${f3(PP)};`);
}
