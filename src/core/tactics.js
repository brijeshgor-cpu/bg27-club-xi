// Tactical engine: team-line ratings from the XI, and the interaction model between two sides.
import { roleRating, familiarity, conditionMult, formIndex, FORMATIONS } from './player.js';

export const DEFAULT_TACTICS = { formation: '4-3-3', mentality: 'Balanced', style: 'Balanced', press: 'Medium', width: 'Balanced' };
export const OPTIONS = {
  mentality: ['Defensive', 'Balanced', 'Attacking'],
  style: ['Balanced', 'Possession', 'Tiki-taka', 'Gegenpressing', 'Counter-attacking', 'Direct', 'Wing play', 'Low block'],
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

/*
 * Style match-ups (engine 6.1). Every style is a bet on one contest between your players and these opponents; its
 * benefit (movement, the counter-press, compactness, the break...) grows with your edge in that contest and fades when
 * you are on the wrong side of it, while its costs stay the same. -1..1, 0 = an even contest.
 *   Possession, Tiki-taka   your passing against theirs: can you keep it from them?
 *   Gegenpressing           your stamina against theirs and against their passing (6.3): out-run them, and press sides
 *                           whose first touch lets them down
 *   Counter-attacking       your forwards' pace against their defenders' (forwards are usually about 4 quicker)
 *   Direct                  your attack against their defence: do your forwards win the long ball?
 *   Wing play               your wide players against theirs
 *   Low block               their midfield against yours: sitting deep is cheap when you would not have had the ball
 */
export const STYLE_EDGE = {
  Possession: (R, O) => R.passing - O.passing, 'Tiki-taka': (R, O) => R.passing - O.passing,
  Gegenpressing: (R, O) => (R.stamina - O.stamina) * 0.5 + (R.stamina - O.passing) * 0.5, 'Counter-attacking': (R, O) => R.atkPace - O.defPace - 4,
  Direct: (R, O) => R.att - O.def, 'Wing play': (R, O) => R.wide - O.wide, 'Low block': (R, O) => O.mid - R.mid,
};
export const styleEdge = (R, O, style) => (R && O && STYLE_EDGE[style] ? Math.max(-1, Math.min(1, STYLE_EDGE[style](R, O) / 4)) : 0);

const M = { Defensive: 0, Balanced: 1, Attacking: 2 };
const P = { Low: 0, Medium: 1, High: 2 };

/*
 * The projection model: what the ball-by-ball engine produces on average, fitted to thousands of simulated
 * matches with every tactical combination (Poisson regression per attack type; possession on the log-odds
 * scale). Inputs are the two sides' line ratings (ratios), pace and passing, both sides' tactics and a few
 * interactions. It predicts averages only; single matches vary a lot. Refit it whenever the engine changes
 * (node tools/fit-projection.mjs).
 * Coefficient order: intercept, ln(att/def), ln(mid/mid), ln(pace/defPace), ln(passing/passing),
 * own tactics (Defensive, Attacking; the seven styles other than Balanced in OPTIONS order; Low press, High press;
 * Narrow, Wide), their tactics (same thirteen), then interactions: Counter-attacking × their Attacking, × their
 * Defensive, × their Low block; Direct × their High press; Wide × their Narrow; Narrow × their Wide; Possession and
 * Tiki-taka × their High press; Tiki-taka and Possession × ln(own passing/62); High press and Gegenpressing ×
 * ln(their passing/62); Wing play × wide quality; Counter-attacking × ln(atkPace/66).
 */
const PX = {buildup: [-0.705, 1.381, 0.647, 0.310, 0.670, -0.206, 0.083, 0.074, 0.036, -0.010, -0.091, 0.006, 0.046, -0.077, -0.017, 0.051, 0.020, -0.035, -0.220, 0.349, -0.085, -0.034, 0.068, -0.031, 0.023, -0.008, -0.030, 0.020, 0.163, -0.021, 0.015, 0.079, -0.066, 0.023, 0.023, 0.007, -0.016, -0.059, -0.066, 0.229, 0.001, 0.100, 0.222, 0.007, 0.001, 0.033, -0.029], direct: [-1.871, 1.720, 0.801, 0.084, 1.360, -0.351, 0.455, -0.196, -0.134, 0.286, -0.002, 0.217, -0.101, -0.113, -0.026, 0.243, 0.043, -0.062, 0.037, -0.195, -0.038, 0.052, 0.030, 0.136, -0.005, -0.001, 0.052, 0.043, -0.048, -0.027, -0.009, 0.194, 0.030, -0.092, -0.041, 0.063, -0.064, -0.110, -0.176, 0.463, 0.275, 0.313, 0.441, 0.503, 0.486, 0.068, -0.043], counter: [-3.063, 0.584, 0.956, 0.280, 0.285, -0.354, 0.501, -0.746, -0.108, 0.028, 0.228, 0.171, -0.065, 0.034, -0.041, -0.162, 0.068, -0.037, -0.289, 0.190, -0.231, -0.172, 0.104, -0.204, 0.008, -0.220, -0.266, -0.014, 0.449, -0.010, 0.003, -0.102, -0.038, 0.009, -0.013, 0.090, -0.025, 0.287, -0.128, 0.297, 0.481, 0.038, 0.465, -0.100, 0.517, 0.080, -0.007], press: [-2.229, 1.420, 0.641, 0.310, 0.747, -0.163, 0.347, -0.093, -0.004, 0.259, 0.043, 0.120, -0.010, -0.302, -0.243, 0.330, -0.000, -0.043, -0.119, 0.371, -0.342, -0.259, 0.215, 0.182, 0.188, 0.054, 0.009, 0.063, 0.177, -0.053, 0.041, 0.089, -0.099, 0.036, -0.058, -0.031, 0.041, -0.045, 0.000, -0.366, -0.302, -0.316, -0.774, -0.322, -0.359, 0.077, 0.041], setpiece: [-1.079, 0.206, 0.630, 0.164, 0.588, -0.162, 0.044, -0.114, 0.033, 0.050, 0.007, 0.027, 0.003, -0.040, -0.021, 0.106, -0.005, -0.033, -0.147, 0.160, -0.080, -0.009, 0.024, -0.089, -0.005, 0.010, -0.137, -0.198, 0.260, -0.017, 0.015, 0.012, 0.082, 0.072, 0.027, 0.005, 0.025, 0.132, 0.007, -0.402, -0.413, 0.102, -0.126, -0.087, 0.007, 0.037, -0.029]};
const PP = [0.000, 0.038, 0.178, 0.015, -0.070, 0.134, -0.001, -0.014, -0.022, -0.083, -0.033, -0.049, -0.032, 0.020, 0.028, -0.030, -0.104];

const STY = OPTIONS.style.slice(1), ND = 13;
const dummies = t => [t.mentality === 'Defensive', t.mentality === 'Attacking', ...STY.map(k => t.style === k), t.press === 'Low', t.press === 'High', t.width === 'Narrow', t.width === 'Wide'].map(Number);
const is = (t, k) => (t.style === k ? 1 : 0);
export function features(A, ta, B, tb) {
  const o = dummies(ta), q = dummies(tb), lp = Math.log(Math.max(1, A.passing) / 62), lq = Math.log(Math.max(1, B.passing) / 62);
  const ctr = is(ta, 'Counter-attacking');
  return [1, Math.log(A.att / Math.max(1, B.def)), Math.log(A.mid / Math.max(1, B.mid)), Math.log(A.atkPace / Math.max(35, B.defPace)), Math.log(A.passing / Math.max(1, B.passing)),
    ...o, ...q,
    ctr * q[1], ctr * q[0], ctr * is(tb, 'Low block'), is(ta, 'Direct') * q[10], o[12] * q[11], o[11] * q[12],
    is(ta, 'Possession') * q[10], is(ta, 'Tiki-taka') * q[10], is(ta, 'Tiki-taka') * lp, is(ta, 'Possession') * lp,
    o[10] * lq, is(ta, 'Gegenpressing') * lq, is(ta, 'Wing play') * Math.log(Math.max(30, A.wide) / 60), ctr * Math.log(Math.max(35, A.atkPace) / 66),
    styleEdge(A, B, ta.style), styleEdge(B, A, tb.style)]; // 6.3: the style match-ups (both sides)
}
const dot = (w = [], x) => { let v = 0; for (let i = 0; i < w.length; i++) v += w[i] * x[i]; return v; };
/** Share of possession side A can expect against B. */
export function possFeatures(A, ta, B, tb) {
  const o = dummies(ta), q = dummies(tb);
  return [1, Math.log(A.mid / Math.max(1, B.mid)), Math.log(A.passing / Math.max(1, B.passing)), ...o.map((v, i) => v - q[i]), is(ta, 'Tiki-taka') * Math.log(Math.max(1, A.passing) / 62) - is(tb, 'Tiki-taka') * Math.log(Math.max(1, B.passing) / 62)];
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
// Causal correction (log scale) from paired replays (`node tools/projcheck.mjs`): the same match played with and
// without one change. The fitted model gets the average right but misjudges these changes. FOR scales the xG of the
// side using the option; AGAINST scales the xG it concedes. Only gaps over ~2.5 standard errors are corrected.
const CAUSAL_FOR = { mentality: { Attacking: 0.06 }, press: { High: 0.125 }, width: { Wide: 0.08 } };
const CAUSAL_AGAINST = { mentality: { Attacking: -0.052 }, style: { 'Low block': 0.086, 'Counter-attacking': 0.059 } };
const causal = (C, t) => Object.entries(C).reduce((v, [k, m]) => v + (m[t?.[k]] || 0), 0);
export function projectXg(A, ta, B, tb) {
  const f = features(A, ta, B, tb), byType = {}, adj = Math.exp(causal(CAUSAL_FOR, ta) + causal(CAUSAL_AGAINST, tb));
  let x = 0; for (const t of ATTACK_TYPES) { byType[t] = Math.exp(dot(PX[t], f)) * adj; x += byType[t]; }
  return { xg: x, poss: possShare(A, ta, B, tb), byType };
}

/*
 * Tactical familiarity and chemistry. A club learns a formation and a style by playing them (about ten matches
 * from new to settled) and slowly forgets ones it stops using; a player builds chemistry by playing for his
 * club. Both are automatic. In a match they only change how well the side is organised (see sim.js), never
 * how good any player is.
 */
export const FAM_NEW = 0.45, FAM_SETTLED = 0.85;
/** [formation, style] familiarity of a club, 0..1. A club with no record is treated as settled in what it plays. */
export function tacticFam(club, t) {
  const f = club?.fam; if (!f) return [FAM_SETTLED, FAM_SETTLED];
  return [f.f[t.formation] ?? FAM_NEW, f.s[t.style] ?? FAM_NEW];
}
/** A player's chemistry with his club, 0..1 (a new signing starts at 0; no record means settled). */
export const chemOf = (p, clubId) => (!p.chem ? 1 : p.chem.club === clubId ? Math.min(1, p.chem.n / 10) : 0);
/** After a match: the club gets more used to what it played and drifts away from what it did not. */
// `prev`: what the club played before records began (the previous manager's formation and style), settled from the start.
export function learnTactics(club, t, prev) {
  if (!club.fam) { club.fam = { f: {}, s: { Balanced: FAM_SETTLED } }; if (prev?.formation) club.fam.f[prev.formation] = FAM_SETTLED; if (prev?.style) club.fam.s[prev.style] = FAM_SETTLED; }
  const f = club.fam;
  for (const [m, k] of [[f.f, t.formation], [f.s, t.style]]) {
    for (const key of Object.keys(m)) if (key !== k) m[key] = +(FAM_NEW + (m[key] - FAM_NEW) * 0.97).toFixed(3);
    const v = m[k] ?? FAM_NEW;
    m[k] = +(v + (1 - v) * 0.12).toFixed(3);
  }
}
/** After a match: a player who played builds chemistry with his club (a move resets it). */
export function addChem(p, clubId) { p.chem = { club: clubId, n: !p.chem ? 10 : p.chem.club === clubId ? Math.min(20, p.chem.n + 1) : 1 }; }

/** Fatigue drained per 5-minute segment for a player. */
export function fatigueDrain(p, role, t) {
  const work = { GK: 0.15, CB: 0.8, FB: 1.12, WB: 1.22, WM: 1.15, DM: 1.05, CM: 1.12, AM: 1.0, WG: 1.1, ST: 0.95 }[role];
  const press = [0.85, 1, 2.1][P[t.press]]; // a high press runs players into the ground
  const ment = [0.95, 1, 1.18][M[t.mentality]];
  // Gegenpressing means sprinting at the ball every time it is lost; a low block mostly shuffles across.
  const sty = { Gegenpressing: 1.5, 'Tiki-taka': 1.06, 'Low block': 0.9, 'Counter-attacking': 0.96 }[t.style] ?? (t.style === 'Wing play' && (role === 'FB' || role === 'WB' || role === 'WG' || role === 'WM') ? 1.1 : 1);
  const sta = p.pos === 'GK' ? 70 : p.attr.sta;
  return 0.92 * work * press * ment * sty * (1.45 - sta / 100);
}

/** Short tactical assessment for the Tactics screen, grounded in squad attributes. */
export function assess(R, t, opp, to, fam) {
  const pros = [], cons = [];
  if (fam && fam[1] < 0.7 && t.style !== 'Balanced') cons.push(`The squad is still learning ${t.style.toLowerCase()} (${Math.round(fam[1] * 100)}% familiar); it will click with matches.`);
  else if (fam && fam[0] < 0.7) cons.push(`The squad is still learning this formation (${Math.round(fam[0] * 100)}% familiar).`);
  if (t.mentality === 'Attacking') { pros.push('More players join attacks, raising chance volume.'); cons.push('Leaves space behind for counter-attacks.'); }
  if (t.mentality === 'Defensive') { pros.push('Compact shape limits the chances you concede.'); cons.push('Fewer bodies forward, so fewer chances created.'); }
  if ((t.style === 'Possession' || t.style === 'Tiki-taka') && opp) { const e = styleEdge(R, opp, t.style); if (e >= 0.25) pros.unshift(`You out-pass them (${R.passing.toFixed(0)} against ${opp.passing.toFixed(0)}): long spells on the ball will pull their block apart.`); else if (e <= -0.25) cons.unshift(`They pass better than you (${opp.passing.toFixed(0)} against ${R.passing.toFixed(0)}): you will struggle to keep it long enough to hurt them.`); }
  if (t.style === 'Wing play' && opp) { const e = styleEdge(R, opp, t.style); if (e >= 0.25) pros.unshift(`Your wide players (${R.wide.toFixed(0)}) are better than theirs (${opp.wide.toFixed(0)}): crosses into a full box.`); else if (e <= -0.25) cons.unshift(`Their wide players (${opp.wide.toFixed(0)}) are better than yours (${R.wide.toFixed(0)}).`); }
  if (t.style === 'Possession' || t.style === 'Tiki-taka') {
    const need = t.style === 'Tiki-taka' ? 65 : 61;
    (R.passing >= need ? pros : cons).push(R.passing >= need ? `Good passing (${R.passing.toFixed(0)}) suits keeping the ball.` : `Passing (${R.passing.toFixed(0)}) is weak for ${t.style.toLowerCase()}; turnovers likely.`);
    if (to?.press === 'High') cons.push('Opponent presses high, which disrupts short build-up.');
    if (to?.style === 'Low block') cons.push('They will sit deep; patient passing can turn sterile.');
  }
  if (t.style === 'Direct' && opp) { const e = styleEdge(R, opp, t.style); if (e >= 0.25) pros.push(`Your attack (${R.att.toFixed(0)}) beats their defence (${opp.def.toFixed(0)}) to the long ball.`); else if (e <= -0.25) cons.push(`Their defence (${opp.def.toFixed(0)}) will win most long balls against your attack (${R.att.toFixed(0)}).`); }
  if (t.style === 'Direct') { pros.push('Bypasses midfield pressure; players up for the second ball.'); cons.push('Lower passing accuracy and less control.'); if (to?.press === 'High') pros.push('Long balls exploit the space behind their high press.'); }
  if (t.style === 'Counter-attacking') {
    const e = opp ? styleEdge(R, opp, t.style) : null, quick = e != null ? e >= 0 : R.atkPace >= 64;
    (quick ? pros : cons).push(e != null ? (quick ? `Your forwards (pace ${R.atkPace.toFixed(0)}) are quicker than their defenders (${opp.defPace.toFixed(0)}): breaks will hurt.` : `Their defenders (pace ${opp.defPace.toFixed(0)}) can match your forwards (${R.atkPace.toFixed(0)}): breaks will fizzle.`) : quick ? `Quick forwards (pace ${R.atkPace.toFixed(0)}) make breaks dangerous.` : `Forwards lack pace (${R.atkPace.toFixed(0)}) for counter-attacking.`);
    if (to?.mentality === 'Attacking') pros.push('Opponent attacks in numbers, leaving space to break into.');
    if (to?.mentality === 'Defensive' || to?.style === 'Low block') cons.push('Opponent sits deep, so there is little space to counter into.');
  }
  if (t.style === 'Gegenpressing') { pros.push('Wins the ball back quickly, close to their goal.'); if (opp && opp.passing < R.stamina - 2) pros.unshift(`Their passing (${opp.passing.toFixed(0)}) is poor under pressure: your press (stamina ${R.stamina.toFixed(0)}) will force mistakes.`); else if (opp && opp.passing > R.stamina + 3) cons.unshift(`They pass well (${opp.passing.toFixed(0)}): they will play through your press.`); cons.push(R.stamina < 63 ? `Stamina (${R.stamina.toFixed(0)}) is low for constant pressing.` : 'Very tiring; space behind if the press is beaten.'); }
  if (t.style === 'Wing play') (R.wideCount >= 3 && R.wide >= 60 ? pros : cons).push(R.wideCount >= 3 && R.wide >= 60 ? 'Good wide players to deliver crosses.' : 'Shape or wide players do not suit wing play.');
  if (t.style === 'Low block') {
    pros.push('Compact and deep, and quick to break into the space they leave; saves energy.'); cons.push('Invites pressure and creates little from its own possession.');
    if (opp) { const e = styleEdge(R, opp, t.style); if (e >= 0.25) pros.unshift(`Their midfield (${opp.mid.toFixed(0)}) is stronger than yours (${R.mid.toFixed(0)}): you lose little by sitting deep.`); else if (e <= -0.25) cons.unshift(`Your midfield (${R.mid.toFixed(0)}) is the stronger one (${opp.mid.toFixed(0)}): sitting deep gives that away.`); }
  }
  if (t.press === 'High') { pros.push('Forces turnovers high up the pitch.'); cons.push(R.stamina < 64 ? `Squad stamina (${R.stamina.toFixed(0)}) is low; expect heavy late fatigue.` : 'Drains fitness faster; rotation will matter.'); }
  if (t.press === 'Low') { pros.push('Saves energy and protects the space behind.'); cons.push('Concedes territory and possession.'); }
  if (t.width === 'Wide') (R.wideCount >= 3 && R.wide >= 62 ? pros : cons).push(R.wideCount >= 3 && R.wide >= 62 ? 'Strong wide players stretch the defence.' : 'Formation or wide players are not suited to playing wide.');
  if (t.width === 'Narrow') { pros.push('Crowds the centre for midfield control.'); cons.push('Easier to defend against if the opponent stays compact.'); }
  return { pros: pros.slice(0, 3), cons: cons.slice(0, 3) };
}
