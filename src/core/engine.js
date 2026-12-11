// Match engine: 18 five-minute segments. Every statistic is accumulated from simulated events.
// Pure logic, no DOM. Same seed + same decisions => same match.
// Each event has an id. Attacks and shots also carry a lane (the attacker's left, centre or right) and,
// for attacks that do not end in a shot, the player carrying the ball. Those presentation details come from
// a separate random stream (st.viz), so adding them leaves every result, statistic and rating unchanged.
import { RNG } from './rng.js';
import { FORMATIONS, roleRating, familiarity, conditionMult } from './player.js';
import { teamRatings, matchup, fatigueDrain, projectXg, ATTACK_TYPES, runOf } from './tactics.js';
import { inMatchPolicy, bestBench } from './ai.js';
import { momentumBars, laneShares } from './momentum.js';

export const SEGMENTS = 18;
const SHOOT_W = { GK: 0, CB: 0.35, FB: 0.45, WB: 0.8, WM: 1.4, DM: 0.5, CM: 1.0, AM: 2.2, WG: 2.1, ST: 3.3 };
const SP_SHOOT_W = { GK: 0, CB: 1.7, FB: 0.4, WB: 0.5, WM: 0.6, DM: 0.7, CM: 0.8, AM: 1.0, WG: 0.6, ST: 2.2 };
const ASSIST_W = { GK: 0.05, CB: 0.25, FB: 1.0, WB: 1.6, WM: 1.7, DM: 0.7, CM: 1.4, AM: 2.0, WG: 1.8, ST: 0.9 };
const LANE_ROLE = {
  left: { GK: 0, CB: 0.2, FB: 1.4, WB: 1.8, WM: 2, DM: 0.3, CM: 0.8, AM: 0.8, WG: 2.4, ST: 0.8 },
  centre: { GK: 0, CB: 0.3, FB: 0.1, WB: 0.2, WM: 0.4, DM: 0.9, CM: 1.8, AM: 2.4, WG: 0.6, ST: 2 },
};
LANE_ROLE.right = LANE_ROLE.left;
const BIG_CHANCE = 0.3; // xG at or above this counts as a big chance
const FOUL_W = { GK: 0.1, CB: 1.3, FB: 1.2, WB: 1.1, WM: 0.8, DM: 1.5, CM: 1.0, AM: 0.6, WG: 0.6, ST: 0.7 };

function mkSide(cfg, idx) {
  const byId = new Map(cfg.players.map(p => [p.id, p]));
  const roles = FORMATIONS[cfg.tactics.formation];
  const runs = cfg.tactics.runs || [];
  const onPitch = cfg.xi.map((id, i) => { const p = byId.get(id); if (!p) return null; const o = { p, role: roles[i][0], fit: p.fitness, yellow: false }; if (runs[i]) o.run = runs[i]; return o; }).filter(Boolean);
  const ps = new Map();
  for (const s of onPitch) ps.set(s.p.id, newPS(s.p, s.role, 0));
  return {
    idx, club: cfg.club, tactics: { ...cfg.tactics }, startTactics: { ...cfg.tactics }, auto: cfg.auto || { subs: true, tactics: true },
    onPitch, bench: (cfg.subs || []).map(id => byId.get(id)).filter(Boolean), usedBench: new Set(), subsUsed: 0,
    goals: 0, shots: 0, onTarget: 0, xg: 0, possSum: 0, corners: 0, fouls: 0, yellows: 0, reds: 0, saves: 0,
    byType: Object.fromEntries(ATTACK_TYPES.map(t => [t, { shots: 0, xg: 0, goals: 0 }])),
    ps, fatigueSpent: 0, pressFatigue: 0,
  };
}
const newPS = (p, role, minIn) => ({ id: p.id, name: p.name, pos: p.pos, role, goals: 0, assists: 0, shots: 0, onT: 0, saves: 0, in: minIn, out: null, yellow: 0, red: false, injured: false, conceded: 0, startFit: p.fitness, endFit: p.fitness, keyPasses: 0, tackles: 0 });

