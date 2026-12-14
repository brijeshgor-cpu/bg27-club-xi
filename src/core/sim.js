// Ball-by-ball match simulation. Every touch is decided here from where the players are, what they are
// good at and how their team is set up: carry, pass, through ball, cross, dribble, tackle, interception,
// clearance and shot. Nothing is decided in advance: goals, chances and ratings come out of the play.
//
// Pitch coordinates: x 0..1 along the pitch (the home side attacks towards x = 1), y 0..1 across (top to
// bottom). Each side also has its own frame: depth d (0 = own goal line, 1 = opponent's) and across u
// (0 = the attacker's left). Distances are in metres on a 105 × 68 pitch.
import { familiarity, conditionMult, formIndex, FORMATIONS, exAttr, hasTrait } from './player.js';
import { runOf, RUN_FOR, tacticFam, chemOf, FAM_NEW, styleEdge } from './tactics.js';

export const LX = 105, LY = 68;
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const MENT = { Defensive: -1, Balanced: 0, Attacking: 1 };
const PRESS = { Low: 0, Medium: 1, High: 2 };
const WIDTH = { Narrow: 0.95, Balanced: 1, Wide: 1.04 };
const WIDE = new Set(['FB', 'WB', 'WM', 'WG']);
const BACK = new Set(['CB', 'FB', 'WB', 'DM']);
// Shape constants by mentality (Defensive, Balanced, Attacking) and pressing (Low, Medium, High).
const K_L = [0.18, 0.22, 0.26], K_LP = [-0.02, 0, 0.09], K_V = [0.46, 0.6, 0.94], K_H = [0.58, 0.72, 0.98], K_LAG = [1.05, 0.8, 0.25], K_LOSS = [1.15, 1, 0.88];
const K_CROSS = { Narrow: 0.9, Balanced: 1, Wide: 1.1 }, K_FOUL = [0.9, 1, 1.18];
const tri = x => { const f = x - Math.floor(x); return f < 0.5 ? 4 * f - 1 : 3 - 4 * f; }; // cheap smooth-enough wobble, -1..1
// Playing styles. Each one only changes behaviour: which options players prefer, how fast they move the ball,
// where they stand and what they do when the ball is lost. None makes a player better at anything, so how well a
// style works comes out of the players asked to play it and what the opponent does.
//   keep   how much the side values keeping the ball (scales the cost of losing it)
//   short  preference for short passes; loft: for (or against) lofted balls; fwd: for long balls forward
//   trans  how hard the side goes forward the moment it wins the ball
//   tempo  extra seconds a pass takes to set up (patience): slow lets the defence reset, quick does not
//   move   off-ball movement into space (lower chance a defender gets to the receiver), but one-touch play
//          under pressure (press) is harder, so it leans on technique
//   cp     counter-press: swarm the ball for a few seconds after losing it, the side squeezing up behind
//   wing   full-backs bomb on, wingers hold the touchline, the ball goes wide and in it comes
//   line / narrow / block   out-of-possession depth, horizontal compactness and organisation near goal
//   push   how far players get forward in settled possession; second: pile forward for the second ball
//   cap    the deepest the side will start pressing from (a low block waits)
//   circ   (engine 6.2) circulation: as a spell on the ball goes on, the side moves up together and the defence it is
//          moving about stretches wider and opens between its lines
const STY0 = { keep: 1, short: 0, loft: 0, fwd: 0, trans: 0.8, tempo: 1.1, move: 1, press: 1, cp: 0, wing: 0, line: 0, narrow: 1, block: 1, push: 0, second: 0, carry: 1, clear: 0, cap: 1, circ: 0 };
// gain: the settings that are the style's payoff. They scale with the side's edge in the style's match-up (tactics.js
// STYLE_EDGE): ×(1 + edge), so from nothing on the clearly wrong side of it (4 rating points) to double with a clear
// edge. Every other setting is a cost and does not scale.
export const STYLES = {
  Balanced: { ...STY0 },
  Possession: { ...STY0, keep: 1.08, short: 0.0015, loft: -0.002, trans: 0.4, tempo: 1.6, move: 0.86, circ: 1, gain: ['move', 'circ'] }, // engine 6.1: move (patient circulation finds the free man); 6.2: circ
  'Tiki-taka': { ...STY0, keep: 1.1, short: 0.002, loft: -0.003, trans: 0.6, tempo: 0.6, move: 0.65, press: 1.15, circ: 0.85, gain: ['move', 'circ'] }, // engine 6.0: press 1.3 → 1.15 (it lost chances and gained nothing)
  Gegenpressing: { ...STY0, trans: 1.15, tempo: 0.9, cp: 1, gain: ['cp'] },
  'Counter-attacking': { ...STY0, keep: 1.05, trans: 1.4, tempo: 0.9, line: -0.04, narrow: 0.9, block: 1.3, push: -0.02, gain: ['trans', 'block'] },
  Direct: { ...STY0, keep: 0.9, fwd: 0.009, tempo: 0.8, carry: 0.95, clear: 0.002, second: 1, gain: ['fwd', 'second'] },
  'Wing play': { ...STY0, wing: 1.3, gain: ['wing'] },
  'Low block': { ...STY0, keep: 1.04, trans: 1.15, line: -0.07, narrow: 0.84, block: 1.85, clear: 0.002, cap: 0.55, gain: ['narrow', 'block', 'trans'] }, // engine 6.1: block 1.7 → 1.85; 6.0: 1.55 → 1.7; 6.3: trans 0.9 → 1.15 (breaking into the space they left)
};
export const styleOf = t => STYLES[t.style] || (t.style === 'Counter' ? STYLES['Counter-attacking'] : STY0);
/**
 * The style as this side actually plays it. Until a style is learned its benefits (movement, compactness, the
 * counter-press) only partly arrive while its costs do not shrink; and a side new to its formation, style or
 * players is a little less organised (org: up to about 6% on interceptions and receiving).
 */
function sty(s) {
  const k = `${s.tactics.style}|${s.tactics.formation}`;
  if (s._styK === k) return s._sty;
  const b0 = styleOf(s.tactics), [ff, fs] = tacticFam(s.club, s.tactics), L = clamp((fs - FAM_NEW) / 0.4);
  // The match-up: the style's payoff settings grow or fade with the side's edge over this opponent (ratings at kick-off).
  const E = s.edgeR ? styleEdge(s.edgeR[0], s.edgeR[1], s.tactics.style === 'Counter' ? 'Counter-attacking' : s.tactics.style) : 0, b = { ...b0 };
  for (const g of b0.gain || []) b[g] = STY0[g] + (b0[g] - STY0[g]) * (1 + E);
  let ch = 0; for (const q of s.onPitch) ch += chemOf(q.p, s.club?.id); ch /= Math.max(1, s.onPitch.length);
  const co = Math.min(1, 0.4 * ff + 0.3 * fs + 0.3 * ch);
  s._styK = k; s._sty = { ...b, edge: E, move: 1 - (1 - b.move) * L, block: 1 + (b.block - 1) * L, cp: b.cp * L, org: 1 - 0.07 * (1 - co) };
  return s._sty;
}
// How readily each role shoots when a chance is on (the chance itself comes from where he is).
const SHOOT_W = { GK: 0, CB: 0.7, FB: 0.7, WB: 0.85, WM: 1.0, DM: 0.95, CM: 1.1, AM: 1.2, WG: 1.12, ST: 0.82 };
// Strength in the air at set pieces and crosses (attacking, defending).
const AIR_W = { GK: 0.2, CB: 1.25, FB: 0.85, WB: 0.85, WM: 0.75, DM: 1.0, CM: 0.9, AM: 0.8, WG: 0.75, ST: 1.15 };
// Heading ability now carries most of it; the role keeps a little for who is in position to attack the ball.
const airW = q => 1 + (AIR_W[q.role] - 1) * 0.35;

/** Side frame <-> pitch. The same formula converts both ways, for depth/x and for across/y. */
export const fl = (side, v) => (side === 0 ? v : 1 - v);
const dist = (ax, ay, bx, by) => { const x = (ax - bx) * LX, y = (ay - by) * LY; return Math.sqrt(x * x + y * y); };
const hyp = (x, y) => Math.sqrt(x * x + y * y);

/** Chance quality of a shot from (d, u) in the attacker's frame: distance and the angle of goal he can see. */
export function xgAt(d, u) {
  const dx = Math.max(0.6, (1 - d) * LX), dy = (u - 0.5) * LY, dd = hyp(dx, dy);
  let ang = Math.atan2(7.32 * dx, dx * dx + dy * dy - 13.4); if (ang < 0) ang += Math.PI;
  return 1 / (1 + Math.exp(-(TUNE.xg0 + 1.9 * ang - 0.085 * dd)));
}
/** What having the ball at (d, u) is worth: a small amount for territory plus most of the shot it allows. */
const threat = (d, u) => 0.004 + 0.035 * d * d * d + 0.55 * (d > 0.6 ? xgAt(d, u) : 0);

