// Match engine: the ball-by-ball model in sim.js plays every touch; this module keeps score, statistics,
// substitutions, tactical changes, the automated managers and five-minute bookkeeping (18 segments).
// Pure logic, no DOM. Same seed + same decisions => same match.
// With cfg.record the engine also keeps frames (every player's position and the ball after each touch)
// for the live view, which replays exactly what was simulated.
import { RNG } from './rng.js';
import { FORMATIONS, roleRating, familiarity, conditionMult, hasTrait } from './player.js';
import { teamRatings, matchup, fatigueDrain, projectXg, ATTACK_TYPES, runOf } from './tactics.js';
import { inMatchPolicy, bestBench } from './ai.js';
import { momentumBars, laneShares } from './momentum.js';
import { play, kickoffShape, refreshCond, ensureSlots, levelOf } from './sim.js';

export const SEGMENTS = 18;
/** Match engine version: bumped whenever a change is meant to move results (see docs/ENGINE.md). */
export const ENGINE_VERSION = '6.3';
const HOME_K = 1.016; // home crowd: a small lift to every home player's effective attributes (scaled by the crowd, below)
const TYPICAL_CROWD = [40000, 19000, 11000, 6500]; // a typical ground in each division
const BIG_CHANCE = 0.3; // xG at or above this counts as a big chance

/** A player on the pitch. Every field exists from the start so the hot loops see one object shape. */
const mkPl = (p, role, slotI, slot, run) => ({ p, role, fit: p.fitness, load: 0, yellow: false, slotI, slot, run, side: 0, h: 0, day: 1, cond: 1, e: null, x: 0.5, y: 0.5, tx: null, ty: 0, tk: 1, _fam: 1, _famR: null, pr: false, mk: null, spT: -1 });

function mkSide(cfg, idx) {
  const byId = new Map(cfg.players.map(p => [p.id, p]));
  const roles = FORMATIONS[cfg.tactics.formation];
  const runs = cfg.tactics.runs || [];
  const onPitch = cfg.xi.map((id, i) => { const p = byId.get(id); if (!p) return null; return mkPl(p, roles[i][0], i, [roles[i][1], roles[i][2]], runs[i] || null); }).filter(Boolean);
  const ps = new Map();
  for (const s of onPitch) ps.set(s.p.id, newPS(s.p, s.role, 0));
  return {
    idx, club: cfg.club, tactics: { ...cfg.tactics }, startTactics: { ...cfg.tactics }, auto: cfg.auto || { subs: true, tactics: true },
    onPitch, bench: (cfg.subs || []).map(id => byId.get(id)).filter(Boolean), usedBench: new Set(), subsUsed: 0,
    goals: 0, shots: 0, onTarget: 0, xg: 0, possSum: 0, corners: 0, fouls: 0, yellows: 0, reds: 0, saves: 0,
    byType: Object.fromEntries(ATTACK_TYPES.map(t => [t, { shots: 0, xg: 0, goals: 0 }])),
    ps, fatigueSpent: 0, pressFatigue: 0, _form: cfg.tactics.formation, pendingInj: [], conf: 0, confT: 0,
  };
}
const newPS = (p, role, minIn) => ({ id: p.id, name: p.name, pos: p.pos, role, goals: 0, assists: 0, shots: 0, onT: 0, saves: 0, in: minIn, out: null, yellow: 0, red: false, injured: false, conceded: 0, startFit: p.fitness, endFit: p.fitness, keyPasses: 0, tackles: 0,
  passes: 0, passOk: 0, prog: 0, drib: 0, dribOk: 0, ints: 0, clear: 0, blocks: 0, aer: 0, crosses: 0, fouls: 0 });