export function createMatch(cfg) {
  const st = { rng: new RNG(cfg.seed), viz: new RNG(`${cfg.seed}|viz`), seq: 0, seg: 0, minute: 0, done: false, neutral: !!cfg.neutral, events: [], log: [], userActions: [] };
  st.sides = [mkSide(cfg.home, 0), mkSide(cfg.away, 1)];
  st.pre = st.sides.map(s => ratingsOf(st, s));
  push(st, { min: 0, type: 'kickoff' });
  return st;
}

/** Record an event with a sequential id. */
function push(st, e) { e.id = ++st.seq; st.events.push(e); return e; }

/** Attack lane, from the attacker's point of view. Width and attack type shape it; presentation stream only. */
function laneFor(st, tactics, atype, spotX) {
  if (atype === 'setpiece') return st.viz.chance(0.62) ? (st.viz.chance(0.5) ? 'left' : 'right') : 'centre';
  const flank = { Wide: 0.36, Balanced: 0.29, Narrow: 0.19 }[tactics.width] ?? 0.29, boost = atype === 'counter' ? 0.04 : atype === 'press' ? -0.06 : 0;
  let l = flank + boost, r = flank + boost;
  if (spotX != null) { l *= spotX < 0.42 ? 1.5 : spotX > 0.58 ? 0.6 : 1; r *= spotX > 0.58 ? 1.5 : spotX < 0.42 ? 0.6 : 1; }
  const v = st.viz.next() * (l + r + Math.max(0.1, 1 - 2 * (flank + boost)));
  return v < l ? 'left' : v < l + r ? 'right' : 'centre';
}
function carrier(st, side, lane) {
  const pool = side.onPitch.filter(s => s.role !== 'GK');
  return pool.length ? st.viz.weighted(pool, s => LANE_ROLE[lane][s.role] + 0.05) : null;
}
function cornerEv(st, side, min) { push(st, { min, type: 'corner', side: side.idx, quiet: true, lane: st.viz.chance(0.5) ? 'left' : 'right' }); }

const ratingsOf = (st, s) => teamRatings(s.onPitch, s.idx === 0 && !st.neutral);
/** The model's projected xG per 90 [for, against] for a side as things stand (no randomness). */
function projNow(st, s) {
  const o = st.sides[1 - s.idx], Rs = ratingsOf(st, s), Ro = ratingsOf(st, o);
  return [+projectXg(Rs, s.tactics, Ro, o.tactics).xg.toFixed(2), +projectXg(Ro, o.tactics, Rs, s.tactics).xg.toFixed(2)];
}

function sampleXg(rng, mean) {
  const v = mean * -Math.log(1 - rng.next() * 0.985);
  return Math.max(0.015, Math.min(0.72, v));
}

function shotSpot(rng, xg, pen) {
  if (pen) return { x: 0.5, y: 0.895 };
  const d = Math.max(0.05, Math.min(0.32, 0.055 + Math.pow(0.72 - xg, 1.6) * 0.32 + rng.normal(0, 0.02)));
  return { x: Math.max(0.12, Math.min(0.88, 0.5 + rng.normal(0, 0.11) * (0.5 + d * 3))), y: 1 - d };
}