// ---------- players ----------
const famF = pl => (pl._famR === pl.role ? pl._fam : (pl._famR = pl.role, pl._fam = 0.6 + 0.4 * familiarity(pl.p.pos, pl.role)));
/** Morale and form (fitness is applied per attribute in eff). */
export function refreshCond(pl) { pl.cond = conditionMult(100, pl.p.morale, formIndex(pl.p)); pl.e = null; }
// Attribute level the on-the-day pull works towards (a typical top-flight player). Fixed for every match: a fourth-tier
// game is played with fourth-tier ability, and nothing about one side rescales the other.
const LVL1 = { att: 61, def: 60, pas: 66, pac: 68, sta: 62, fin: 61, dri: 64, hea: 60, str: 61, com: 63, ant: 62, wor: 62, gk: 69 };
// How much tiredness takes off each attribute at fitness 0 (scaled by how far below 100 he is): legs and pressing go
// first, then concentration (def, ant), then touch and technique.
const FATK = { att: 0.1, def: 0.16, pas: 0.1, pac: 0.32, sta: 0, fin: 0.08, dri: 0.14, hea: 0.14, str: 0.14, com: 0.1, ant: 0.16, wor: 0.42 };
// How much playing out of position takes off each attribute (1 = all of the role penalty): reading the role suffers,
// technique travels with him, physique does not change at all.
const POSK = { att: 0.6, def: 1, pas: 0.35, pac: 0, sta: 0, fin: 0.3, dri: 0.3, hea: 0.3, str: 0, com: 0.3, ant: 1, wor: 0.5 };
export const TUNE = { xg0: -1.78, outCost: 0.055, lvlP: 0.8, tight: 0.8, close: 0.95, ot: 0.27, stW: 0.6, range: 0.045, rangeNd: 2.0, boxCost: 0.10, midD: 0.86, ...(globalThis.process?.env?.BG_TUNE ? JSON.parse(globalThis.process.env.BG_TUNE) : {}) }; // tuning hook for tools/diag.mjs
// Competition level: every attribute in a match is scaled by a constant for the division being played (from the typical
// ability in that division), so a fourth-tier game keeps a realistic tempo. It depends only on the competition, never on
// the players on the pitch, so nothing one side has changes how the other side plays.
const DIV_LEVEL = TUNE.divL ?? [72, 64.5, 59, 54];
export const levelOf = divs => { const k = divs.filter(d => d != null && DIV_LEVEL[d]).map(d => Math.pow(DIV_LEVEL[0] / DIV_LEVEL[d], TUNE.lvlP)); return k.length ? k.reduce((a, b) => a + b, 0) / k.length : 1; };
export let SPREAD = TUNE.spread ?? 0.4; // how much of an attribute gap shows on the pitch
export const setSpread = v => { SPREAD = v; };
const KEYS = ['att', 'def', 'pas', 'pac', 'sta', 'fin', 'dri', 'hea', 'str', 'com', 'ant', 'wor'];
/** Effective attribute right now: ability, position fit, fitness, morale and form, form on the day, home crowd. */
// Match fatigue on top of fitness: what this game has already taken out of a player (pl.load, fitness points spent
// since he came on) costs more late on than the same fitness level carried in from the week. Real high-intensity
// running falls 20-30% in the last quarter of a match; this is what makes fresh legs from the bench count.
const acute = pl => { const x = (pl.load || 0) / 20; return 0.25 * x * x; };
function eff(st, pl, k) {
  let e = pl.e;
  if (!e || e.role !== pl.role) {
    const day = pl.day * (pl.side === 0 && !st.neutral ? st.homeK : 1), fam = famF(pl), c = pl.cond ?? 1, t0 = 1 - Math.min(100, pl.fit) / 100, tired = t0 * (0.6 + 1.5 * t0) + acute(pl); // fatigue accelerates: about the same at 72, much worse below 60
    const a = pl.p.attr || { att: 40, def: 40, pas: 40, pac: 40, sta: 40 }, x = pl.ex || (pl.ex = exAttr(pl.p)), lv = st.lvl || 1;
    e = pl.e = { role: pl.role };
    for (const key of KEYS) {
      const raw = (a[key] ?? x[key]) * lv * c * (1 - FATK[key] * tired);
      e[key] = (LVL1[key] + (raw - LVL1[key]) * SPREAD) * day * (1 - POSK[key] * (1 - fam)); // a player out of position is worse whoever he faces, so this is not compressed
    }
    e.spd = 3.4 + e.pac / 15; e.od = Math.pow((e.def * 0.6 + e.ant * 0.4) / 65, 2);
  }
  return e[k];
}
function gkEff(st, pl) {
  if (!pl) return 20;
  const r = pl.p.pos === 'GK' ? pl.p.gk : Math.min(30, pl.p.gk) * 0.5, tired = 1 - Math.min(100, pl.fit) / 100;
  return (LVL1.gk + (r * (st.lvl || 1) * (pl.cond ?? 1) * (1 - 0.1 * tired) - LVL1.gk) * SPREAD) * pl.day * (pl.side === 0 && !st.neutral ? st.homeK : 1);
}
const speed = (st, pl) => eff(st, pl, 'spd'); // metres per second at full effort
const keeper = s => s.onPitch.find(x => x.role === 'GK');

/** Give every player a formation slot. A new formation reassigns them all; a substitute takes his man's. */
export function ensureSlots(s) {
  const f = FORMATIONS[s.tactics.formation] || FORMATIONS['4-3-3'];
  if (s._form !== s.tactics.formation) { for (const pl of s.onPitch) { pl.slotI = null; pl._fam = undefined; } s._form = s.tactics.formation; }
  const used = new Set(s.onPitch.filter(pl => pl.slotI != null).map(pl => pl.slotI));
  for (const pl of s.onPitch) if (pl.slotI == null) {
    let k = f.findIndex((r, i) => !used.has(i) && r[0] === pl.role);
    if (k < 0) k = f.findIndex((r, i) => !used.has(i) && r[0] !== 'GK');
    if (k < 0) k = 0;
    used.add(k); pl.slotI = k; pl.slot = [f[k][1], f[k][2]];
  }
}

/** Deepest outfield defender's depth in his own frame (sets the offside line). */
function lastLine(s) { let m = 1; for (const q of s.onPitch) if (q.role !== 'GK') { const d = fl(s.idx, q.x); if (d < m) m = d; } return m; }

/**
 * The score and the clock, as the players feel them (whatever the manager has set): from about 55 minutes a side
 * behind takes more risks and gets bodies forward; a side a goal up protects it, sits a little deeper and slows the
 * game down; with the scores level, both sides push for a winner in the last 20 minutes. 0..1 each.
 */
export function gameState(st, s) {
  const o = st.sides[1 - s.idx], gd = s.goals - o.goals, late = clamp((st.t - 3300) / 2100);
  const roar = s.idx === 0 ? 1 + 0.25 * (st.crowd ?? 0) : 1; // the home crowd drives a chasing side on
  // Level late on, a draw is worth one point and a win three: from 70 minutes both sides start to go for it, the home
  // side (with its crowd) more than the away side, which is readier to settle. Same channel as chasing, weaker.
  const level = gd === 0 ? clamp((st.t - 4200) / 1200) * (s.idx === 0 && !st.neutral ? 0.6 : 0.3) * roar : 0;
  return { chase: gd < 0 ? Math.min(1, late * (gd === -1 ? 1 : 0.7) * roar) : level, protect: gd > 0 ? late * (gd === 1 ? 1 : 0.5) : 0 };
}

/** Where a player wants to be, in his side's frame. */
export function target(st, s, pl, inPoss, bd, bu, oppLine) {
  const t = s.tactics, role = pl.role, ment = MENT[t.mentality];
  if (role === 'GK') { T.d = inPoss ? 0.04 + Math.max(0, bd - 0.45) * 0.14 : 0.022 + Math.max(0, bd - 0.6) * 0.04; T.u = 0.5 + (bu - 0.5) * 0.16; return T; }
  const [sx, sy] = pl.slot || [0.5, 0.4];
  const wob = 0.011 * tri(st.t * 0.073 + pl.h), wob2 = 0.011 * tri(st.t * 0.06 + pl.h * 1.7);
  let d, u;
  if (inPoss) {
    const shift = clamp(bd - 0.42, -0.22, 0.34) * 0.62;
    const S = sty(s);
    const G = gameState(st, s);
    d = 0.05 + sy * 0.9 + shift + ment * (BACK.has(role) ? 0.03 : 0.02) + S.push + (0.06 * G.chase - 0.025 * G.protect) * (BACK.has(role) ? 0.7 : 1);
    if (st.pos && st.t - st.pos.t < 8 && st.pos.d < 0.55 && !BACK.has(role)) d += 0.075 * S.trans; // breaking forward after winning it: how many go, and how far, is the style
    else if (st.pos?.cpw && st.t - st.pos.t < 8 && !BACK.has(role)) d += 0.075 * Math.min(1.5, 1 + st.pos.cpw * 0.3); // 6.2: won it high, so everyone goes
    if (S.circ && st.pos) d += (BACK.has(role) ? 0.03 : 0.05) * S.circ * clamp((st.t - st.pos.t - 8) / 20); // 6.2: keeping it, the side moves up together
    if (S.second && st.pos && st.t - st.pos.long < 5 && !BACK.has(role)) d += 0.05; // get up to the knock-down
    u = 0.5 + (sx - 0.5) * WIDTH[t.width] * (WIDE.has(role) ? 1.08 + 0.06 * S.wing : 1) + (bu - 0.5) * 0.18;
    if (S.wing && (role === 'FB' || role === 'WB') && pl.run !== 'invert' && pl.run !== 'stay') d += 0.08 * clamp((bd - 0.35) / 0.3);
    if ((role === 'WG' || role === 'WM') && pl.run !== 'outside' && bd > 0.58) u += (0.5 - u) * 0.3 * Math.max(0, 1 - 0.6 * S.wing) * clamp((bd - 0.58) / 0.2);
    const run = pl.run && RUN_FOR[role] && RUN_FOR[role].indexOf(pl.run) >= 0 ? pl.run : null, ph = clamp((bd - 0.35) / 0.3);
    if (run === 'overlap') { d += 0.17 * ph; u += (sx < 0.5 ? -0.03 : 0.03); }
    else if (run === 'invert') { const k = clamp((bd - 0.22) / 0.2); u += (0.5 + (sx < 0.5 ? -0.13 : 0.13) - u) * 0.95 * k; d = Math.min(d + 0.13 * k, Math.max(d, bd - 0.05)); } // steps into midfield, behind the ball
    else if (run === 'stay') d -= 0.07;
    else if (run === 'beyond') d += 0.15 * clamp((bd - 0.5) / 0.25);
    else if (run === 'hold') d -= 0.06;
    else if (run === 'inside') u += (0.5 - u) * 0.45 * ph;
    else if (run === 'outside') u += (sx < 0.5 ? -0.05 : 0.05);
    else if (run === 'behind') d += 0.07;
    else if (run === 'drop') d -= 0.12;
    // In the final third midfielders arrive at the edge of the box and the far-side winger attacks the back post.
    if (bd > 0.66) {
      const k = clamp((bd - 0.66) / 0.14);
      if (role === 'AM' || role === 'CM' && run !== 'hold') d += Math.max(0, TUNE.midD + (run === 'beyond' ? 0.06 : 0) - d) * k * 0.85;
      else if ((role === 'WG' || role === 'WM') && run !== 'outside' && (sx - 0.5) * (bu - 0.5) < 0) { d += Math.max(0, 0.88 - d) * k; u += (0.5 + (sx < 0.5 ? -0.11 : 0.11) - u) * k; }
    }
    // 6.2 Wing play: the ball wide in the final third, and the box fills (striker, No. 10, far winger, a runner from midfield).
    if (S.wing && bd > 0.62 && Math.abs(bu - 0.5) > 0.22 && (role === 'ST' || role === 'AM' || (role === 'WG' || role === 'WM') && (sx - 0.5) * (bu - 0.5) < 0 || role === 'CM' && run !== 'hold')) {
      const k = 0.45 * Math.min(1, S.wing / 1.3); d += Math.max(0, 0.87 - d) * k; u += (0.5 + (bu < 0.5 ? 0.05 : -0.05) - u) * k * 0.7;
    }
    d = Math.min(d, Math.max(oppLine, bd) - 0.012); // stay onside
  } else {
    const S = sty(s), lost = st.pos ? st.t - st.pos.t : 99;
    const G = gameState(st, s);
    const A = st.sides[1 - s.idx], sp = sty(A).circ && st.pos ? sty(A).circ * clamp((st.t - st.pos.t - 8) / 20) * (1 - 0.6 * compact(s)) : 0; // 6.2: being moved about; 6.3: a compact low block holds its distances
    const L = K_L[ment + 1] + K_LP[PRESS[t.press]] + S.line + (lost < 6 && bd > 0.4 && s._cpOn ? 0.05 * S.cp : 0) + 0.05 * G.chase - 0.02 * G.protect; // a counter-pressing side squeezes up behind the press (6.2: 0.06 → 0.03; the squeeze cost more than the press won)
    const shift = clamp(bd - 0.4, -0.25, 0.42) * 0.5;
    d = L + (sy - 0.2) * K_V[ment + 1] * (1 + 0.3 * sp) + shift;
    u = 0.5 + (sx - 0.5) * K_H[ment + 1] * S.narrow * (1 + 0.25 * sp) + (bu - 0.5) * 0.32;
    if (pl.run === 'stay' || pl.run === 'hold') d -= 0.02;
    d = Math.min(d, oppLine - 0.012); // forwards wait on the shoulder of the last man, ready to break
  }
  T.d = clamp(d + wob, 0.03, 0.975); T.u = clamp(u + wob2, 0.03, 0.97); return T;
}
const T = { d: 0, u: 0 };