export function createMatch(cfg) {
  const st = {
    rng: new RNG(cfg.seed), form: new RNG(`${cfg.seed}|form`), seq: 0, seg: 0, minute: 0, done: false, neutral: !!cfg.neutral, events: [], log: [], userActions: [],
    t: 0, half: 1, homeK: HOME_K, ref: 1, crowd: 1, possT: [0, 0], segX: [0, 0], segS: [0, 0], injQ: [], spUntil: -1, live: true, roster: 0,
    record: !!cfg.record, rec: [], deltas: [], recIds: null, _rosterV: -1,
    // ball-by-ball state (sim.js); declared here so the object keeps one shape
    sides: null, hooks: null, pre: null, bx: 0.5, by: 0.5, poss: 0, car: null, pos: null, restart: null, last: null, throwIn: false, _ctx: null, nPoss: null, nMove: 0, dbg: null, lvl: 1, _xgCtx: null,
  };
  st.hooks = hooks(st);
  st.sides = [mkSide(cfg.home, 0), mkSide(cfg.away, 1)];
  st.lvl = levelOf([cfg.home.club?.division, cfg.away.club?.division]); // competition level (see sim.js)
  // The referee: how readily he gives fouls and cards (0.7 lenient .. 1.4 strict), fixed for the match.
  st.ref = refereeOf(cfg.seed);
  // The crowd: a bigger ground (for its division) lifts the home side more and leans on the referee more.
  // cfg.fill: how full the ground is expected to be (a winning side draws bigger crowds; see finance.js); 0.77 typical.
  const hc = cfg.home.club; st.crowd = st.neutral ? 0 : Math.max(0.75, Math.min(1.3, Math.sqrt((hc?.capacity || TYPICAL_CROWD[hc?.division ?? 1]) * (cfg.fill ?? 0.77) / (TYPICAL_CROWD[hc?.division ?? 1] * 0.77))));
  st.homeK = 1 + (HOME_K - 1) * st.crowd;
  for (const s of st.sides) { for (const pl of s.onPitch) initPl(st, s, pl); ensureSlots(s); }
  st.pre = st.sides.map(s => ratingsOf(st, s));
  for (const s of st.sides) s.edgeR = [st.pre[s.idx], st.pre[1 - s.idx]]; // the style match-ups (sim.js sty)
  push(st, { t: 0, min: 0, type: 'kickoff' });
  kickoffShape(st, 0); st.hooks.frame('kickoff', { cut: true });
  scheduleInjuries(st);
  return st;
}

/** The referee for a match (0.7 lenient .. 1.4 strict): fixed by the fixture, so it can be named before kick-off. */
export const refereeOf = seed => Math.max(0.7, Math.min(1.4, Math.exp(new RNG(`${seed}|ref`).normal(0, 0.17))));
export const refereeLabel = r => (r >= 1.12 ? 'strict, quick to book' : r <= 0.9 ? 'lenient, lets the game flow' : 'average');

/** A side's confidence now (-1..1): set by goals, fading with a half-life of about seven minutes. */
export const confNow = (st, s) => (s.conf ? s.conf * Math.pow(0.5, (st.t - s.confT) / 420) : 0);

/** Record an event with a sequential id. */
function push(st, e) { e.id = ++st.seq; st.events.push(e); return e; }

const ratingsOf = (st, s) => teamRatings(s.onPitch, s.idx === 0 && !st.neutral);
/** The model's projected xG per 90 [for, against] for a side as things stand (no randomness). */
function projNow(st, s) {
  const o = st.sides[1 - s.idx], Rs = ratingsOf(st, s), Ro = ratingsOf(st, o);
  return [+projectXg(Rs, s.tactics, Ro, o.tactics).xg.toFixed(2), +projectXg(Ro, o.tactics, Rs, s.tactics).xg.toFixed(2)];
}

const SEG_S = 300, HALF_S = 2700, FULL_S = 5400;
const minOf = (st, t) => Math.min(st.half === 1 ? 45 : 90, Math.floor(t / 60) + 1);

