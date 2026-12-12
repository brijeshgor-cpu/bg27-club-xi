// Tactical engine: team-line ratings from the XI, and the interaction model between two sides.
import { roleRating, familiarity, conditionMult, formIndex, FORMATIONS } from './player.js';

export const DEFAULT_TACTICS = { formation: '4-3-3', mentality: 'Balanced', style: 'Possession', press: 'Medium', width: 'Balanced' };
export const OPTIONS = {
  mentality: ['Defensive', 'Balanced', 'Attacking'],
  style: ['Possession', 'Direct', 'Counter'],
  press: ['Low', 'Medium', 'High'],
  width: ['Narrow', 'Balanced', 'Wide'],
};

/**
 * Player runs: one instruction per position. Each changes, for that player only, how often he shoots
 * and creates, how his work splits between attack, midfield and defence, how much he contributes to
 * width and pace in behind, and how fast he tires. No run = no change.
 */
export const RUNS = {
  overlap: { label: 'Overlap', desc: 'Bombs on down the flank to cross. More width and chances, less cover behind.', shoot: 1.3, assist: 1.45, line: [0.12, 0.05, -0.17], fat: 1.15, wide: 1.15 },
  invert: { label: 'Invert', desc: 'Steps inside into midfield when you have the ball: an extra man to keep possession, but space down his flank when you lose it.', shoot: 0.8, assist: 0.9, line: [-0.05, 0.25, -0.12], fat: 1.03, wide: 0.45 },
  stay: { label: 'Stay back', desc: 'Holds the defensive line. Safer, but adds little going forward.', shoot: 0.6, assist: 0.7, line: [-0.08, -0.04, 0.12], fat: 0.92, wide: 0.85 },
  beyond: { label: 'Run beyond', desc: 'Breaks between the defenders into the box. Shoots far more, defends less.', shoot: 1.7, assist: 0.9, line: [0.15, -0.05, -0.1], fat: 1.1 },
  hold: { label: 'Hold position', desc: 'Sits in front of the defence. Extra protection, fewer chances.', shoot: 0.6, assist: 0.95, line: [-0.08, 0, 0.08], fat: 0.93 },
  inside: { label: 'Cut inside', desc: 'Comes in off the flank to shoot. More goals from him, less width.', shoot: 1.4, assist: 0.85, line: [0.04, 0.02, -0.06], wide: 0.6 },
  outside: { label: 'Stay wide', desc: 'Hugs the touchline to stretch them and cross. More width and assists.', shoot: 0.75, assist: 1.3, wide: 1.25 },
  behind: { label: 'Run in behind', desc: 'Runs onto balls over the top. His pace counts double against their back line.', shoot: 1.1, pace: 2, fat: 1.08 },
  drop: { label: 'Drop deep', desc: 'Comes short to link play. Fewer shots, more assists and midfield control.', shoot: 0.7, assist: 1.6, line: [-0.25, 0.25, 0] },
};
export const RUN_FOR = { FB: ['overlap', 'invert', 'stay'], WB: ['overlap', 'stay'], DM: ['hold', 'beyond'], CM: ['beyond', 'hold'], AM: ['beyond', 'drop'], WM: ['inside', 'outside'], WG: ['inside', 'outside', 'behind'], ST: ['behind', 'drop'] };
/** The run a player in this role actually makes (null if none or not valid for the role). */
export const runOf = (role, run) => (run && RUN_FOR[role]?.includes(run) ? RUNS[run] : null);

// How much each role feeds the attack / midfield / defence lines.
const LINE_W = {
  CB: [0, 0, 1], FB: [.15, .15, .7], WB: [.34, .32, .34], WM: [.56, .38, .06], DM: [0, .55, .45], CM: [.15, .7, .15],
  AM: [.55, .45, 0], WG: [.6, .28, .12], ST: [1, 0, 0],
};
const BASE = (() => { // average line weight over all formations
  const s = [0, 0, 0], n = Object.keys(FORMATIONS).length;
  for (const f of Object.values(FORMATIONS)) for (const [r] of f) if (r !== 'GK') LINE_W[r].forEach((w, i) => (s[i] += w));
  return s.map(v => v / n);
})();