/** Who closes the ball down: none, one or two of the nearest players, by pressing intensity and where the ball is. Sets pl.pr. */
function pressersOf(st, s, bd) {
  for (const q of s.onPitch) q.pr = false;
  const pr = PRESS[s.tactics.press], S = sty(s);
  let n = pr === 0 ? (bd < 0.55 ? 1 : 0) : pr === 1 ? (bd < 0.7 ? 1 : 0) : bd > 0.68 ? 2 : 1;
  if (bd > S.cap) n = 0; // a low block waits for them to come into its half
  s._cpOn = false;
  const cpTry = S.cp >= 0.5 && st.pos && st.t - st.pos.t < 5 && bd > 0.35;
  if (cpTry) n = 3; // counter-press: the nearest three swarm the ball
  if (bd < 0.3) n = Math.max(n, 2); // near our goal the nearest two always engage
  if (!n) return false;
  let a = null, b = null, c = null, da = 1e9, db = 1e9, dc = 1e9, gk = null, deeper = false;
  for (const q of s.onPitch) {
    if (q.role === 'GK') { gk = q; continue; }
    if (fl(s.idx, q.x) < bd) deeper = true;
    const k = dist(q.x, q.y, st.bx, st.by);
    if (k < da) { c = b; dc = db; b = a; db = da; a = q; da = k; } else if (k < db) { c = b; dc = db; b = q; db = k; } else if (k < dc) { c = q; dc = k; }
  }
  // 6.3: the counter-press springs only when someone is close enough to arrive; otherwise the side drops into shape.
  if (cpTry) { if (da < 2.8) s._cpOn = true; else n = pr === 0 ? (bd < 0.55 ? 1 : 0) : pr === 1 ? (bd < 0.7 ? 1 : 0) : bd > 0.68 ? 2 : 1; }
  if (a) a.pr = true; if (n > 1 && b) b.pr = true; if (n > 2 && c && dc < 22) c.pr = true;
  // The keeper comes out when an attacker is clean through.
  if (gk && st.car && bd < 0.16 && Math.abs(fl(s.idx, st.by) - 0.5) < 0.2 && !deeper) gk.pr = true;
  return true;
}

/** Near their own goal, defenders pick up the most dangerous attackers (nearest free defender, goal-side). Sets pl.mk. */
const DANGER = [];
function marking(st, s) {
  const age = st.pos ? st.t - st.pos.t : 99; // an inverted full-back caught inside is busy getting back
  const o = st.sides[1 - s.idx];
  for (const q of s.onPitch) q.mk = null;
  DANGER.length = 0;
  // A No.10 works in the pockets between the lines: defenders only pick him up once he is about 25 m out.
  for (const a of o.onPitch) if (a.role !== 'GK' && a !== st.car && fl(o.idx, a.x) > (a.role === 'AM' ? 0.76 : 0.62)) DANGER.push(a);
  if (!DANGER.length) return;
  if (DANGER.length > 1) DANGER.sort((a, b) => fl(o.idx, b.x) - fl(o.idx, a.x));
  for (const a of DANGER) {
    let best = null, bd = 18;
    for (const q of s.onPitch) { if (q.role === 'GK' || q.pr || q.mk || q.run === 'invert' && q.role === 'FB' && age < 7) continue; const k = dist(q.x, q.y, a.x, a.y) - (BACK.has(q.role) ? 4 : 0); if (k < bd) { bd = k; best = q; } }
    if (best) best.mk = a;
  }
}

/** Move everyone (except the ball carrier) towards where they want to be for dt seconds. */
export function moveAll(st, dt) {
  // Everyone decides where to go from the same picture, then they all move.
  const age = st.pos ? st.t - st.pos.t : 99;
  for (const s of st.sides) {
    const inPoss = st.poss === s.idx, bd = fl(s.idx, st.bx), bu = fl(s.idx, st.by);
    const oppLine = 1 - lastLine(st.sides[1 - s.idx]);
    if (!inPoss && st.live) pressersOf(st, s, bd); else for (const q of s.onPitch) q.pr = false;
    if (!inPoss) marking(st, s); else for (const q of s.onPitch) q.mk = null;
    const gx = s.idx === 0 ? 0 : 1, lag = K_LAG[MENT[s.tactics.mentality] + 1], wingK = sty(s).wing;
    for (const pl of s.onPitch) {
      if (pl === st.car) { pl.tx = null; continue; }
      let k = inPoss ? (age < 8 && !BACK.has(pl.role) ? 1 : 0.8) : 0.9;
      // Just lost it: how quickly the players ahead of the ball get back depends on how committed the side is.
      if (!inPoss && age < 7 && (!BACK.has(pl.role) || pl.run === 'invert' && pl.role === 'FB' || wingK && (pl.role === 'FB' || pl.role === 'WB') && pl.run !== 'stay')) k *= lag; // an inverted full-back is caught inside too, and so is one who has bombed on
      if (!inPoss && st.pos?.cpw && age < 5) k *= 1 - 0.3 * Math.min(1.5, st.pos.cpw); // 6.2: caught out of shape by a counter-press win, slow to get back
      const mk = pl.mk;
      if (pl.spT > st.t && !pl.pr) { pl.tx = pl.x; pl.ty = pl.y; pl.tk = 1; continue; } // holding a set-piece position
      if (pl.pr) { pl.tx = st.bx + (gx - st.bx) * 0.012; pl.ty = st.by + (0.5 - st.by) * 0.03; k = 1; }
      else if (mk) { pl.tx = gx; k = 1.1; } // goal-side of his man: placed below, once his run is known
      else { const t = target(st, s, pl, inPoss, bd, bu, oppLine); pl.tx = fl(s.idx, t.d); pl.ty = fl(s.idx, t.u); }
      pl.tk = k;
    }
  }
  for (const s of st.sides) for (const pl of s.onPitch) {
    const mk = pl.mk; if (!mk || pl.pr || pl === st.car || pl.spT > st.t) continue;
    const ax = mk.tx ?? mk.x, ay = mk.ty ?? mk.y, gx = pl.tx;
    pl.tx = ax + (gx - ax) * 0.014; pl.ty = ay + (0.5 - ay) * 0.025;
  }
  for (const s of st.sides) for (const pl of s.onPitch) {
    if (pl.tx == null) continue;
    const mx = (pl.tx - pl.x) * LX, my = (pl.ty - pl.y) * LY, m = hyp(mx, my), step = speed(st, pl) * pl.tk * dt;
    if (m <= step || m < 1e-6) { pl.x = pl.tx; pl.y = pl.ty; } else { pl.x += mx / m * step / LX; pl.y += my / m * step / LY; }
  }
}

/** Put both teams in their kick-off shape, the kicking side's striker on the ball. */
export function kickoffShape(st, kickSide) {
  st.bx = 0.5; st.by = 0.5; st.car = null;
  for (const s of st.sides) {
    ensureSlots(s);
    for (const pl of s.onPitch) {
      const t = target(st, s, pl, false, 0.5, 0.5, 1);
      pl.x = fl(s.idx, Math.min(0.47, t.d)); pl.y = fl(s.idx, t.u);
    }
  }
  const s = st.sides[kickSide];
  const taker = s.onPitch.filter(q => q.role !== 'GK').sort((a, b) => (b.slot?.[1] ?? 0) - (a.slot?.[1] ?? 0))[0];
  if (taker) { taker.x = 0.5; taker.y = 0.5; }
  setPoss(st, kickSide, taker, 'kickoff');
}