/** Hooks the ball-by-ball model calls: they keep the statistics and the event log. */
function hooks(st) {
  return {
    event: e => { e.min = minOf(st, e.t); push(st, e); },
    corner: (s, lane) => push(st, { t: st.t, min: minOf(st, st.t), type: 'corner', side: s.idx, quiet: true, lane }),
    card: (s, pl, red) => {
      const ps = s.ps.get(pl.p.id), min = minOf(st, st.t);
      if (red || pl.yellow) {
        ps.red = true; ps.out = min; s.reds++;
        if (!red) { ps.yellow++; s.yellows++; }
        push(st, { t: st.t, min, type: 'red', side: s.idx, pid: pl.p.id, name: pl.p.name, second: !red });
        s.onPitch = s.onPitch.filter(x => x !== pl); st.roster++;
        if (pl.role === 'GK') replaceKeeper(st, s, min);
      } else {
        pl.yellow = true; ps.yellow++; s.yellows++;
        push(st, { t: st.t, min, type: 'yellow', side: s.idx, pid: pl.p.id, name: pl.p.name });
      }
    },
    shot: (atk, def, ev, c, kp, blocker, gk) => {
      ev.min = minOf(st, ev.t);
      const ps = atk.ps.get(c.p.id), seg = Math.min(SEGMENTS - 1, Math.floor(ev.t / SEG_S));
      atk.shots++; atk.xg += ev.xg; atk.byType[ev.atype].shots++; atk.byType[ev.atype].xg += ev.xg; ps.shots++;
      st.segX[atk.idx] += ev.xg; st.segS[atk.idx]++; void seg;
      if (kp) atk.ps.get(kp.p.id).keyPasses++;
      if (ev.type === 'goal') {
        atk.goals++; atk.onTarget++; atk.byType[ev.atype].goals++; ps.goals++; ps.onT++;
        for (const d of def.onPitch) def.ps.get(d.p.id).conceded++;
        if (ev.pid2) atk.ps.get(ev.pid2).assists++;
        ev.score = [st.sides[0].goals, st.sides[1].goals];
        // Confidence: a goal lifts the scorers and knocks the side that conceded (a leader on the pitch halves the knock).
        const late = ev.t > 4200 ? 1.3 : 1;
        atk.conf = Math.min(1, confNow(st, atk) + 0.45); atk.confT = ev.t;
        def.conf = Math.max(-1, confNow(st, def) - 0.45 * late * (def.onPitch.some(x => hasTrait(x.p, 'leader')) ? 0.5 : 1)); def.confT = ev.t;
      } else if (ev.type === 'save') {
        atk.onTarget++; ps.onT++; def.saves++; if (gk) def.ps.get(gk.p.id).saves++;
      } else if (ev.type === 'block' && blocker) def.ps.get(blocker.p.id).blocks = (def.ps.get(blocker.p.id).blocks || 0) + 1;
      push(st, ev);
    },
    frame: (k, info) => { if (st.record) recFrame(st, k, info); },
  };
}

/** One recorded moment for the live view: where everyone and the ball are, and what just happened. */
function recFrame(st, k, info) {
  if (st._rosterV !== st.roster) { st._rosterV = st.roster; st.recIds = st.sides.flatMap(s => s.onPitch.map(pl => [s.idx, pl.p.id])); }
  const P = new Float32Array(st.recIds.length * 2); let i = 0;
  for (const s of st.sides) for (const pl of s.onPitch) { P[i++] = pl.x; P[i++] = pl.y; }
  const f = { t: +st.t.toFixed(2), k, x: st.bx, y: st.by, z: info.z || 0, c: st.car ? st.car.p.id : null, poss: st.poss, P, ids: st.recIds, s: st.deltas };
  st.deltas = [];
  if (info.f) f.a = info.f.p.id;
  if (info.r) f.b = info.r.p.id;
  if (info.cut) f.cut = true;
  if (info.kind) f.kind = info.kind;
  if (info.bad) f.bad = true;
  if (info.def) f.def = true;
  if (info.off) f.off = info.off;
  if (info.ev) f.ev = info.ev;
  st.rec.push(f);
}

const hashId = id => { let h = 7; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 1000; return h / 37; };
/** Prepare a player entry for the ball-by-ball model (position, form on the day, condition). */
function initPl(st, s, pl, from) {
  pl.side = s.idx; pl.h = hashId(pl.p.id);
  const sd = hasTrait(pl.p, 'consistent') ? 0.5 : hasTrait(pl.p, 'erratic') ? 1.9 : 1; // erratic players: a wider spread of days, same average
  pl.day = Math.max(0.8, Math.min(1.2, 1 + st.form.normal(0, 0.045 * sd)));
  refreshCond(pl);
  if (from) { pl.x = from.x; pl.y = from.y; pl.slotI = from.slotI; pl.slot = from.slot; }
}