/**
 * Ratings for a side. `onPitch` = [{ p, role, fit }]. Missing players (red cards) simply reduce numbers.
 * Returns att/mid/def/gk plus attribute profiles that tactics depend on.
 */
export function teamRatings(onPitch, home = false) {
  const q = [0, 0, 0], w = [0, 0, 0];
  let gk = 20, pace = 0, pas = 0, sta = 0, n = 0, wide = 0, wn = 0, atkPace = 0, an = 0, defPace = 0, dn = 0;
  for (const s of onPitch) {
    const cond = conditionMult(s.fit, s.p.morale, formIndex(s.p));
    if (s.role === 'GK') { gk = roleRating(s.p, 'GK') * cond * (s.p.pos === 'GK' ? 1 : 0.5); continue; }
    const eff = roleRating(s.p, s.role) * familiarity(s.p.pos, s.role) * cond, rr = runOf(s.role, s.run);
    const lws = rr?.line ? LINE_W[s.role].map((v, i) => Math.max(0, v + rr.line[i])) : LINE_W[s.role];
    lws.forEach((lw, i) => { q[i] += eff * lw; w[i] += lw; });
    const a = s.p.attr; n++;
    pace += a.pac; pas += a.pas; sta += a.sta;
    if (s.role === 'WG' || s.role === 'FB' || s.role === 'WB' || s.role === 'WM') { wide += (eff * 0.6 + a.pac * 0.4) * (rr?.wide ?? 1); wn++; }
    if (s.role === 'ST' || s.role === 'WG' || s.role === 'AM' || s.role === 'WB') { const k = rr?.pace ?? 1; atkPace += a.pac * k; an += k; }
    if (s.role === 'CB' || s.role === 'FB' || s.role === 'WB') { defPace += a.pac; dn++; }
  }
  const line = i => (w[i] ? q[i] / w[i] : 30) * Math.pow(Math.max(w[i], 0.2) / BASE[i], 0.35);
  const h = home ? 1.07 : 1;
  return {
    att: line(0) * h, mid: line(1) * h, def: line(2) * (home ? 1.025 : 1), gk,
    pace: n ? pace / n : 50, passing: n ? pas / n : 50, stamina: n ? sta / n : 50,
    wide: wn ? wide / wn : 40, wideCount: wn, atkPace: an ? atkPace / an : 50, defPace: dn ? defPace / dn : 50, count: n,
  };
}

const M = { Defensive: 0, Balanced: 1, Attacking: 2 };
const P = { Low: 0, Medium: 1, High: 2 };

/*
 * The projection model: what the ball-by-ball engine produces on average, fitted to thousands of simulated
 * matches with every tactical combination (Poisson regression per attack type; possession on the log-odds
 * scale). Inputs are the two sides' line ratings (ratios), pace and passing, both sides' tactics and a few
 * interactions. It predicts averages only; single matches vary a lot. Refit it whenever the engine changes
 * (node tools/fit-projection.mjs).
 * Coefficient order: intercept, ln(att/def), ln(mid/mid), ln(pace/defPace), ln(passing/passing),
 * own tactics (Defensive, Attacking, Direct, Counter, Low press, High press, Narrow, Wide),
 * their tactics (same eight), Counter×their Attacking, Counter×their Defensive, Direct×their High press,
 * Wide×their Narrow, Narrow×their Wide, Possession×their High press, High press×ln(their passing/62).
 */