// ---------- possession bookkeeping ----------
function setPoss(st, side, pl, how) {
  if (st.dbg && st.pos) st.dbg.push({ side: st.poss, d: st.pos.d, how: st.pos.how, entry: !!st.pos.entry || st.pos.shot, shot: st.pos.shot, dur: st.t - st.pos.t, tr: st.t - st.pos.t, cpw: st.pos.cpw });
  endPoss(st);
  // 6.2: won back within 5 s of losing it, in their half, by a counter-pressing side. A break, against a side out of shape.
  const P0 = st.pos, ns = st.sides?.[side], cpw = P0 && ns && side !== st.poss && st.t - P0.t < 5 && how !== 'restart' && how !== 'kickoff' && pl && fl(side, pl.x) > 0.45 ? sty(ns).cp : 0;
  st.poss = side; st.car = pl || null; if (st.nPoss) st.nPoss[side]++;
  if (pl) { st.bx = pl.x; st.by = pl.y; }
  st.pos = { t: st.t, d: pl ? fl(side, pl.x) : 0.5, how, entry: null, shot: false, long: -99, chain: [], cpw };
}
/** A possession that reached the final third without a shot leaves an attack record (for momentum and channels). */
function endPoss(st) {
  const P = st.pos; if (!P || !P.entry || P.shot) return;
  const e = P.entry;
  st.hooks.event({ t: e.t, type: 'attack', side: st.poss, atype: e.atype, quiet: true, lane: chan(P.ext ?? e.u), depth: +e.d.toFixed(3), pid: e.pid, name: e.name });
}
const chan = u => u < 0.2 ? 'left' : u > 0.8 ? 'right' : 'centre';
function atypeNow(st) {
  const P = st.pos, age = st.t - P.t;
  if (st.spUntil > st.t) return 'setpiece';
  if (age < 14 && (P.how === 'tackle' || P.how === 'int') && P.d >= 0.56) return 'press';
  if (age < 13 && P.d < 0.45 && (P.how === 'tackle' || P.how === 'int' || P.how === 'gk')) return 'counter';
  if (st.t - P.long < 9) return 'direct';
  return 'buildup';
}
function noteEntry(st) {
  const P = st.pos, c = st.car; if (!c) return;
  const d = fl(st.poss, st.bx);
  // The channel an attack used: the widest point the ball reached in the attacking half.
  if (d >= 0.55) { const u = fl(st.poss, st.by); if (P.ext == null || Math.abs(u - 0.5) > Math.abs(P.ext - 0.5)) P.ext = u; }
  if (P.entry || d < 0.68) return;
  P.entry = { t: st.t, d, u: fl(st.poss, st.by), pid: c.p.id, name: c.p.name, atype: atypeNow(st) };
}
const stat = (st, pl, k, n = 1) => { const ps = st.sides[pl.side].ps.get(pl.p.id); if (ps) ps[k] = (ps[k] || 0) + n; if (st.record) st.deltas.push([pl.side, pl.p.id, k, n]); };

// ---------- one action ----------
/** Play one touch for the team in possession (or a restart). Returns nothing; advances st.t. */
export function play(st) {
  if (st.restart) return restart(st);
  const s = st.sides[st.poss], o = st.sides[1 - st.poss], c = st.car;
  if (!c || !s.onPitch.includes(c)) { loose(st, st.bx, st.by, 'loose'); return; }
  const side = s.idx, rng = st.rng;
  const d = fl(side, st.bx), u = fl(side, st.by);
  noteEntry(st);
  // Closest opponent: he may challenge before anything else happens.
  let nd = 99, nq = null; for (const q of o.onPitch) { const k = dist(q.x, q.y, st.bx, st.by); if (k < nd) { nd = k; nq = q; } }
  const fresh = st.pos.how === 'restart' && st.t - st.pos.t < 1 || st.pos.how === 'kickoff';
  // How often he is closed down depends on the defender's quality against the man on the ball.
  const edge = nq ? Math.pow((eff(st, nq, 'def') * 0.5 + eff(st, nq, 'ant') * 0.25 + eff(st, nq, 'wor') * 0.25) / Math.max(30, eff(st, c, 'dri') * 0.5 + eff(st, c, 'pas') * 0.5), 1.5) : 1;
  const swarm = sty(o).cp && o._cpOn && st.t - st.pos.t < 5 && st.pos.how !== 'restart' ? 0.08 * sty(o).cp * Math.min(2, C0near(st, o)) * clamp(1 + (63 - eff(st, c, 'com') * 0.5 - eff(st, c, 'pas') * 0.5) / 20, 0.5, 1.8) : 0; // counter-press: closed down from more than one side; 6.3: a poor first touch is what it feeds on
  if (nq && nd < 1.9 && c.role !== 'GK' && !fresh && rng.chance((0.15 + 0.1 * PRESS[o.tactics.press] + swarm + (d > 0.83 ? 0.2 : 0)) * edge)) {
    if (challenge(st, s, o, c, nq, d, u)) return;
  }
  const t = s.tactics, ment = MENT[t.mentality], style = sty(s);
  const pas0 = eff(st, c, 'pas'), pas = nd < 3.5 ? pas0 * 0.75 + eff(st, c, 'com') * 0.25 : pas0, att = eff(st, c, 'att'), q = clamp((pas + eff(st, c, 'com') * 0.5 + att * 0.5) / 200, 0.3, 0.9); // under pressure, composure decides how well he uses it
  const transition = st.t - st.pos.t < 10 && st.pos.how !== 'restart' && st.pos.how !== 'kickoff';
  // Good passers value the ball more: they can keep it, so a hopeful ball forward costs them more.
  const G = gameState(st, s);
  const lossW = style.keep * K_LOSS[ment + 1] * Math.pow(clamp(pas / 66, 0.75, 1.3), 3.5) * (1 - 0.24 * G.chase + 0.1 * G.protect);
  const opts = [];
  const oppLine = 1 - lastLine(o);
  const C = oppCtx(st, o, side);

  // Shoot
  const gdist = hyp((1 - d) * LX, (u - 0.5) * LY);
  // A shot needs a sight of goal: room to shoot, or a half-chance he snatches at.
  if (gdist < 30 + Math.max(0, eff(st, c, 'att') - 60) / 4 && c.role !== 'GK' && (nd > 1.6 || rng.chance(0.3))) {
    const x = shotXg(st, side, c, d, u, false);
    const rr = runOf(c.role, c.run);
    // From outside the box a player with time and a sight of goal will often try his luck.
    const range = gdist > 16 && nd > TUNE.rangeNd ? TUNE.range * clamp((eff(st, c, 'fin') - 40) / 30, 0.2, 1.3) * clamp((30 - gdist) / 8) : 0;
    opts.push({ k: 'shot', ev: x * (c.role === 'ST' ? TUNE.stW : SHOOT_W[c.role]) * Math.pow(rr?.shoot ?? 1, 0.6) * (1 + ment * 0.03 + 0.12 * G.chase) - (gdist > 16 ? TUNE.outCost : TUNE.boxCost) + range, xg: x });
  }
  // Pass (to feet, or into space for a runner)
  for (const r of s.onPitch) {
    if (r === c) continue;
    if (r.role === 'GK' && (d > 0.45 || st.throwIn)) continue;
    const rd = fl(side, r.x), ru = fl(side, r.y);
    addPass(st, opts, C, s, c, r, rd, ru, d, u, pas, lossW, style, transition, t, oppLine, false, nd);
    if (!st.throwIn && rd > d + 0.04 && rd >= oppLine - 0.05 && r.role !== 'CB' && r.role !== 'GK') addPass(st, opts, C, s, c, r, Math.min(0.975, rd + 0.065), ru + (0.5 - ru) * 0.15, d, u, pas, lossW, style, transition, t, oppLine, true, nd);
  }
  if (!st.throwIn) {
    // Carry or take a man on
    const rr = runOf(c.role, c.run), inside = rr === runOf('WG', 'inside') && c.run === 'inside';
    const len = (4 + eff(st, c, 'pac') / 25) * (d > 0.7 ? 0.75 : 1), du = (0.5 - u) * (inside ? 0.35 : 0.12);
    const nd2 = clamp(d + len / LX, 0, 0.9), nu = clamp(u + du * len / 10, 0.04, 0.96);
    const tx = fl(side, nd2), ty = fl(side, nu);
    let block = null, bd = 99;
    for (const qq of o.onPitch) { const k = Math.min(segDist(qq.x, qq.y, st.bx, st.by, tx, ty), dist(qq.x, qq.y, tx, ty) - 1); if (k < 2.8 && k < bd) { bd = k; block = qq; } }
    const drib = eff(st, c, 'dri') * 0.65 + eff(st, c, 'pac') * 0.35;
    let crowd = 0; for (let i = 0; i < C.n; i++) { const kx = C.ox[i] - tx * LX, ky = C.oy[i] - ty * LY; if (!C.og[i] && kx * kx + ky * ky < 36) crowd++; }
    const goalSide = block && fl(side, block.x) > d && dist(block.x, block.y, st.bx, st.by) < 1.6;
    const pWin = block ? (goalSide ? 0.75 : 1) * (hasTrait(c.p, 'flair') ? 1.12 : 1) * clamp(0.36 + (drib - (eff(st, block, 'def') * 0.5 + eff(st, block, 'pac') * 0.3 + eff(st, block, 'ant') * 0.2)) / 40 - 0.04 * crowd, 0.1, 0.68) : clamp(0.97 - 0.08 * crowd, 0.5, 0.97);
    const gain = threat(nd2, nu) * (block ? 0.7 : 1) * outnum(C, nd2);
    let ev = pWin * gain - (1 - pWin) * lossW * (0.02 + 0.8 * threat(1 - d, 1 - u));
    if (block) ev = hasTrait(c.p, 'flair') ? ev * 0.95 : ev * 0.75 - 0.002; // taking a man on is a gamble most players avoid (not a flair player)
    ev *= style.carry;
    if (transition) ev += 0.004 * (nd2 - d) * 10 * style.trans;
    if (nd2 > d + 0.01 || d < 0.85) opts.push({ k: 'carry', ev, tx, ty, block: block || (crowd ? nq : null), pWin, len });
    // Cross
    if (d > 0.7 && Math.abs(u - 0.5) > 0.25) {
      const box = s.onPitch.filter(r => r !== c && fl(side, r.x) > 0.8 && Math.abs(fl(side, r.y) - 0.5) < 0.24).length;
      const crossEv = box ? (0.022 + 0.011 * box) * K_CROSS[t.width] * (1 + 0.2 * style.wing) : 0.004;
      opts.push({ k: 'cross', ev: crossEv });
    }
    // Clear it
    if (d < 0.3 && nd < 4) opts.push({ k: 'clear', ev: 0.006 + style.clear });
  }
  if (!opts.length) { opts.push({ k: 'clear', ev: 0 }); }
  // Choose: better options are much more likely, but players are not perfect.
  const t0f = 1 - Math.min(100, c.fit) / 100 + acute(c); // a tired player's decisions go before his legs do: poorer choices, more so under pressure
  const cf = s.conf ? s.conf * Math.pow(0.5, (st.t - s.confT) / 420) : 0, clutch = hasTrait(c.p, 'clutch') && st.t > 4200 && Math.abs(s.goals - o.goals) <= 1; // 6.3: from 70' (was 75')
  const tau = 0.0034 * (1.35 - q) * (1 + 2.2 * t0f * t0f) * (1 - 0.12 * cf) * (clutch ? 0.8 : 1) * (hasTrait(c.p, 'flair') ? 1.08 : 1) * (nd < 2.5 ? 1 + (2.5 - nd) * 0.5 * (C.near > 1 ? 1.5 : 1) : 1); // rushed under pressure
  let best = -1; for (const op of opts) if (op.ev > best) best = op.ev;
  const pick = rng.weighted(opts, op => Math.exp((op.ev - best) / tau));
  st.throwIn = false;
  if (pick.k === 'shot') return shoot(st, s, o, c, pick.xg, false, false);
  if (pick.k === 'pass') return pass(st, s, o, c, pick);
  if (pick.k === 'carry') return carry(st, s, o, c, pick);
  if (pick.k === 'cross') return cross(st, s, o, c, false);
  return clear(st, s, o, c);
}