/** Run the match until match-time `until` (seconds), stopping at segment boundaries for the bookkeeping. */
export function advance(st, until) {
  while (!st.done && st.t < until) {
    const t0 = st.t, live = !st.restart, side0 = st.poss;
    play(st);
    if (live) st.possT[side0] += st.t - t0;
    st.minute = Math.min(st.half === 1 ? 45 : 90, Math.floor(st.t / 60));
    // Injuries scheduled for this segment
    while (st.injQ.length && st.injQ[0].t <= st.t) {
      const q = st.injQ.shift(), s = st.sides[q.side], pl = s.onPitch.find(x => x.p.id === q.pid);
      if (!pl) continue;
      const min = minOf(st, st.t), ps = s.ps.get(pl.p.id); ps.injured = true; if (q.how) ps.injHow = q.how;
      push(st, { t: st.t, min, type: 'injury', side: s.idx, pid: pl.p.id, name: pl.p.name, how: q.how || null });
      const inP = s.subsUsed < 5 ? bestBench(s, pl.role) : null;
      if (st.car === pl) st.car = null;
      // A manager who makes his own changes picks the replacement: the spot stays open (ten men) until he does,
      // or until the next phase starts, when the assistant fills it. Keepers, and anyone hurt in the last phase
      // (nothing you choose could still take effect), are replaced straight away.
      if (inP && !s.auto.subs && pl.role !== 'GK' && st.seg < SEGMENTS - 1) { ps.out = min; ps.endFit = pl.fit; s.onPitch = s.onPitch.filter(x => x !== pl); st.roster++; s.pendingInj.push({ id: pl.p.id, name: pl.p.name, role: pl.role, slotI: pl.slotI, slot: pl.slot, run: pl.run, x: pl.x, y: pl.y }); }
      else if (inP) doSub(st, s, pl.p.id, inP.id, min, pl.role, 'injury', false);
      else { ps.out = min; s.onPitch = s.onPitch.filter(x => x !== pl); st.roster++; if (pl.role === 'GK') replaceKeeper(st, s, min); }
      if (!st.car && !st.restart) st.restart = { type: 'fk', side: st.poss, x: st.bx, y: st.by, dead: 40 };
    }
    while (!st.done && st.t >= (st.seg + 1) * SEG_S) endSegment(st);
  }
}

/** Advance one 5-minute segment. Returns events generated in it. */
export function step(st) {
  if (st.done) return [];
  const base = st.seg * 5;
  for (const s of st.sides) while (s.pendingInj.length) { const q = s.pendingInj.shift(), inP = s.subsUsed < 5 ? bestBench(s, q.role) : null; if (inP) fillInjured(st, s, q, inP, false); }
  advance(st, (st.seg + 1) * SEG_S);
  return st.events.filter(e => e.min > base && e.min <= st.minute || (st.done && e.type === 'ft'));
}