const PX = {buildup: [-0.650, 1.523, 0.697, 0.242, 0.882, -0.228, 0.070, 0.036, -0.006, -0.031, 0.092, 0.011, -0.003, -0.284, 0.362, 0.071, 0.073, 0.018, 0.098, 0.001, -0.001, -0.006, -0.019, 0.057, -0.008, 0.014, 0.057, 0.227], direct: [-2.000, 1.754, 1.028, 0.179, 1.403, -0.309, 0.414, 0.407, 0.175, -0.010, 0.274, 0.006, -0.028, 0.142, -0.334, 0.088, 0.022, 0.108, -0.146, -0.044, 0.002, 0.037, -0.030, -0.046, 0.069, -0.018, 0.023, 0.337], counter: [-3.637, 0.987, 0.738, -0.228, 1.131, -0.042, 0.421, 0.419, 0.229, -0.036, -0.284, 0.005, -0.057, -0.217, 0.204, 0.232, 0.232, -0.167, 0.672, 0.040, -0.001, -0.031, -0.061, -0.152, -0.017, -0.048, 0.024, 0.451], press: [-2.695, 1.376, 0.809, 0.539, 0.851, -0.165, 0.332, 0.188, 0.120, -0.215, 0.555, -0.029, 0.009, -0.042, 0.302, 0.529, 0.520, 0.066, 0.098, -0.009, 0.072, -0.011, -0.028, -0.058, -0.058, 0.065, 0.041, -0.583], setpiece: [-1.563, 0.944, 0.408, 0.146, 0.322, -0.135, 0.089, 0.179, 0.240, -0.028, 0.098, -0.038, -0.062, -0.111, 0.132, 0.088, 0.060, -0.140, 0.231, -0.006, 0.015, -0.073, -0.100, 0.016, 0.064, 0.004, 0.045, -0.328]};
const PP = [0.000, -0.024, 0.336, 0.029, -0.082, -0.087, -0.036, -0.035, 0.024, 0.023, -0.024, 0.123];

const dummies = t => [t.mentality === 'Defensive', t.mentality === 'Attacking', t.style === 'Direct', t.style === 'Counter', t.press === 'Low', t.press === 'High', t.width === 'Narrow', t.width === 'Wide'].map(Number);
export function features(A, ta, B, tb) {
  const o = dummies(ta), q = dummies(tb);
  return [1, Math.log(A.att / Math.max(1, B.def)), Math.log(A.mid / Math.max(1, B.mid)), Math.log(A.atkPace / Math.max(35, B.defPace)), Math.log(A.passing / Math.max(1, B.passing)),
    ...o, ...q, o[3] * q[1], o[3] * q[0], o[2] * q[5], o[7] * q[6], o[6] * q[7], (ta.style === 'Possession' ? 1 : 0) * q[5], o[5] * Math.log(Math.max(1, B.passing) / 62)];
}
const dot = (w, x) => { let v = 0; for (let i = 0; i < w.length; i++) v += w[i] * x[i]; return v; };
/** Share of possession side A can expect against B. */
export function possFeatures(A, ta, B, tb) {
  const o = dummies(ta), q = dummies(tb);
  return [1, Math.log(A.mid / Math.max(1, B.mid)), Math.log(A.passing / Math.max(1, B.passing)), ...o.map((v, i) => v - q[i]), (ta.style === 'Possession' ? 1 : 0) - (tb.style === 'Possession' ? 1 : 0)];
}
function possShare(A, ta, B, tb) {
  const x = possFeatures(A, ta, B, tb);
  return Math.min(0.72, Math.max(0.28, 1 / (1 + Math.exp(-dot(PP, x)))));
}

/**
 * Per-segment attacking profile for side A against side B (rates are per 5 minutes), kept in the
 * { lambda, conv, xg } shape the rest of the game reads: lambda × conv × xg is the expected xG per segment.
 */