/** Opponents other than the nearest within 5 m of the ball. */
/** 6.3: how compact a side's block is, 0 (normal) to 1 (a full low block). */
const compact = s => clamp((sty(s).block - 1) / 0.85);
function C0near(st, o) { let n = -1; for (const q of o.onPitch) if (dist(q.x, q.y, st.bx, st.by) < 5) n++; return Math.max(0, n); }

function segDist(px, py, ax, ay, bx, by) {
  const vx = (bx - ax) * LX, vy = (by - ay) * LY, wx = (px - ax) * LX, wy = (py - ay) * LY;
  const L2 = vx * vx + vy * vy; const tt = L2 ? clamp((wx * vx + wy * vy) / L2, 0, 1) : 0;
  return hyp(wx - vx * tt, wy - vy * tt);
}

/** Opponent positions in metres and their defending quality, computed once per touch. */
function oppCtx(st, o, side) {
  const n = o.onPitch.length, C = st._ctx || (st._ctx = { ox: new Float64Array(16), oy: new Float64Array(16), od: new Float64Array(16), os: new Float64Array(16), og: new Uint8Array(16), dp: new Float64Array(16), q: [], pq: 1, near: 0, n: 0 });
  C.n = n; C.q = o.onPitch; C.near = 0; C.pq = 1; let pd = 99;
  C.sw = o._cpOn && st.pos && st.t - st.pos.t < 5 && st.pos.how !== 'restart' ? sty(o).cp : 0; // 6.3: being swarmed straight after winning it
  // A side sitting in a compact block (low press, defensive mentality) is better organised near its own goal.
  const blockK = (o.tactics.press === 'Low' ? 1.45 : o.tactics.press === 'High' ? 0.84 : 1) * (o.tactics.mentality === 'Defensive' ? 1.18 : 1) * sty(o).block, org = sty(o).org;
  for (let i = 0; i < n; i++) {
    const q = o.onPitch[i];
    const qd = dist(q.x, q.y, st.bx, st.by); if (qd < 5) C.near++;
    if (qd < pd && q.role !== 'GK') { pd = qd; C.pq = eff(st, q, 'def') / 62; }
    C.ox[i] = q.x * LX; C.oy[i] = q.y * LY; C.od[i] = eff(st, q, 'od') * org * (C.dp[i] = fl(side, q.x), C.dp[i] > 0.6 ? blockK : 1); C.os[i] = speed(st, q); C.og[i] = q.role === 'GK' ? 1 : 0; C.dp[i] = fl(side, q.x);
  }
  return C;
}

/** Few defenders left between the ball and goal (a break, an overload) makes the same spot worth far more. */
function outnum(C, dd) {
  let n = 0; for (let i = 0; i < C.n; i++) if (!C.og[i] && C.dp[i] > dd) n++;
  return 1 + 0.12 * Math.max(0, 5 - n) * clamp((dd - 0.35) / 0.3);
}

function addPass(st, opts, C, s, c, r, rd, ru, d, u, pas, lossW, style, transition, t, oppLine, through, nd) {
  const side = s.idx, tx = fl(side, rd), ty = fl(side, ru);
  const bx = st.bx * LX, by = st.by * LY, Tx = tx * LX, Ty = ty * LY;
  const vx = Tx - bx, vy = Ty - by, L2 = vx * vx + vy * vy, D = Math.sqrt(L2);
  if (D < 3 || D > (c.role === 'GK' ? 75 : 60)) return;
  const lofted = D > 30;
  let risk = 0, recv = 0, dr = 1e9, ri = -1;
  const tol = Math.min(3.4, 1.1 + D * 0.06);
  const tr = through ? hyp(r.x * LX - Tx, r.y * LY - Ty) / speed(st, r) : 0;
  for (let i = 0; i < C.n; i++) {
    const qx = C.ox[i], qy = C.oy[i];
    if (!(C.og[i] && C.dp[i] < 0.85)) {
      const wx = qx - bx, wy = qy - by, tt = (wx * vx + wy * vy) / L2;
      if (tt >= 0.08 && tt <= 1.05) { const ex = wx - vx * tt, ey = wy - vy * tt, dl2 = ex * ex + ey * ey; if (dl2 < tol * tol) risk += (1 - Math.sqrt(dl2) / tol) * 0.5 * C.od[i] * (lofted ? 0.35 : 1); }
    }
    const rx = qx - Tx, ry = qy - Ty, k2 = rx * rx + ry * ry;
    if (through) { const tq = Math.sqrt(k2) / C.os[i] + (C.og[i] ? 0.2 : 0.35); recv += 0.55 / (1 + Math.exp(-(tr - tq) * 1.7)); }
    else if (k2 < dr) { dr = k2; ri = i; }
  }
  if (through) recv = Math.min(0.85, recv);
  else {
    dr = Math.sqrt(dr);
    if (dr < 4) {
      recv = (4 - dr) / 4 * (lofted ? 0.42 : 0.3) * Math.pow(C.od[ri], 0.83) * (C.dp[ri] > rd && rd > 0.55 ? 1.6 : 1); // a defender goal-side of him can step in front
      // A long ball up to a man with a defender on him is a contest in the air and of strength.
      if (lofted && !C.og[ri]) { const dq = C.q[ri]; recv *= Math.pow((eff(st, dq, 'hea') + eff(st, dq, 'str')) / Math.max(60, eff(st, r, 'hea') + eff(st, r, 'str')), 1.5); }
      else if (!lofted) recv *= style.move; // team-mates moving off their markers into the gaps
    }
  }
  recv *= 2 - style.org; risk *= 2 - style.org; // a side that knows its patterns finds team-mates more easily
  const press = nd < 3.5 ? (3.5 - nd) / 3.5 * 0.13 * style.press * Math.pow(Math.max(0.5, C.pq) * 68 / Math.max(35, pas), 2) * (1 + 0.35 * (C.near - 1)) * (rd < d ? 0.6 : 1) * (1 + 0.8 * C.sw * clamp(1 + (63 - pas) / 20, 0.5, 1.8)) : 0; // 6.3: a rushed pass out of a counter-press, worse from a poor passer
  if (rd < d - 0.02) risk *= 0.6; // a ball back to a team-mate facing play: the lanes are behind the press
  const p = clamp((through ? 0.87 : 0.985) - D * Math.max(0.0014, 0.025 - pas * 0.00031) * (lofted ? 1.25 : 1) * (through ? 1.8 : 1) - risk - recv - press, through ? 0.003 : 0.04, 0.985); // a hopeless ball in behind (keeper and defenders there first) is not a 4% lottery for a tap-in
  const offside = !through && rd > Math.max(oppLine, d) + 0.006;
  const gain = rd - d;
  const space = through ? 0.6 : clamp((dr - 4) / 12);
  const marked = through ? 1 : 0.2 + 0.8 * clamp((dr - (ri >= 0 && C.dp[ri] > rd ? 0 : 1.5)) / 6); // a man on his back: he will have to hold it up
  let ev = p * threat(rd, ru) * marked * (1 + 0.4 * space * clamp((rd - 0.3) / 0.4)) * outnum(C, rd) - (1 - p) * lossW * (0.02 + 0.8 * threat(1 - rd, 1 - ru));
  if (offside) ev = ev * 0.05 - 0.01;
  if (D < 22) ev += style.short;
  if (lofted) ev += style.loft;
  if (gain > 0.15 && D > 25) ev += style.fwd * (gain - 0.1);
  if (transition && gain > 0.08) ev += 0.014 * gain * style.trans;
  if (style.wing && rd > 0.45 && (Math.abs(ru - 0.5) > 0.26 || r.role === 'WG' || r.role === 'WM' || r.role === 'WB')) ev += 0.003; // get it wide
  // Width: which channel the side looks to play into once it is in the opposition half.
  const flank = Math.abs(ru - 0.5) > 0.24, upField = rd > 0.45;
  if (t.width === 'Wide' && (WIDE.has(r.role) || flank && upField)) ev += flank && upField ? 0.0035 : 0.0012;
  if (t.width === 'Narrow') ev += upField && flank ? -0.0012 : 0;
  if (through && r.run === 'behind') ev += 0.004;
  if (c.run === 'drop' && (c.role === 'ST' || c.role === 'AM') && (through || rd > 0.78)) ev += 0.005; // drops off to feed the runners
  opts.push({ k: 'pass', r, tx, ty, D, p, lofted, through, offside, gain, ev });
}