function endSegment(st) {
  const [A, B] = st.sides, dt = SEG_S;
  // Fatigue over the segment
  for (const s of [A, B]) {
    for (const pl of s.onPitch) {
      const rf = pl.run ? runOf(pl.role, pl.run)?.fat ?? 1 : 1;
      const d = fatigueDrain(pl.p, pl.role, s.tactics) * rf * (hasTrait(pl.p, 'tireless') ? 0.85 : 1);
      const dMed = fatigueDrain(pl.p, pl.role, { ...s.tactics, press: 'Medium' }) * rf * (hasTrait(pl.p, 'tireless') ? 0.85 : 1);
      pl.fit = Math.max(20, pl.fit - d); pl.load += dMed; refreshCond(pl); // load: what this match has taken out of him (a substitute starts fresh); a high press costs through fitness, not twice
      s.fatigueSpent += d; s.pressFatigue += d - dMed;
    }
  }
  const pt = st.possT, tot = pt[0] + pt[1], poss = tot > 0 ? pt[0] / tot : 0.5;
  A.possSum += poss; B.possSum += 1 - poss;
  const RA = ratingsOf(st, A), RB = ratingsOf(st, B);
  st.seg++; st.minute = st.seg * 5;
  st.log.push({
    seg: st.seg, poss, xg: st.segX.map(v => +v.toFixed(3)), shots: st.segS.slice(),
    r: [RA, RB].map(R => ({ att: +R.att.toFixed(1), mid: +R.mid.toFixed(1), def: +R.def.toFixed(1) })),
    fit: [A, B].map(s => +(s.onPitch.reduce((t, x) => t + x.fit, 0) / Math.max(1, s.onPitch.length)).toFixed(1)),
    t: [A, B].map(s => ({ ...s.tactics })), n: [A.onPitch.length, B.onPitch.length],
  });
  st.possT = [0, 0]; st.segX = [0, 0]; st.segS = [0, 0];
  if (st.seg === 9) {
    push(st, { t: HALF_S, min: 45, type: 'ht', score: [A.goals, B.goals] });
    st.half = 2; st.t = HALF_S; st.restart = null; kickoffShape(st, 1); st.hooks.frame('kickoff', { cut: true, kind: 'ht' });
  }
  if (st.seg < SEGMENTS) {
    for (const s of [A, B]) {
      if (!s.auto.subs && !s.auto.tactics) continue;
      const acts = inMatchPolicy(s, st.sides[1 - s.idx], st.minute, st.rng, { tactics: s.auto.tactics });
      for (const a of acts) {
        if (a.type === 'sub' && s.auto.subs) doSub(st, s, a.outId, a.inId, st.minute, a.role, a.reason, false);
        if (a.type === 'tactics' && s.auto.tactics) setTactics(st, s, a.tactics, false);
      }
    }
    scheduleInjuries(st);
  } else {
    st.done = true; st.t = FULL_S;
    push(st, { t: FULL_S, min: 90, type: 'ft', score: [A.goals, B.goals] });
  }
}
function scheduleInjuries(st) {
  const base = st.seg * SEG_S;
  for (const s of st.sides) for (const pl of s.onPitch) {
    const risk = 0.0003 * (1 + Math.max(0, 78 - pl.fit) / 22) * (s.tactics.press === 'High' ? 1.2 : 1) * (hasTrait(pl.p, 'fragile') ? 1.8 : 1); // knocks not from a foul (fouls: sim.js)
    if (st.rng.chance(risk)) st.injQ.push({ t: base + st.rng.next() * SEG_S, side: s.idx, pid: pl.p.id });
  }
  st.injQ.sort((a, b) => a.t - b.t);
}

function replaceKeeper(st, s, min) {
  const gk = s.bench.find(p => p.pos === 'GK' && !s.usedBench.has(p.id));
  if (gk && s.subsUsed < 5 && s.onPitch.length) {
    const out = [...s.onPitch].sort((a, b) => roleRating(a.p, a.role) - roleRating(b.p, b.role))[0];
    doSub(st, s, out.p.id, gk.id, min, 'GK', 'keeper', false);
  } else if (s.onPitch.length) {
    const stand = [...s.onPitch].sort((a, b) => b.p.gk - a.p.gk)[0];
    stand.role = 'GK'; stand._fam = undefined;
  }
}

function doSub(st, s, outId, inId, min, role, reason, user) {
  const i = s.onPitch.findIndex(x => x.p.id === outId);
  const inP = s.bench.find(p => p.id === inId);
  if (i < 0 || !inP || s.usedBench.has(inId) || s.subsUsed >= 5) return false;
  const out = s.onPitch[i];
  const r = role || out.role, p0 = projNow(st, s);
  s.ps.get(outId).out = min; s.ps.get(outId).endFit = out.fit;
  s.onPitch[i] = mkPl(inP, r, null, null, null);
  initPl(st, s, s.onPitch[i], out); if (r !== out.role) { s.onPitch[i].slotI = null; ensureSlots(s); }
  if (st.car === out) st.car = s.onPitch[i];
  st.roster++;
  if (out.run && r === out.role) s.onPitch[i].run = out.run; // the replacement keeps the position's run
  s.usedBench.add(inId); s.subsUsed++;
  s.ps.set(inId, newPS(inP, r, min));
  const ev = { t: st.t, min, type: 'sub', side: s.idx, pid: inId, name: inP.name, pid2: outId, name2: out.p.name, role: r, reason, user, seg: st.seg, proj: [p0, projNow(st, s)] };
  push(st, ev);
  if (user) st.userActions.push(ev);
  return true;
}