/** Advance one 5-minute segment. Returns events generated in it. */
export function step(st) {
  if (st.done) return [];
  const { rng } = st, [A, B] = st.sides;
  const RA = ratingsOf(st, A), RB = ratingsOf(st, B);
  const mA = matchup(RA, A.tactics, RB, B.tactics), mB = matchup(RB, B.tactics, RA, A.tactics);
  const poss = (mA.poss + (1 - mB.poss)) / 2;
  A.possSum += poss; B.possSum += 1 - poss;
  const segEv = [], base = st.seg * 5;
  const xgSeg = [0, 0], shotSeg = [0, 0];

  // Attacks
  for (const [atk, def, m, R, RD] of [[A, B, mA, RA, RB], [B, A, mB, RB, RA]]) {
    for (const t of ATTACK_TYPES) {
      const n = rng.poisson(m[t].lambda);
      for (let k = 0; k < n; k++) {
        const min = base + 1 + Math.floor(rng.next() * 5);
        if (!rng.chance(m[t].conv)) { let corner = 0; if (t === 'buildup' && rng.chance(0.3)) { corner = rng.chance(0.5) ? 1 : 0; atk.corners += corner; } segEv.push({ min, type: 'attack', side: atk.idx, atype: t, quiet: true, corner }); continue; }
        segEv.push({ min, type: '_shot', side: atk.idx, atype: t, mean: m[t].xg });
      }
    }
  }
  // Discipline and injuries
  for (const s of [A, B]) {
    const press = { Low: 0.85, Medium: 1, High: 1.25 }[s.tactics.press];
    if (rng.chance(0.082 * press)) segEv.push({ min: base + 1 + Math.floor(rng.next() * 5), type: '_foul', side: s.idx, card: true });
    if (rng.chance(0.0016)) segEv.push({ min: base + 1 + Math.floor(rng.next() * 5), type: '_foul', side: s.idx, red: true });
    s.fouls += rng.poisson(0.62 * press);
    for (const pl of s.onPitch) {
      const risk = 0.00042 * (1 + Math.max(0, 78 - pl.fit) / 22) * (s.tactics.press === 'High' ? 1.2 : 1);
      if (rng.chance(risk)) segEv.push({ min: base + 1 + Math.floor(rng.next() * 5), type: '_injury', side: s.idx, pid: pl.p.id });
    }
  }
  segEv.sort((a, b) => a.min - b.min);

  for (const e of segEv) {
    const atk = st.sides[e.side], def = st.sides[1 - e.side];
    if (e.type === 'attack') {
      e.lane = laneFor(st, atk.tactics, e.atype); e.depth = +(0.62 + st.viz.next() * 0.22).toFixed(3);
      const cr = carrier(st, atk, e.lane); if (cr) { e.pid = cr.p.id; e.name = cr.p.name; }
      const corner = e.corner; delete e.corner;
      push(st, e); if (corner) cornerEv(st, atk, e.min);
      continue;
    }
    if (e.type === '_shot') {
      const sp = e.atype === 'setpiece';
      const shooters = atk.onPitch.filter(s => s.role !== 'GK');
      if (!shooters.length) continue;
      const sh = rng.weighted(shooters, s => (sp ? SP_SHOOT_W : SHOOT_W)[s.role] * Math.pow((sp ? (s.p.attr.att + s.p.attr.def) / 2 : s.p.attr.att) / 65, 2.2) * (sp || !s.run ? 1 : runOf(s.role, s.run)?.shoot ?? 1));
      const pen = !sp && e.atype !== 'direct' && rng.chance(0.028);
      const xg = pen ? 0.76 : sampleXg(rng, e.mean);
      const gkS = def.onPitch.find(s => s.role === 'GK');
      const gkR = gkS ? roleRating(gkS.p, 'GK') * (gkS.p.pos === 'GK' ? 1 : 0.5) * conditionMult(gkS.fit, gkS.p.morale, 0) : 25;
      const finish = sh.p.attr.att * familiarity(sh.p.pos, sh.role) * conditionMult(sh.fit, sh.p.morale, 0);
      const f = Math.max(0.6, Math.min(1.55, Math.pow(finish / 64, 0.9) * Math.pow(66 / gkR, 0.9)));
      const goal = rng.chance(Math.min(0.95, xg * f));
      const onT = goal || rng.chance(0.305 * Math.min(1.25, Math.pow(f, 0.4)));
      const spot = shotSpot(rng, xg, pen);
      atk.shots++; atk.xg += xg; atk.byType[e.atype].shots++; atk.byType[e.atype].xg += xg; xgSeg[atk.idx] += xg; shotSeg[atk.idx]++;
      const ps = atk.ps.get(sh.p.id); ps.shots++;
      let assist = null;
      if (!pen && e.atype !== 'press' || rng.chance(0.4)) {
        const others = atk.onPitch.filter(s => s !== sh);
        if (others.length && rng.chance(sp ? 0.85 : 0.78)) assist = rng.weighted(others, s => ASSIST_W[s.role] * Math.pow(s.p.attr.pas / 65, 2) * (sp || !s.run ? 1 : runOf(s.role, s.run)?.assist ?? 1));
      }
      if (assist) atk.ps.get(assist.p.id).keyPasses++;
      const ev = { min: e.min, side: atk.idx, atype: e.atype, xg: +xg.toFixed(3), pid: sh.p.id, name: sh.p.name, pen, x: spot.x, y: spot.y, big: +xg.toFixed(3) >= BIG_CHANCE, lane: laneFor(st, atk.tactics, e.atype, spot.x) };
      if (assist) ev.kp = assist.p.id; // key pass (for a goal, also the assist)
      let corners = 0;
      if (goal) {
        atk.goals++; atk.onTarget++; atk.byType[e.atype].goals++; ps.goals++; ps.onT++;
        for (const d of def.onPitch) def.ps.get(d.p.id).conceded++;
        if (assist) { atk.ps.get(assist.p.id).assists++; ev.pid2 = assist.p.id; ev.name2 = assist.p.name; }
        ev.type = 'goal'; ev.score = [st.sides[0].goals, st.sides[1].goals];
      } else if (onT) {
        atk.onTarget++; ps.onT++; def.saves++;
        if (gkS) def.ps.get(gkS.p.id).saves++;
        ev.type = 'save'; ev.gk = gkS?.p.name;
        if (rng.chance(0.35)) { atk.corners++; corners++; }
      } else {
        ev.type = rng.chance(0.27) ? 'block' : 'miss';
        if (ev.type === 'block') { const bl = def.onPitch.filter(s => ['CB', 'FB', 'WB', 'DM'].includes(s.role)); if (bl.length) { const b = rng.pick(bl); def.ps.get(b.p.id).tackles++; ev.blocker = b.p.name; ev.pid2 = b.p.id; } const cn = rng.chance(0.4) ? 1 : 0; atk.corners += cn; corners += cn; }
      }
      if (ev.type === 'save' && gkS) ev.gkId = gkS.p.id;
      push(st, ev); if (corners) cornerEv(st, atk, e.min); continue;
    }
    if (e.type === '_foul') {
      const s = atk; // side committing the foul
      const pool = s.onPitch;
      if (!pool.length) continue;
      const pl = rng.weighted(pool, x => FOUL_W[x.role] * (x.yellow ? 0.15 : 1));
      const ps = s.ps.get(pl.p.id);
      if (e.red || pl.yellow) {
        ps.red = true; ps.out = e.min; s.reds++;
        if (!e.red) { ps.yellow++; s.yellows++; }
        push(st, { min: e.min, type: 'red', side: s.idx, pid: pl.p.id, name: pl.p.name, second: !e.red });
        s.onPitch = s.onPitch.filter(x => x !== pl);
        if (pl.role === 'GK') replaceKeeper(st, s, e.min);
      } else {
        pl.yellow = true; ps.yellow++; s.yellows++;
        push(st, { min: e.min, type: 'yellow', side: s.idx, pid: pl.p.id, name: pl.p.name });
      }
      continue;
    }
    if (e.type === '_injury') {
      const s = atk, pl = s.onPitch.find(x => x.p.id === e.pid);
      if (!pl) continue;
      const ps = s.ps.get(pl.p.id); ps.injured = true;
      push(st, { min: e.min, type: 'injury', side: s.idx, pid: pl.p.id, name: pl.p.name });
      const inP = s.subsUsed < 5 ? bestBench(s, pl.role) : null;
      if (inP) doSub(st, s, pl.p.id, inP.id, e.min, pl.role, 'injury', false);
      else { ps.out = e.min; s.onPitch = s.onPitch.filter(x => x !== pl); if (pl.role === 'GK') replaceKeeper(st, s, e.min); }
    }
  }

  // Fatigue
  for (const s of [A, B]) {
    for (const pl of s.onPitch) {
      const rf = pl.run ? runOf(pl.role, pl.run)?.fat ?? 1 : 1;
      const d = fatigueDrain(pl.p, pl.role, s.tactics) * rf;
      const dMed = fatigueDrain(pl.p, pl.role, { ...s.tactics, press: 'Medium' }) * rf;
      pl.fit = Math.max(20, pl.fit - d);
      s.fatigueSpent += d; s.pressFatigue += d - dMed;
    }
  }
  st.seg++; st.minute = st.seg * 5;
  st.log.push({
    seg: st.seg, poss, xg: xgSeg, shots: shotSeg,
    r: [RA, RB].map(R => ({ att: +R.att.toFixed(1), mid: +R.mid.toFixed(1), def: +R.def.toFixed(1) })),
    fit: [A, B].map(s => +(s.onPitch.reduce((t, x) => t + x.fit, 0) / Math.max(1, s.onPitch.length)).toFixed(1)),
    t: [A, B].map(s => ({ ...s.tactics })), n: [A.onPitch.length, B.onPitch.length],
  });
  if (st.seg === 9) push(st, { min: 45, type: 'ht', score: [A.goals, B.goals] });

  // Automated managers
  if (st.seg < SEGMENTS) {
    for (const s of [A, B]) {
      if (!s.auto.subs && !s.auto.tactics) continue;
      const acts = inMatchPolicy(s, st.sides[1 - s.idx], st.minute, rng, { tactics: s.auto.tactics });
      for (const a of acts) {
        if (a.type === 'sub' && s.auto.subs) doSub(st, s, a.outId, a.inId, st.minute, a.role, a.reason, false);
        if (a.type === 'tactics' && s.auto.tactics) setTactics(st, s, a.tactics, false);
      }
    }
  } else {
    st.done = true;
    push(st, { min: 90, type: 'ft', score: [A.goals, B.goals] });
  }
  return st.events.filter(e => e.min > base && e.min <= st.minute || (st.done && e.type === 'ft'));
}