/** Lose the ball: the opponent nearest the given spot picks it up. */
function turnover(st, o, x, y, how, by) {
  let w = by, wd = 99;
  if (!w) for (const q of o.onPitch) { const k = dist(q.x, q.y, x, y); if (k < wd) { wd = k; w = q; } }
  if (!w) return;
  w.x = x; w.y = y; st.bx = x; st.by = y;
  setPoss(st, o.idx, w, how);
}
/** A loose ball: whoever gets there first. */
function loose(st, x, y, how = 'loose') {
  x = clamp(x, 0.005, 0.995); y = clamp(y, 0.01, 0.99);
  let best = null, bt = 99;
  for (const s of st.sides) for (const q of s.onPitch) { const tq = dist(q.x, q.y, x, y) / speed(st, q) + st.rng.next() * 0.8; if (tq < bt) { bt = tq; best = q; } }
  if (!best) return;
  const dt = Math.min(3, bt);
  st.bx = x; st.by = y;
  if (!(best.side === st.poss && st.pos)) setPoss(st, best.side, best, how);
  st.car = best; best.x = x; best.y = y;
  st.t += dt; moveAll(st, dt); st.hooks.frame('loose', { r: best });
}

function pass(st, s, o, c, op) {
  const rng = st.rng, r = op.r;
  stat(st, c, 'passes');
  // On the break the ball is moved first time: a side that goes for it on the turnover (trans) does so quickest.
  const q = breakK(st, s), dt = 1.2 - 0.35 * q + op.D / (op.lofted ? 15 : 18) + rng.next() * sty(s).tempo * (1 - 0.4 * q) + 0.9 * gameState(st, s).protect; // and a side protecting a lead takes its time
  const from = { x: st.bx, y: st.by };
  if (op.lofted && op.gain > 0.25) st.pos.long = st.t;
  if (op.offside && rng.chance(0.85)) {
    st.t += dt * 0.6; st.car = null; st.bx = op.tx; st.by = op.ty; moveAll(st, dt * 0.6);
    st.hooks.frame('offside', { f: c, r, z: op.lofted ? 1 : 0 });
    return setRestart(st, 'fk', o.idx, op.tx, op.ty, 14, { offside: true, name: r.p.name });
  }
  if (rng.chance(op.p)) {
    stat(st, c, 'passOk'); if (op.gain > 0.1 && fl(s.idx, op.tx) > 0.5) stat(st, c, 'prog');
    st.car = null; st.t += dt; moveAll(st, dt);
    r.x = op.tx; r.y = op.ty; st.bx = op.tx; st.by = op.ty; st.car = r;
    st.pos.chain.push(c); if (st.pos.chain.length > 3) st.pos.chain.shift();
    st.last = { pl: c, t: st.t, through: op.through, cross: false };
    st.hooks.frame(op.through ? 'through' : 'pass', { f: c, r, z: op.lofted ? 1 : 0 });
    return;
  }
  // Failed: intercepted on the way, beaten to it, or simply too heavy.
  st.car = null;
  const side = s.idx;
  let ix = op.tx + rng.normal(0, 0.03), iy = op.ty + rng.normal(0, 0.05);
  let by = null, bd = 99;
  for (const q of o.onPitch) { const k = segDist(q.x, q.y, from.x, from.y, op.tx, op.ty); if (k < 3 && k < bd) { bd = k; by = q; } }
  if (by && rng.chance(0.75)) { ix = by.x; iy = by.y; if (rng.chance(0.35)) { stat(st, by, 'ints'); st.t += dt * 0.6; moveAll(st, dt * 0.6); st.bx = ix; st.by = iy; st.hooks.frame('intercept', { f: c, r: by, z: op.lofted ? 1 : 0 }); return loose(st, ix + rng.normal(0, 0.02), iy + rng.normal(0, 0.04)); } }
  else by = null;
  if (!by && (op.ty < 0.09 || op.ty > 0.91) && rng.chance(0.5)) iy = op.ty < 0.5 ? -0.01 : 1.01;
  if (!by && (iy < 0 || iy > 1)) {
    st.t += dt; st.bx = clamp(ix, 0, 1); st.by = iy < 0 ? 0 : 1; moveAll(st, dt);
    st.hooks.frame('out', { f: c, z: op.lofted ? 1 : 0 });
    return setRestart(st, 'throw', o.idx, st.bx, st.by, 12);
  }
  if (!by && fl(side, ix) > 1) {
    st.t += dt; st.bx = fl(side, 1.0); st.by = clamp(iy, 0.05, 0.95); moveAll(st, dt);
    st.hooks.frame('out', { f: c, z: op.lofted ? 1 : 0 });
    return setRestart(st, 'gk', o.idx, fl(o.idx, 0.05), 0.5, 18);
  }
  st.t += dt * 0.8; moveAll(st, dt * 0.8);
  if (by) { stat(st, by, 'ints'); st.bx = ix; st.by = iy; st.hooks.frame('intercept', { f: c, r: by, z: op.lofted ? 1 : 0, x: ix, y: iy }); turnover(st, o, ix, iy, 'int', by); return; }
  st.bx = clamp(ix, 0, 1); st.by = clamp(iy, 0, 1); st.hooks.frame('misplaced', { f: c, z: op.lofted ? 1 : 0 });
  loose(st, ix, iy);
}

/** How much of a fast break this is (0..1): only just after winning the ball, and as far as the style goes for it. */
function breakK(st, s) {
  const P = st.pos; if (!P || P.how === 'restart' || P.how === 'kickoff' || st.t - P.t > 9) return 0;
  return Math.max(clamp(sty(s).trans / 1.4), P.cpw ? clamp(P.cpw) : 0) * clamp((9 - (st.t - P.t)) / 4); // 6.2: a counter-press win is a full break
}
function carry(st, s, o, c, op) {
  const rng = st.rng, dt = op.len / (speed(st, c) * (0.6 + 0.15 * breakK(st, s))); // running with it at full tilt on the break
  if (op.block) {
    stat(st, c, 'drib');
    if (!rng.chance(op.pWin)) {
      const q = op.block; st.t += dt * 0.5; moveAll(st, dt * 0.5);
      return tackleWon(st, s, o, c, q);
    }
    stat(st, c, 'dribOk');
  }
  st.t += dt; c.x = op.tx; c.y = op.ty; st.bx = op.tx; st.by = op.ty; moveAll(st, dt);
  st.hooks.frame(op.block ? 'dribble' : 'carry', { f: c, r: op.block || null });
}

/** A defender gets close: a tackle, a foul, or the carrier keeps it. Returns true if the ball changed hands or play stopped. */
function challenge(st, s, o, c, q, d, u) {
  const rng = st.rng;
  const pT = clamp(0.28 + (eff(st, q, 'def') * 0.6 + eff(st, q, 'ant') * 0.2 + eff(st, q, 'str') * 0.2 - (eff(st, c, 'dri') * 0.45 + eff(st, c, 'com') * 0.2 + eff(st, c, 'str') * 0.2 + eff(st, c, 'pac') * 0.15)) / 50, 0.1, 0.62);
  if (rng.chance(pT * (q.yellow ? 0.92 : 1))) { st.t += 1; tackleWon(st, s, o, c, q); return true; } // a booked man stays on his feet
  // Beaten as the other side breaks: a cynical foul stops it, at the price of a booking.
  const bk = breakK(st, s);
  if (bk > 0.2 && d > 0.3 && d < 0.8 && !q.yellow && rng.chance(0.2 * bk * (hasTrait(q.p, 'hothead') ? 1.4 : 1))) { st.t += 1; foul(st, s, o, c, q, 'tactical', false); return true; }
  return false;
}
/** A foul by q (side o) on c (side s): the card, any injury to c, and the restart. */
function foul(st, s, o, c, q, kind, inBox) {
  const rng = st.rng, hot = hasTrait(q.p, 'hothead') ? 1.4 : 1;
  // How readily he books: the referee, the crowd leaning on him (the away side is booked a little more), the foul.
  const bias = st.neutral ? 1 : o.idx === 1 ? 1 + 0.1 * st.crowd : 1 - 0.07 * st.crowd;
  const pc = kind === 'tactical' ? 0.55 : (inBox ? 0.17 : kind === 'transition' ? 0.15 : 0.061); // engine 6.0: more ordinary fouls (real 21-23 a match), each a little less likely to be booked
  const card = rng.chance(Math.min(0.9, (q.yellow ? 0.5 : 1) * pc * st.ref * bias * hot)) ? (rng.chance(kind === 'tactical' ? 0.01 : 0.035 * hot) ? 'red' : 'yellow') : null;
  stat(st, q, 'fouls');
  st.hooks.frame('foul', { f: q, r: c });
  st.sides[o.idx].fouls++;
  if (card) st.hooks.card(o, q, card === 'red');
  // Hurt in the challenge: rare, much likelier from a red-card tackle, likelier for an injury-prone player.
  if (c.role !== 'GK' && rng.chance(0.0045 * (card === 'red' ? 12 : card ? 2 : 1) * (hasTrait(c.p, 'fragile') ? 1.8 : 1))) {
    st.injQ.push({ t: st.t + 2, side: s.idx, pid: c.p.id, how: card === 'red' ? 'bad foul' : 'foul' }); st.injQ.sort((a, b) => a.t - b.t);
  }
  if (inBox) return setRestart(st, 'pen', s.idx, fl(s.idx, 0.895), 0.5, 45, { fouled: c });
  return setRestart(st, 'fk', s.idx, c.x, c.y, card ? 35 : 16, { fouled: c });
}
function tackleWon(st, s, o, c, q) {
  const rng = st.rng, d = fl(s.idx, c.x), u = fl(s.idx, c.y);
  const transition = st.t - st.pos.t < 12 && d > 0.4;
  const inBox = d > 0.843 && Math.abs(u - 0.5) < 0.295;
  const pf = (q.yellow ? 0.45 : 1) * 0.32 * K_FOUL[PRESS[o.tactics.press]] * (1 + (64 - eff(st, q, 'def')) / 90) * (transition ? 1.3 : 1) * (inBox ? 0.07 : d > 0.66 ? 0.75 : 1)
    * (0.85 + 0.15 * st.ref) * (hasTrait(q.p, 'hothead') ? 1.35 : 1); // a strict referee blows for more
  if (rng.chance(pf)) return foul(st, s, o, c, q, transition ? 'transition' : 'normal', inBox);
  stat(st, q, 'tackles');
  st.hooks.frame('tackle', { f: q, r: c });
  const r = rng.next();
  if (r < 0.14) { st.car = null; setRestart(st, 'throw', s.idx, c.x, c.y < 0.5 ? 0 : 1, 12); return true; } // knocked out of play: their throw
  if (r < 0.42) { st.car = null; loose(st, c.x + (rng.next() - 0.5) * 0.06, c.y + (rng.next() - 0.5) * 0.1); return true; }
  turnover(st, o, c.x, c.y, 'tackle', q);
  return true;
}