function setTactics(st, s, t, user) {
  const prev = s.tactics, p0 = projNow(st, s);
  s.tactics = { ...prev, ...t };
  if (s.tactics.formation !== prev.formation) { reassignRoles(s); ensureSlots(s); }
  const ev = { t: st.t, min: st.minute, type: 'tactic', side: s.idx, from: prev, to: { ...s.tactics }, user, seg: st.seg, proj: [p0, projNow(st, s)] };
  push(st, ev);
  if (user) st.userActions.push(ev);
}

/** Map current players onto a new formation's roles (greedy, keeper first). */
function reassignRoles(s) {
  const roles = FORMATIONS[s.tactics.formation].map(r => r[0]);
  const pool = [...s.onPitch], assigned = [];
  for (const role of [...roles].sort((a, b) => (a === 'GK' ? -1 : b === 'GK' ? 1 : 0))) {
    if (!pool.length) break;
    let bi = 0, bv = -1;
    pool.forEach((pl, j) => { const v = roleRating(pl.p, role) * familiarity(pl.p.pos, role); if (v > bv) { bv = v; bi = j; } });
    const pl = pool.splice(bi, 1)[0]; pl.role = role; pl.run = null; assigned.push(pl); // a new shape clears runs
    s.ps.get(pl.p.id).role = role;
  }
  s.onPitch = assigned;
}

/** User-side actions during a live match. */
export function userSub(st, sideIdx, outId, inId) {
  const s = st.sides[sideIdx];
  const out = s.onPitch.find(x => x.p.id === outId);
  return out ? doSub(st, s, outId, inId, st.minute, out.role, 'manager', true) : false;
}
export function userTactics(st, sideIdx, t) { setTactics(st, st.sides[sideIdx], t, true); }
/** Bring a substitute on in an injured player's open spot (see the injury handling in advance). */
export function userFill(st, sideIdx, injId, inId) {
  const s = st.sides[sideIdx], k = s.pendingInj.findIndex(q => q.id === injId), inP = s.bench.find(p => p.id === inId);
  if (k < 0 || !inP || s.usedBench.has(inId) || s.subsUsed >= 5) return false;
  fillInjured(st, s, s.pendingInj.splice(k, 1)[0], inP, true);
  return true;
}
function fillInjured(st, s, q, inP, user) {
  const p0 = projNow(st, s), min = minOf(st, st.t);
  const pl = mkPl(inP, q.role, q.slotI, q.slot, q.run);
  initPl(st, s, pl, q);
  s.onPitch.push(pl); st.roster++;
  s.usedBench.add(inP.id); s.subsUsed++;
  s.ps.set(inP.id, newPS(inP, q.role, min));
  const ev = { t: st.t, min, type: 'sub', side: s.idx, pid: inP.id, name: inP.name, pid2: q.id, name2: q.name, role: q.role, reason: 'injury', user, seg: st.seg, proj: [p0, projNow(st, s)] };
  push(st, ev);
  if (user) st.userActions.push(ev);
}
/**
 * Your changes to individual players during a match: where each plays (role and spot in the shape) and his run.
 * plan: [{ id, role, slot: [x, y], slotI, run }]. The keeper stays in goal. Affects only what is still to be played.
 */