function replaceKeeper(st, s, min) {
  const gk = s.bench.find(p => p.pos === 'GK' && !s.usedBench.has(p.id));
  if (gk && s.subsUsed < 5 && s.onPitch.length) {
    const out = [...s.onPitch].sort((a, b) => roleRating(a.p, a.role) - roleRating(b.p, b.role))[0];
    doSub(st, s, out.p.id, gk.id, min, 'GK', 'keeper', false);
  } else if (s.onPitch.length) {
    const stand = [...s.onPitch].sort((a, b) => b.p.gk - a.p.gk)[0];
    stand.role = 'GK';
  }
}

function doSub(st, s, outId, inId, min, role, reason, user) {
  const i = s.onPitch.findIndex(x => x.p.id === outId);
  const inP = s.bench.find(p => p.id === inId);
  if (i < 0 || !inP || s.usedBench.has(inId) || s.subsUsed >= 5) return false;
  const out = s.onPitch[i];
  const r = role || out.role, p0 = projNow(st, s);
  s.ps.get(outId).out = min; s.ps.get(outId).endFit = out.fit;
  s.onPitch[i] = { p: inP, role: r, fit: inP.fitness, yellow: false };
  if (out.run && r === out.role) s.onPitch[i].run = out.run; // the replacement keeps the position's run
  s.usedBench.add(inId); s.subsUsed++;
  s.ps.set(inId, newPS(inP, r, min));
  const ev = { min, type: 'sub', side: s.idx, pid: inId, name: inP.name, pid2: outId, name2: out.p.name, role: r, reason, user, seg: st.seg, proj: [p0, projNow(st, s)] };
  push(st, ev);
  if (user) st.userActions.push(ev);
  return true;
}

