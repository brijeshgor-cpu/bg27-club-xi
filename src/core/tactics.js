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
  stay: { label: 'Stay back', desc: 'Holds the defensive line. Safer, but adds little going forward.', shoot: 0.6, assist: 0.7, line: [-0.08, -0.04, 0.12], fat: 0.92, wide: 0.85 },
  beyond: { label: 'Run beyond', desc: 'Breaks between the defenders into the box. Shoots far more, defends less.', shoot: 1.7, assist: 0.9, line: [0.15, -0.05, -0.1], fat: 1.1 },
  hold: { label: 'Hold position', desc: 'Sits in front of the defence. Extra protection, fewer chances.', shoot: 0.6, assist: 0.95, line: [-0.08, 0, 0.08], fat: 0.93 },
  inside: { label: 'Cut inside', desc: 'Comes in off the flank to shoot. More goals from him, less width.', shoot: 1.4, assist: 0.85, line: [0.04, 0.02, -0.06], wide: 0.6 },
  outside: { label: 'Stay wide', desc: 'Hugs the touchline to stretch them and cross. More width and assists.', shoot: 0.75, assist: 1.3, wide: 1.25 },
  behind: { label: 'Run in behind', desc: 'Runs onto balls over the top. His pace counts double against their back line.', shoot: 1.1, pace: 2, fat: 1.08 },
  drop: { label: 'Drop deep', desc: 'Comes short to link play. Fewer shots, more assists and midfield control.', shoot: 0.7, assist: 1.6, line: [-0.25, 0.25, 0] },
};
export const RUN_FOR = { FB: ['overlap', 'stay'], WB: ['overlap', 'stay'], DM: ['hold', 'beyond'], CM: ['beyond', 'hold'], AM: ['beyond', 'drop'], WM: ['inside', 'outside'], WG: ['inside', 'outside', 'behind'], ST: ['behind', 'drop'] };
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
const W = { Narrow: 0, Balanced: 1, Wide: 2 };

/**
 * Per-segment attacking profile for side A against side B (rates are per 5 minutes).
 * Each entry: { lambda, conv, xg } = attack frequency, chance of becoming a shot, mean xG per shot.
 */
export function matchup(A, ta, B, tb) {
  // --- Midfield control / possession ---
  const styleMid = { Possession: 1.08, Direct: 0.95, Counter: 0.93 };
  const widthMid = [1.04, 1, 0.965];
  const mentMid = [0.97, 1, 1.02];
  const pressOn = (_presser, tPress, victim) => { // pressing reduces victim's control unless they pass well
    const shift = [-0.045, 0.035, 0.08][P[tPress.press]];
    const resist = (victim.passing - 62) / 100;
    return 1 - Math.max(-0.02, shift - resist * 0.6);
  };
  const midA = A.mid * styleMid[ta.style] * widthMid[W[ta.width]] * mentMid[M[ta.mentality]] * pressOn(B, tb, A);
  const midB = B.mid * styleMid[tb.style] * widthMid[W[tb.width]] * mentMid[M[tb.mentality]] * pressOn(A, ta, B);
  const k = 3.2;
  const poss = Math.min(0.72, Math.max(0.28, midA ** k / (midA ** k + midB ** k)));

  // --- Defensive solidity of B ---
  const defB = B.def * [1.05, 1, 0.94][M[tb.mentality]] * [1.01, 1, 0.98][P[tb.press]];
  const ratio = A.att / defB;
  const ment = [0.72, 1, 1.16][M[ta.mentality]];
  const bOpen = [0.7, 1, 1.2][M[tb.mentality]] * [0.9, 1, 1.2][P[tb.press]]; // space B leaves behind
  const xgOpp = [0.93, 1, 1.06][M[tb.mentality]];

  // Width interaction: wide stretches narrow; narrow overloads the centre against wide.
  let widthBonus = 1;
  if (ta.width === 'Wide') widthBonus *= (tb.width === 'Narrow' ? 1.09 : 1.02) * (0.9 + 0.2 * Math.min(1, A.wide / 70)) * (A.wideCount >= 3 ? 1 : 0.94);
  if (ta.width === 'Narrow') widthBonus *= tb.width === 'Wide' ? 1.04 : 0.98;

  const styleBuild = { Possession: 1.1, Direct: 0.62, Counter: 0.55 }[ta.style];
  const counterStyle = { Possession: 0.55, Direct: 1.0, Counter: 1.75 }[ta.style];
  const paceEdge = Math.pow(A.atkPace / Math.max(35, B.defPace), 1.3);
  const passAcc = Math.pow(A.passing / 65, 0.6);
  const pressMine = [0.35, 1, 1.75][P[ta.press]];
  const victimStyle = { Possession: 1.45, Direct: 0.55, Counter: 0.85 }[tb.style];
  const victimPass = Math.max(0.4, 1 - (B.passing - 60) / 70);

  const conv = (base, r, pow = 1.6) => Math.min(0.85, base * Math.pow(r, pow));
  return {
    poss,
    buildup: { lambda: 1.45 * poss * ment * styleBuild, conv: conv(0.43, ratio) * widthBonus * passAcc, xg: 0.1 * Math.pow(ratio, 1.1) * xgOpp },
    direct: { lambda: (ta.style === 'Direct' ? 0.48 : 0.1) * ment, conv: conv(0.36, ratio) * Math.pow(paceEdge, 0.5) * (tb.press === 'Low' ? 0.88 : 1), xg: 0.083 * Math.pow(ratio, 0.9) * xgOpp * (tb.press === 'High' ? 1.18 : tb.press === 'Low' ? 0.9 : 1) },
    counter: { lambda: 0.17 * counterStyle * bOpen * (1 - poss) * 2 * paceEdge, conv: conv(0.5, ratio, 1.2), xg: 0.165 * Math.pow(ratio, 0.9) * (tb.press === 'High' ? 1.12 : 1) },
    press: { lambda: 0.11 * pressMine * victimStyle * victimPass, conv: conv(0.48, ratio, 1.2), xg: 0.138 * Math.pow(ratio, 0.9) },
    setpiece: { lambda: 0.13 * (0.55 + poss * 0.9) * ment, conv: 0.42, xg: 0.077 * Math.pow(ratio, 0.6) },
  };
}
export const ATTACK_TYPES = ['buildup', 'direct', 'counter', 'press', 'setpiece'];

/** Expected xG per 90 for A vs B using the same model (used for previews and Manager Review). */
export function projectXg(A, ta, B, tb) {
  const m = matchup(A, ta, B, tb);
  let x = 0;
  for (const t of ATTACK_TYPES) x += m[t].lambda * m[t].conv * Math.min(0.6, m[t].xg);
  return { xg: x * 18, poss: m.poss, byType: Object.fromEntries(ATTACK_TYPES.map(t => [t, m[t].lambda * m[t].conv * Math.min(0.6, m[t].xg) * 18])) };
}

/** Fatigue drained per 5-minute segment for a player. */
export function fatigueDrain(p, role, t) {
  const work = { GK: 0.15, CB: 0.8, FB: 1.12, WB: 1.22, WM: 1.15, DM: 1.05, CM: 1.12, AM: 1.0, WG: 1.1, ST: 0.95 }[role];
  const press = [0.85, 1, 1.32][P[t.press]];
  const ment = [0.95, 1, 1.07][M[t.mentality]];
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