function clear(st, s, o, c) {
  const rng = st.rng, side = s.idx;
  stat(st, c, 'clear');
  const d = fl(side, st.bx);
  const td = clamp(d + 0.3 + rng.next() * 0.25, 0, 0.95), tu = clamp(0.5 + rng.normal(0, 0.36), -0.05, 1.05);
  const tx = fl(side, td), ty = fl(side, tu), D = dist(st.bx, st.by, tx, ty), dt = 1 + D / 16;
  st.car = null; st.t += dt; moveAll(st, dt); st.bx = tx; st.by = clamp(ty, 0, 1);
  st.hooks.frame('clear', { f: c, z: 1 });
  if (tu < 0 || tu > 1) return setRestart(st, 'throw', o.idx, tx, ty < 0.5 ? 0 : 1, 12);
  aerialLoose(st, tx, ty);
}
/** A high ball dropping: the nearest player from each side contest it. */
function aerialLoose(st, x, y) {
  const near = st.sides.map(s => s.onPitch.filter(q => q.role !== 'GK').map(q => [q, dist(q.x, q.y, x, y)]).sort((a, b) => a[1] - b[1])[0]).filter(Boolean);
  if (!near.length) return loose(st, x, y);
  const pow = ([q, dd]) => (eff(st, q, 'hea') * 0.5 + eff(st, q, 'str') * 0.3 + eff(st, q, 'ant') * 0.2) * airW(q) / (1 + dd / 6);
  const w = near.length === 1 ? near[0] : st.rng.chance(pow(near[0]) / (pow(near[0]) + pow(near[1]))) ? near[0] : near[1];
  stat(st, w[0], 'aer');
  const q = w[0]; q.x = x; q.y = y; st.bx = x; st.by = y;
  if (q.side === st.poss && st.pos) st.car = q; else setPoss(st, q.side, q, 'loose');
  st.t += 1; moveAll(st, 1);
  st.hooks.frame('header', { r: q });
}

function cross(st, s, o, c, corner) {
  const rng = st.rng, side = s.idx;
  stat(st, c, 'crosses');
  // Aim for a team-mate attacking the box (a corner is aimed at the six-yard line and penalty spot).
  const box = s.onPitch.filter(q => q !== c && q.role !== 'GK' && fl(side, q.x) > 0.78 && Math.abs(fl(side, q.y) - 0.5) < 0.26);
  const aim = box.length ? rng.weighted(box, q => Math.pow(eff(st, q, 'hea') / 60, 2) * airW(q) * (fl(side, q.x) > 0.86 ? 1.4 : 1)) : null; // the taker looks for his best header of the ball
  const td = clamp(aim ? fl(side, aim.x) + 0.015 : 0.9, 0.84, 0.955), tu = clamp(aim ? fl(side, aim.y) + rng.normal(0, 0.03) : 0.5 + rng.normal(0, 0.08), 0.3, 0.7);
  const tx = fl(side, td), ty = fl(side, tu), dt = 1.6 + dist(st.bx, st.by, tx, ty) / 20;
  st.car = null; st.t += dt; moveAll(st, dt);
  const R = corner ? 5 : 4;
  const inA = s.onPitch.filter(q => q !== c && q.role !== 'GK' && dist(q.x, q.y, tx, ty) < R);
  const inD = o.onPitch.filter(q => q.role !== 'GK' && dist(q.x, q.y, tx, ty) < R + 1);
  const gk = keeper(o);
  const W = corner ? 0 : sty(s).wing * clamp(eff(st, c, 'pas') / 65, 0.6, 1.4); // 6.2: wingers holding the touchline cross with time; their full-backs are drawn wide; 6.3: only as good as the delivery
  const quality = clamp(0.25 + eff(st, c, 'pas') / 200 + (corner ? 0.1 : 0) + 0.06 * W, 0.2, 0.85);
  st.bx = tx; st.by = ty;
  if (!rng.chance(quality) || !inA.length) {
    st.hooks.frame('cross', { f: c, z: 1, bad: true });
    if (rng.chance(0.3)) { st.bx = fl(side, 1); st.by = ty; return setRestart(st, 'gk', o.idx, fl(o.idx, 0.05), 0.5, 16); }
    return aerialLoose(st, fl(side, 0.72 + rng.next() * 0.1), fl(side, 0.5 + rng.normal(0, 0.2)));
  }
  if (gk && rng.chance((td > 0.92 ? 0.3 : 0.12) * gkEff(st, gk) / 62)) {
    st.hooks.frame('claim', { f: c, r: gk, z: 1 }); gk.x = tx; gk.y = ty;
    setPoss(st, o.idx, gk, 'gk'); return;
  }
  const air = (q, def) => (def ? eff(st, q, 'hea') * 0.5 + eff(st, q, 'str') * 0.25 + eff(st, q, 'ant') * 0.25 : eff(st, q, 'hea') * 0.6 + eff(st, q, 'str') * 0.25 + eff(st, q, 'ant') * 0.15) * airW(q);
  const A = inA.reduce((t, q) => t + air(q, false), 0), D = inD.reduce((t, q) => t + air(q, true), 0) * 1.25 * (1 - Math.min(0.25, 0.1 * W) * (1 - 0.6 * compact(o))); // 6.3: a low block keeps its numbers in the box
  st.last = { pl: c, t: st.t, cross: true };
  if (rng.chance(A / (A + D + 1e-6))) {
    const h = rng.weighted(inA, q => air(q, false));
    stat(st, h, 'aer');
    h.x = tx; h.y = ty; st.car = h;
    st.hooks.frame('cross', { f: c, r: h, z: 1 });
    const x = shotXg(st, side, h, td, tu, true) * (inD.length ? 0.8 : 1);
    if (rng.chance(0.75)) return shoot(st, s, o, h, x, true, false);
    // A knock-down: the ball drops loose in the box.
    return loose(st, fl(side, td - 0.04 - rng.next() * 0.06), fl(side, tu + rng.normal(0, 0.08)));
  }
  const w = inD.length ? rng.weighted(inD, q => air(q, true)) : null;
  if (w) { stat(st, w, 'clear'); stat(st, w, 'aer'); }
  st.hooks.frame('cross', { f: c, r: w, z: 1, def: true });
  if (rng.chance(0.38)) { st.bx = fl(side, 1); st.by = ty < 0.5 ? 0.02 : 0.98; return setRestart(st, 'corner', side, st.bx, st.by, 25); }
  aerialLoose(st, fl(side, 0.66 + rng.next() * 0.12), fl(side, 0.5 + rng.normal(0, 0.22)));
}

/** Chance quality of the shot he is about to take: the spot, then who is in the way. */
function shotXg(st, side, c, d, u, header) {
  let x = xgAt(d, u);
  const o = st.sides[1 - side], gx = fl(side, 1), gy = 0.5;
  let close = 0, lane = 0, between = 0, tight = 0;
  for (const q of o.onPitch) {
    if (q.role === 'GK') continue;
    const k = dist(q.x, q.y, c.x, c.y); if (k < 1) tight++; else if (k < 2.2) close++;
    if (fl(side, q.x) > d) { between++; if (segDist(q.x, q.y, c.x, c.y, gx, gy) < 1.5) lane++; }
  }
  x *= Math.pow(TUNE.tight, Math.min(2, tight)) * Math.pow(TUNE.close, Math.min(2, close)) * Math.pow(0.86, Math.min(4, lane)); // bodies in the way: a packed box blocks shots
  if (!between && d > 0.78 && !header) x *= 1.3; // clean through on goal
  if (header) x *= 0.55;
  st._xgCtx = { tight, close, lane }; // read by shoot() (pressure on the finish) and the developer trace
  return clamp(x, 0.01, 0.85);
}