export function matchup(A, ta, B, tb) {
  const f = features(A, ta, B, tb), out = { poss: possShare(A, ta, B, tb) };
  for (const t of ATTACK_TYPES) out[t] = { lambda: Math.exp(dot(PX[t], f)) / 18 / 0.1, conv: 1, xg: 0.1 };
  return out;
}
export const ATTACK_TYPES = ['buildup', 'direct', 'counter', 'press', 'setpiece'];

/** Expected xG per 90 for A vs B (previews, the assistant, AI managers and Manager Review). */
export function projectXg(A, ta, B, tb) {
  const f = features(A, ta, B, tb), byType = {};
  let x = 0; for (const t of ATTACK_TYPES) { byType[t] = Math.exp(dot(PX[t], f)); x += byType[t]; }
  return { xg: x, poss: possShare(A, ta, B, tb), byType };
}

/** Fatigue drained per 5-minute segment for a player. */
export function fatigueDrain(p, role, t) {
  const work = { GK: 0.15, CB: 0.8, FB: 1.12, WB: 1.22, WM: 1.15, DM: 1.05, CM: 1.12, AM: 1.0, WG: 1.1, ST: 0.95 }[role];
  const press = [0.85, 1, 2.1][P[t.press]]; // a high press runs players into the ground
  const ment = [0.95, 1, 1.18][M[t.mentality]];
  const sta = p.pos === 'GK' ? 70 : p.attr.sta;
  return 0.92 * work * press * ment * (1.45 - sta / 100);
}

/** Short tactical assessment for the Tactics screen, grounded in squad attributes. */
export function assess(R, t, opp, to) {
  const pros = [], cons = [];
  if (t.mentality === 'Attacking') { pros.push('More players join attacks, raising chance volume.'); cons.push('Leaves space behind for counter-attacks.'); }
  if (t.mentality === 'Defensive') { pros.push('Compact shape limits the chances you concede.'); cons.push('Fewer bodies forward, so fewer chances created.'); }
  if (t.style === 'Possession') {
    (R.passing >= 63 ? pros : cons).push(R.passing >= 63 ? `Good passing (${R.passing.toFixed(0)}) suits keeping the ball.` : `Passing (${R.passing.toFixed(0)}) is weak for possession play; turnovers likely.`);
    if (to?.press === 'High') cons.push('Opponent presses high, which disrupts patient build-up.');
  }
  if (t.style === 'Direct') { pros.push('Bypasses midfield pressure.'); cons.push('Lower passing accuracy and less control.'); if (to?.press === 'High') pros.push('Long balls exploit the space behind their high press.'); }
  if (t.style === 'Counter') {
    (R.atkPace >= 66 ? pros : cons).push(R.atkPace >= 66 ? `Quick forwards (pace ${R.atkPace.toFixed(0)}) make counters dangerous.` : `Forwards lack pace (${R.atkPace.toFixed(0)}) for counter-attacking.`);
    if (to?.mentality === 'Attacking') pros.push('Opponent attacks in numbers, leaving space to break into.');
    if (to?.mentality === 'Defensive') cons.push('Opponent sits deep, so there is little space to counter into.');
  }
  if (t.press === 'High') { pros.push('Forces turnovers high up the pitch.'); cons.push(R.stamina < 64 ? `Squad stamina (${R.stamina.toFixed(0)}) is low; expect heavy late fatigue.` : 'Drains fitness faster; rotation will matter.'); }
  if (t.press === 'Low') { pros.push('Saves energy and protects the space behind.'); cons.push('Concedes territory and possession.'); }
  if (t.width === 'Wide') (R.wideCount >= 3 && R.wide >= 62 ? pros : cons).push(R.wideCount >= 3 && R.wide >= 62 ? 'Strong wide players stretch the defence.' : 'Formation or wide players are not suited to playing wide.');
  if (t.width === 'Narrow') { pros.push('Crowds the centre for midfield control.'); cons.push('Easier to defend against if the opponent stays compact.'); }
  return { pros: pros.slice(0, 3), cons: cons.slice(0, 3) };
}
