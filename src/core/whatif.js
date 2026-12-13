// What if: the rest of a match replayed with and without each of the manager's own decisions.
// A single match is mostly chance, so instead of reading the scoreline we replay what was left of it many times from
// the moment of the decision, once with it and once without, with the same random numbers in both, and compare.
// Pure logic, no DOM. Needs the match config exactly as it was at kick-off (players' fitness etc. before the match).
import { createMatch, step, finish, userTactics, userSub, userShape, userFill } from './engine.js';
import { RNG } from './rng.js';

const SHOT = new Set(['goal', 'save', 'miss', 'block']);

/** The manager's decisions, grouped by the five-minute phase they were made in (several changes at once are one decision). */
export function decisions(userActions, minLeft = 10) {
  const by = new Map();
  for (const a of userActions) { if (90 - a.min < minLeft) continue; if (!by.has(a.seg)) by.set(a.seg, []); by.get(a.seg).push(a); }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([seg, acts]) => ({ seg, min: acts[0].min, acts }));
}

function apply(st, u, a) {
  if (a.type === 'sub') return a.reason === 'injury' ? userFill(st, u, a.pid2, a.pid) : userSub(st, u, a.pid2, a.pid);
  if (a.plan) return userShape(st, u, a.plan, a.shape);
  return userTactics(st, u, a.to);
}

/**
 * Play the match from kick-off, repeating the manager's decisions before `seg`, then at `seg` switch to fresh random
 * numbers (`r`) and either make that phase's decisions (`withIt`) or not. Later decisions are left out of both arms,
 * since they depended on what happened next. Returns points and xG after the decision for side `u`.
 */
function replay(cfg, u, userActions, seg, r, withIt) {
  const c = JSON.parse(cfg), st = createMatch(c);
  const before = userActions.filter(a => a.seg < seg), now = userActions.filter(a => a.seg === seg);
  let i = 0;
  while (!st.done) {
    while (i < before.length && before[i].seg === st.seg) apply(st, u, before[i++]);
    if (st.seg === seg && r >= 0) { st.rng = new RNG(`${c.seed}|whatif|${seg}|${r}`); if (withIt) for (const a of now) apply(st, u, a); }
    step(st);
  }
  const res = finish(st), [a, b] = [res.score[u], res.score[1 - u]], from = seg * 5;
  const xg = side => res.events.filter(e => SHOT.has(e.type) && e.min > from && e.side === side).reduce((t, e) => t + e.xg, 0);
  return { pts: a > b ? 3 : a === b ? 1 : 0, res: a > b ? 'W' : a === b ? 'D' : 'L', xf: xg(u), xa: xg(1 - u) };
}

/**
 * The effect of one decision: `n` paired replays of the rest of the match. cfgJson: JSON of the kick-off config.
 * Returns mean points and xG with and without, the paired difference and its standard error.
 */
export function whatIf(cfgJson, u, userActions, dec, n = 12) {
  const A = [], B = [];
  for (let r = 0; r < n; r++) { A.push(replay(cfgJson, u, userActions, dec.seg, r, true)); B.push(replay(cfgJson, u, userActions, dec.seg, r, false)); }
  const mean = (X, k) => X.reduce((t, x) => t + x[k], 0) / X.length;
  const d = A.map((x, i) => x.pts - B[i].pts), md = mean(d.map(v => ({ v })), 'v');
  const se = Math.sqrt(d.reduce((t, v) => t + (v - md) ** 2, 0) / Math.max(1, n - 1) / n);
  const tally = X => ['W', 'D', 'L'].map(k => X.filter(x => x.res === k).length);
  return {
    n, min: dec.min, seg: dec.seg, acts: dec.acts,
    with: { pts: mean(A, 'pts'), xf: mean(A, 'xf'), xa: mean(A, 'xa'), wdl: tally(A) },
    without: { pts: mean(B, 'pts'), xf: mean(B, 'xf'), xa: mean(B, 'xa'), wdl: tally(B) },
    dPts: md, se, dXf: mean(A, 'xf') - mean(B, 'xf'), dXa: mean(A, 'xa') - mean(B, 'xa'),
    seNet: (() => { const dn = A.map((x, i) => (x.xf - x.xa) - (B[i].xf - B[i].xa)), m = dn.reduce((t, v) => t + v, 0) / n; return Math.sqrt(dn.reduce((t, v) => t + (v - m) ** 2, 0) / Math.max(1, n - 1) / n); })(),
  };
}

/** A plain-English verdict on a what-if result. */
export function whatIfText(w, label) {
  const f = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2), net = w.dXf - w.dXa;
  const sigP = Math.abs(w.dPts) > 2 * w.se && Math.abs(w.dPts) >= 0.1, sigX = Math.abs(net) > 2 * w.seNet && Math.abs(net) >= 0.1;
  const head = sigP ? (w.dPts > 0 ? `helped: about ${f(w.dPts)} points on average` : `cost you: about ${f(w.dPts)} points on average`)
    : sigX ? (net > 0 ? `tilted the chances your way, though not enough to change the result often` : `tilted the chances against you, though not enough to change the result often`)
    : `made little difference either way`;
  return `${label} ${head}. Replaying the last ${90 - w.min} minutes ${w.n} times: with it ${w.with.wdl.join('-')} (W-D-L), without it ${w.without.wdl.join('-')}. `
    + `xG for ${f(w.dXf)}, against ${f(w.dXa)}.`;
}

/** Replay the whole match with every decision as made (r = -1: no fresh random numbers). It should match the original. */
export function replayAll(cfgJson, u, userActions) {
  const c = JSON.parse(cfgJson), st = createMatch(c);
  let i = 0;
  while (!st.done) { while (i < userActions.length && userActions[i].seg === st.seg) apply(st, u, userActions[i++]); step(st); }
  return finish(st);
}