export function userShape(st, sideIdx, plan, text) {
  const s = st.sides[sideIdx], p0 = projNow(st, s);
  let n = 0;
  for (const c of plan) {
    const pl = s.onPitch.find(x => x.p.id === c.id); if (!pl || pl.role === 'GK') continue;
    if (c.role && c.role !== 'GK' && c.role !== pl.role) { pl.role = c.role; s.ps.get(pl.p.id).role = c.role; n++; }
    if (c.slot && (c.slot[0] !== pl.slot?.[0] || c.slot[1] !== pl.slot?.[1])) { pl.slot = [c.slot[0], c.slot[1]]; n++; }
    if (c.slotI != null) pl.slotI = c.slotI;
    const run = c.run && runOf(pl.role, c.run) ? c.run : null;
    if (run !== (pl.run || null)) { pl.run = run; n++; }
  }
  if (!n) return false;
  const ev = { t: st.t, min: st.minute, type: 'tactic', side: s.idx, from: { ...s.tactics }, to: { ...s.tactics }, shape: text || 'player roles', plan: plan.map(c => ({ ...c })), user: true, seg: st.seg, proj: [p0, projNow(st, s)] };
  push(st, ev);
  st.userActions.push(ev);
  return true;
}

/**
 * Match rating from what the player did: every pass, dribble, tackle, interception, header, shot, goal and
 * mistake counts, plus the result and goals conceded. The live Players tab uses the same formula.
 */
const ROLE_ADJ = { ST: -0.3, FB: 0.2, WB: 0.05, CB: 0.05, WG: 0.05, CM: -0.1, DM: -0.1 };
export function baseRating(ps, mins, res, oppXg) {
  const g = k => ps[k] || 0;
  let r = 5.95 + g('goals') * 0.85 + g('assists') * 0.5 + g('onT') * 0.08 - (g('shots') - g('onT')) * 0.04 + g('keyPasses') * 0.12
    + g('passOk') * 0.006 - (g('passes') - g('passOk')) * 0.03 + g('prog') * 0.015
    + g('dribOk') * 0.035 - (g('drib') - g('dribOk')) * 0.035 + g('tackles') * 0.06 + g('ints') * 0.03 + g('clear') * 0.02 + g('blocks') * 0.1 + g('aer') * 0.025
    - g('fouls') * 0.05 + res * 0.22;
  r += ROLE_ADJ[ps.role] || 0; // evens out what each role's numbers are worth
  if (ps.role === 'GK') r += g('saves') * 0.22 - g('conceded') * 0.3 + (g('conceded') === 0 && mins >= 60 ? 0.6 : 0);
  else if (['CB', 'FB', 'WB', 'DM'].includes(ps.role)) r += -g('conceded') * 0.18 + (g('conceded') === 0 && mins >= 60 ? 0.45 : 0);
  else r -= g('conceded') * 0.06;
  r += (oppXg < 1 && ['CB', 'FB', 'WB', 'DM', 'GK'].includes(ps.role) ? 0.15 : 0) - g('yellow') * 0.3 - (ps.red ? 1.2 : 0);
  return r;
}
export const shapeRating = (r, mins) => (mins < 10 ? null : +Math.max(3.5, Math.min(10, mins < 30 ? 6 + (r - 6) * 0.6 : r)).toFixed(1));