function shoot(st, s, o, c, xg, header, pen) {
  const rng = st.rng, side = s.idx, d = fl(side, c.x), u = fl(side, c.y);
  const gk = keeper(o), gkR = gkEff(st, gk);
  // Execution: finishing (heading for a header), with composure counting for more when he is crowded or on a penalty.
  const pressed = st._xgCtx ? st._xgCtx.tight + st._xgCtx.close : 0, cw = pen ? 0.45 : clamp(0.15 + 0.1 * pressed, 0.15, 0.4);
  const tech = header ? eff(st, c, 'hea') * 0.65 + eff(st, c, 'fin') * 0.35 : eff(st, c, 'fin');
  const fin = tech * (1 - cw) + eff(st, c, 'com') * cw;
  const cl = !pen && hasTrait(c.p, 'clutch') && st.t > 4200 && Math.abs(s.goals - o.goals) <= 1 ? 1.1 : 1; // 6.3: a big-moment player keeps his head in front of goal late in a close game
  const f = clamp(0.95 * Math.pow(fin / 62, 0.9) * Math.pow(66 / Math.max(15, gkR), 0.9) * cl, 0.6, 1.5);
  const pg = Math.min(0.95, xg * f), goal = rng.chance(pg);
  // On target: better chances and better finishers hit the target more; headers and snatched shots less.
  const pOT = clamp(TUNE.ot + 0.8 * pg + (fin - 62) / 250 - (header ? 0.05 : 0) - 0.03 * pressed, 0.12, 0.97);
  const onT = goal || rng.chance((pOT - pg) / (1 - pg));
  let lane = 0; for (const q of o.onPitch) if (q.role !== 'GK' && (fl(side, q.x) > d && segDist(q.x, q.y, c.x, c.y, fl(side, 1), 0.5) < 1.4 || dist(q.x, q.y, c.x, c.y) < 1.2)) lane++;
  const type = goal ? 'goal' : onT ? 'save' : !pen && rng.chance(Math.min(0.65, 0.12 + 0.2 * lane)) ? 'block' : 'miss';
  const kp = st.last && st.last.pl !== c && st.t - st.last.t < 6 && st.last.pl.side === side && !pen ? st.last.pl : null;
  const atype = pen ? 'setpiece' : atypeNow(st);
  st.pos.shot = true;
  // Where the ball goes: goal mouth position (metres from the centre) and height (metres).
  const off = type === 'miss' ? (rng.chance(0.4) ? rng.next() * 3.4 * (rng.chance(0.5) ? 1 : -1) : (3.9 + rng.next() * 3) * (rng.chance(0.5) ? 1 : -1)) : (rng.next() - 0.5) * 6.6;
  const hgt = type === 'miss' && Math.abs(off) < 3.66 ? 2.6 + rng.next() * 2 : rng.next() * 2.2;
  const post = type === 'miss' && rng.chance(0.05);
  const ev = {
    t: st.t, type, side, atype, xg: +xg.toFixed(3), pid: c.p.id, name: c.p.name, pen, header,
    x: +u.toFixed(3), y: +d.toFixed(3), big: +xg.toFixed(3) >= 0.3, lane: chan(st.pos?.ext != null && Math.abs(st.pos.ext - 0.5) > Math.abs(u - 0.5) ? st.pos.ext : u),
    // Woodwork: a shot heading over between the posts comes back off the bar, one heading wide off a post.
    gm: post ? (Math.abs(off) < 3.66 ? [+Math.max(-3.3, Math.min(3.3, off)).toFixed(2), 2.44] : [+(Math.sign(off || 1) * 3.66).toFixed(2), 1.4]) : [+off.toFixed(2), +hgt.toFixed(2)],
    how: type === 'miss' ? (post ? (Math.abs(off) < 3.66 ? 'bar' : 'post') : Math.abs(off) < 3.66 ? 'over' : 'wide') : null,
  };
  if (kp) { ev.kp = kp.p.id; ev.kpCross = !!st.last.cross; ev.through = !!st.last.through; }
  const blocker = type === 'block' ? o.onPitch.filter(q => q.role !== 'GK').sort((a, b) => dist(a.x, a.y, c.x, c.y) - dist(b.x, b.y, c.x, c.y))[0] : null;
  if (blocker) { ev.pid2 = blocker.p.id; ev.blocker = blocker.p.name; }
  if (type === 'save' && gk) { ev.gk = gk.p.name; ev.gkId = gk.p.id; }
  const assist = goal && kp ? kp : null;
  if (assist) { ev.pid2 = assist.p.id; ev.name2 = assist.p.name; }
  st.hooks.shot(s, o, ev, c, kp, blocker, gk);
  if (st.trace) st.trace.push({ id: ev.id, xg, f, fin, gk: gkR, p: Math.min(0.95, xg * f), header, pen, ...(st._xgCtx || { tight: 0, close: 0, lane: 0 }) });
  const dt = 1.2;
  st.car = null; st.t += dt;
  const gx = fl(side, type === 'block' ? clamp(d + 0.03, 0, 1) : 1.0), gy = type === 'block' ? c.y : 0.5 + (side === 0 ? 1 : -1) * +(post ? Math.sign(off || 1) * 3.66 : off).toFixed(2) / LY; // ball placement unchanged by the bar/post presentation
  st.bx = gx; st.by = type === 'block' && blocker ? blocker.y : gy;
  moveAll(st, dt * 0.5);
  st.hooks.frame('shot', { f: c, r: blocker || gk || null, z: ev.gm[1] > 0.6 ? 1 : 0, shot: ev, ev: ev.id });
  if (goal) { setRestart(st, 'kickoff', o.idx, 0.5, 0.5, 50); return; }
  if (type === 'save') {
    const r = rng.next();
    if (r < 0.52 && gk) { gk.x = fl(o.idx, 0.03); gk.y = 0.5; setPoss(st, o.idx, gk, 'gk'); st.t += 3; return; }
    if (r < 0.88) return setRestart(st, 'corner', side, fl(side, 1), rng.chance(0.5) ? 0.01 : 0.99, 25);
    return loose(st, fl(side, 0.9 + rng.next() * 0.05), 0.5 + rng.normal(0, 0.12));
  }
  if (type === 'block') {
    if (rng.chance(0.5)) return setRestart(st, 'corner', side, fl(side, 1), rng.chance(0.5) ? 0.01 : 0.99, 25);
    return loose(st, fl(side, d - 0.04 - rng.next() * 0.08), c.y + rng.normal(0, 0.08));
  }
  if (rng.chance(0.08)) return setRestart(st, 'corner', side, fl(side, 1), rng.chance(0.5) ? 0.01 : 0.99, 25); // deflected behind
  return setRestart(st, 'gk', o.idx, fl(o.idx, 0.05), 0.5, 20);
}

// ---------- restarts ----------
/** A ball into the box from a set piece: the best in the air go up, two stay back; the defenders pick them up. */
function setPieceShape(st, s, o, taker) {
  const side = s.idx, rng = st.rng, air = q => (eff(st, q, 'hea') * 0.6 + eff(st, q, 'str') * 0.4) * airW(q);
  const field = s.onPitch.filter(q => q !== taker && q.role !== 'GK').sort((a, b) => air(b) - air(a));
  const up = field.slice(0, Math.max(0, field.length - 2)).slice(0, 6);
  for (const q of s.onPitch) q.spT = -1; for (const q of o.onPitch) q.spT = st.t + 7;
  up.forEach((q, i) => { q.spT = st.t + 7; q.x = fl(side, 0.87 + rng.next() * 0.08); q.y = fl(side, 0.36 + (i + 0.5) / up.length * 0.28 + rng.normal(0, 0.015)); });
  const back = field.slice(up.length); back.forEach((q, i) => { q.x = fl(side, 0.5 + i * 0.06); q.y = fl(side, 0.35 + i * 0.3); });
  const defs = o.onPitch.filter(q => q.role !== 'GK').sort((a, b) => fl(side, b.x) - fl(side, a.x));
  defs.forEach((q, i) => {
    const m = up[i];
    if (m) { q.x = fl(side, Math.min(0.97, fl(side, m.x) + 0.015)); q.y = m.y + (0.5 - m.y) * 0.05; }
    else if (i < up.length + 2) { q.x = fl(side, 0.9 + rng.next() * 0.04); q.y = fl(side, 0.42 + rng.next() * 0.16); }
    else { q.x = fl(side, 0.72); q.y = fl(side, 0.3 + rng.next() * 0.4); }
  });
}
function setRestart(st, type, side, x, y, dead, extra = {}) {
  endPoss(st);
  st.pos = null; st.car = null;
  st.restart = { type, side, x, y, dead, ...extra };
}
function restart(st) {
  const R = st.restart, rng = st.rng; st.restart = null;
  st.t += R.dead * (0.75 + rng.next() * 0.5);
  st.live = false;
  const s = st.sides[R.side], o = st.sides[1 - R.side], side = s.idx;
  if (R.type === 'kickoff') { kickoffShape(st, side); st.live = true; st.hooks.frame('kickoff', { cut: true }); return; }
  st.bx = clamp(R.x, 0, 1); st.by = clamp(R.y, 0, 1);
  moveAll(st, 6);
  // Opponents give ten yards; at a goal kick they leave the box.
  for (const q of o.onPitch) {
    if (R.type === 'gk') { const dq = fl(side, q.x); if (dq < 0.17) q.x = fl(side, 0.17); }
    const k = dist(q.x, q.y, st.bx, st.by); if (k < 9 && R.type !== 'pen') { const f = 9 / Math.max(0.5, k); q.x = st.bx + (q.x - st.bx) * f; q.y = clamp(st.by + (q.y - st.by) * f, 0.01, 0.99); }
  }
  let taker;
  const by = (f, pool = s.onPitch.filter(q => q.role !== 'GK')) => pool.slice().sort((a, b) => f(b) - f(a))[0];
  if (R.type === 'gk') taker = keeper(s) || by(q => -fl(side, q.x));
  else if (R.type === 'corner' || R.type === 'fk') taker = by(q => eff(st, q, 'pas') * (WIDE.has(q.role) || q.role === 'AM' || q.role === 'CM' ? 1.05 : 0.9));
  else if (R.type === 'pen') taker = by(q => eff(st, q, 'fin') * 0.6 + eff(st, q, 'com') * 0.4);
  else taker = by(q => -dist(q.x, q.y, st.bx, st.by));
  if (!taker) taker = s.onPitch[0];
  if (!taker) return;
  taker.x = st.bx; taker.y = st.by;
  setPoss(st, side, taker, 'restart');
  st.live = true;
  st.hooks.frame('restart', { cut: true, kind: R.type, f: taker, off: R.offside ? R.name : null });
  if (R.type === 'corner' || R.type === 'fk' && fl(side, st.bx) > 0.62) setPieceShape(st, s, o, taker);
  if (R.type === 'corner') { st.spUntil = st.t + 10; s.corners++; st.hooks.corner(s, fl(side, st.by) < 0.5 ? 'left' : 'right'); return cross(st, s, o, taker, true); }
  if (R.type === 'pen') { st.spUntil = st.t + 3; st._xgCtx = { tight: 0, close: 0, lane: 0 }; return shoot(st, s, o, taker, 0.76, false, true); }
  if (R.type === 'fk') {
    const d = fl(side, st.bx), u = fl(side, st.by), D = (1 - d) * LX;
    if (d > 0.66 && D < 34 && Math.abs(u - 0.5) < 0.3) {
      st.spUntil = st.t + 10;
      if (rng.chance(0.38)) { st._xgCtx = { tight: 0, close: 0, lane: 1 }; return shoot(st, s, o, taker, clamp(xgAt(d, u) * 0.75, 0.02, 0.12), false, false); } // the wall
      return cross(st, s, o, taker, true);
    }
    if (d > 0.62) { st.spUntil = st.t + 10; return cross(st, s, o, taker, true); }
  }
  if (R.type === 'throw') st.throwIn = true;
}