function setTactics(st, s, t, user) {
  const prev = s.tactics, p0 = projNow(st, s);
  s.tactics = { ...prev, ...t };
  if (s.tactics.formation !== prev.formation) reassignRoles(s);
  const ev = { min: st.minute, type: 'tactic', side: s.idx, from: prev, to: { ...s.tactics }, user, seg: st.seg, proj: [p0, projNow(st, s)] };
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
    const pl = pool.splice(bi, 1)[0]; pl.role = role; delete pl.run; assigned.push(pl); // a new shape clears runs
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

/**
 * Match rating before the random element: what the player did, the result so far and the chances conceded.
 * The live Players tab uses this as-is; the final rating adds a small random term.
 */
export function baseRating(ps, mins, res, oppXg) {
  let r = 6.2 + ps.goals * 1.0 + ps.assists * 0.6 + ps.onT * 0.12 - (ps.shots - ps.onT) * 0.03 + ps.keyPasses * 0.08 + ps.tackles * 0.1 + res * 0.25;
  if (ps.role === 'GK') r += ps.saves * 0.22 - ps.conceded * 0.3 + (ps.conceded === 0 && mins >= 60 ? 0.6 : 0);
  else if (['CB', 'FB', 'WB', 'DM'].includes(ps.role)) r += -ps.conceded * 0.18 + (ps.conceded === 0 && mins >= 60 ? 0.5 : 0);
  else r -= ps.conceded * 0.06;
  r += (oppXg < 1 && ['CB', 'FB', 'WB', 'DM', 'GK'].includes(ps.role) ? 0.2 : 0) - ps.yellow * 0.3 - (ps.red ? 1.2 : 0);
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
      let r = baseRating(ps, mins, res, opp.xg);
      r += st.rng.normal(0, 0.28);
      ps.rating = shapeRating(r, mins);
      ratings.push({ side: s.idx, ...ps });
    }
  }
  const rated = ratings.filter(r => r.rating != null);
  const motm = rated.sort((a, b) => b.rating - a.rating)[0];
  const injuries = ratings.filter(r => r.injured).map(r => ({ side: r.side, id: r.id, name: r.name, matches: st.rng.weighted([1, 2, 3, 4, 6, 9], v => [30, 25, 18, 12, 9, 6][[1, 2, 3, 4, 6, 9].indexOf(v)]) }));
  return {
    score: [sides[0].goals, sides[1].goals],
    stats: sides.map(s => ({ goals: s.goals, shots: s.shots, onTarget: s.onTarget, xg: +s.xg.toFixed(2), poss: Math.round(s.possSum / SEGMENTS * 100), corners: s.corners, fouls: s.fouls, yellows: s.yellows, reds: s.reds, saves: s.saves, byType: s.byType, fatigueSpent: s.fatigueSpent, pressFatigue: s.pressFatigue, subsUsed: s.subsUsed })),
    events: st.events.filter(e => !e.quiet), log: st.log, players: ratings, motm: motm && { id: motm.id, name: motm.name, side: motm.side, rating: motm.rating },
    momentum: momentumBars(st.events, st.log, 90, 0).map(b => b.v), // home side's view, 2-minute bars
    lanes: [0, 1].map(sd => laneShares(st.events, sd, 0, 90)), // attack channels (quiet attacks are not kept in events)
    injuries, pre: st.pre, startTactics: sides.map(s => s.startTactics), endTactics: sides.map(s => s.tactics), userActions: st.userActions,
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
    case 'miss': return e.xg > 0.3 ? `Huge chance! ${e.name} misses from close range.` : `${e.name} shoots wide${how ? ' ' + how : ''}.`;
    case 'block': return `${e.name}'s shot is blocked${e.blocker ? ' by ' + e.blocker : ''}.`;
    case 'yellow': return `Yellow card: ${e.name} (${team}).`;
    case 'red': return e.second ? `Second yellow! ${e.name} is sent off.` : `Red card! ${e.name} is sent off.`;
    case 'injury': return `${e.name} (${team}) is injured.`;
    case 'sub': return `Substitution ${team}: ${e.name} replaces ${e.name2}${e.reason === 'injury' ? ' (injury)' : ''}.`;
    case 'tactic': {
      const ch = Object.keys(e.to).filter(k => e.to[k] !== e.from[k]).map(k => `${e.to[k]}`).join(', ');
      return `${team} switch to ${ch}.`;
    }
    default: return '';
  }
}