/** Run the rest of the match and build the result. */
export function finish(st) {
  while (!st.done) step(st);
  const sides = st.sides;
  for (const s of sides) for (const pl of s.onPitch) { const ps = s.ps.get(pl.p.id); ps.endFit = pl.fit; }
  const ratings = [];
  for (const s of sides) {
    const opp = sides[1 - s.idx], res = Math.sign(s.goals - opp.goals);
    for (const ps of s.ps.values()) {
      const mins = (ps.out ?? 90) - ps.in;
      ps.mins = mins;
      ps.rating = shapeRating(baseRating(ps, mins, res, opp.xg), mins); // what he did, nothing added at random
      ratings.push({ side: s.idx, ...ps });
    }
  }
  const rated = ratings.filter(r => r.rating != null);
  const motm = rated.sort((a, b) => b.rating - a.rating)[0];
  const injuries = ratings.filter(r => r.injured).map(r => ({ side: r.side, id: r.id, name: r.name, how: r.injHow || 'knock', matches: st.rng.weighted([1, 2, 3, 4, 6, 9], v => (r.injHow === 'bad foul' ? [8, 12, 18, 20, 22, 20] : [30, 25, 18, 12, 9, 6])[[1, 2, 3, 4, 6, 9].indexOf(v)]) }));
  return {
    score: [sides[0].goals, sides[1].goals],
    stats: sides.map(s => ({ goals: s.goals, shots: s.shots, onTarget: s.onTarget, xg: +s.xg.toFixed(2), poss: Math.round(s.possSum / SEGMENTS * 100), corners: s.corners, fouls: s.fouls, yellows: s.yellows, reds: s.reds, saves: s.saves, byType: s.byType, fatigueSpent: s.fatigueSpent, pressFatigue: s.pressFatigue, subsUsed: s.subsUsed })),
    events: st.events.filter(e => !e.quiet), log: st.log, players: ratings, motm: motm && { id: motm.id, name: motm.name, side: motm.side, rating: motm.rating },
    momentum: momentumBars(st.events, st.log, 90, 0).map(b => b.v), // home side's view, 2-minute bars
    lanes: [0, 1].map(sd => laneShares(st.events, sd, 0, 90)), // attack channels (quiet attacks are not kept in events)
    injuries, referee: +st.ref.toFixed(2), crowd: +st.crowd.toFixed(2), pre: st.pre, startTactics: sides.map(s => s.startTactics), endTactics: sides.map(s => s.tactics), userActions: st.userActions,
  };
}

export function simulate(cfg) { const st = createMatch(cfg); return finish(st); }

/** Plain-English commentary for an event (presentation helper, derived from event data only). */
export function commentary(e, names) {
  const team = names[e.side];
  const how = { counter: 'on the counter', press: 'after winning it high up the pitch', direct: 'from a long ball', setpiece: 'from a set piece', buildup: '' }[e.atype] || '';
  switch (e.type) {
    case 'kickoff': return 'Kick-off.';
    case 'ht': return `Half-time: ${e.score[0]}–${e.score[1]}.`;
    case 'ft': return `Full-time: ${e.score[0]}–${e.score[1]}.`;
    case 'goal': return e.pen ? `GOAL! ${e.name} converts the penalty for ${team}.` : `GOAL! ${e.name} scores for ${team}${how ? ' ' + how : ''}${e.name2 ? `, set up by ${e.name2}` : ''}. (xG ${e.xg.toFixed(2)})`;
    case 'save': return e.pen ? `Penalty saved! ${e.gk || 'The keeper'} denies ${e.name}.` : `${e.name} forces a save from ${e.gk || 'the keeper'}${how ? ' ' + how : ''}.`;
    case 'miss': return e.how === 'post' ? `${e.name} hits the post!` : e.how === 'bar' ? `${e.name} hits the crossbar!` : e.xg > 0.3 ? `Huge chance! ${e.name} misses from close range.` : e.how === 'over' ? `${e.name} ${e.header ? 'heads' : 'fires'} over${how ? ' ' + how : ''}.` : `${e.name} ${e.header ? 'heads' : 'shoots'} wide${how ? ' ' + how : ''}.`;
    case 'block': return `${e.name}'s shot is blocked${e.blocker ? ' by ' + e.blocker : ''}.`;
    case 'yellow': return `Yellow card: ${e.name} (${team}).`;
    case 'red': return e.second ? `Second yellow! ${e.name} is sent off.` : `Red card! ${e.name} is sent off.`;
    case 'injury': return e.how === 'bad foul' ? `${e.name} (${team}) is hurt by a reckless challenge and cannot continue.` : e.how === 'foul' ? `${e.name} (${team}) is injured after a foul.` : `${e.name} (${team}) is injured.`;
    case 'sub': return `Substitution ${team}: ${e.name} replaces ${e.name2}${e.reason === 'injury' ? ' (injury)' : ''}.`;
    case 'tactic': {
      if (e.shape) return `${team}: ${e.shape}.`;
      const ch = Object.keys(e.to).filter(k => e.to[k] !== e.from[k]).map(k => `${e.to[k]}`).join(', ');
      return `${team} switch to ${ch}.`;
    }
    default: return '';
  }
}
