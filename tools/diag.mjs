// Developer-only match engine diagnostics. Not part of the game: nothing here is reachable from the UI.
//
//   node tools/diag.mjs baseline [matchesPerDivision=2500]   aggregate statistics per division vs real English football
//   node tools/diag.mjs seasons [seasons=8]                   full careers: tables, points spread, streaks vs chance
//   node tools/diag.mjs fairness [matches=4000]               symmetry, home advantage, after-scoring and late-goal checks
//   node tools/diag.mjs experiments [pairs=1500]              paired-seed managerial decision experiments  (EXP=<text> runs only matching experiments)
//   node tools/diag.mjs stylegrid [samples=4000]               every style against every opposing style (paired: one match, eight styles)
//   node tools/diag.mjs trace <seed>                          one match, every event with the factors behind each shot
//
// Results print as a table and are written to diag-out/<mode>.json and .csv. Runs on all CPU cores.
// Seeds are fixed per run, so every number here is reproducible.
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { cpus } from 'os';
import { mkdirSync, writeFileSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { generateWorld } from '../src/core/gen.js';
import { simulate, createMatch, finish, ENGINE_VERSION } from '../src/core/engine.js';
import { setupPair, bestXI, styleSuits } from '../src/core/ai.js';
import { stream } from '../src/core/rng.js';
import { FORMATIONS } from '../src/core/player.js';
import { OPTIONS } from '../src/core/tactics.js';
import { previewWorld, newCareer, quickRound } from '../src/core/career.js';
import { LEAGUE_ROUNDS } from '../src/core/league.js';
import { expectedPpg } from '../src/core/board.js';

const DIVS = ['Premier Division', 'Championship', 'League One', 'League Two'];
const SHOT = new Set(['goal', 'save', 'miss', 'block']);

// ---------- shared helpers ----------
const mean = a => (a.length ? a.reduce((t, x) => t + x, 0) / a.length : NaN);
const ci = a => { const m = mean(a); if (a.length < 2) return [m, NaN]; const v = a.reduce((t, x) => t + (x - m) ** 2, 0) / (a.length - 1); return [m, 1.96 * Math.sqrt(v / a.length)]; };
const fmt = ([m, e], d = 2) => `${m.toFixed(d)} ±${e.toFixed(d)}`;
const pct = ([m, e]) => `${(m * 100).toFixed(1)}% ±${(e * 100).toFixed(1)}`;

// Three generated worlds: one world's particular clubs can move a division's goals by ±15% (engine 6.0 finding), so
// every sample is spread over all three. DIAG_WORLD=<seed> runs one world only.
const WORLD_SEEDS = process.env.DIAG_WORLD ? [process.env.DIAG_WORLD] : ['diag-world', 'diag-world-2', 'diag-world-3'];
const WS = []; const OWNER = new WeakMap();
const worldAt = k => WS[k] || (WS[k] = (() => { const w = generateWorld(WORLD_SEEDS[k]); for (const c of w.clubs) OWNER.set(c, w); return w; })());
const world = rng => worldAt(rng ? rng.int(0, WORLD_SEEDS.length - 1) : 0);
const squadOf = c => c.squad.map(id => ({ ...(OWNER.get(c) || worldAt(0)).players[id] }));
function pairIn(rng, d) { const pool = world(rng).clubs.filter(c => c.division === d); const h = rng.pick(pool); let a = rng.pick(pool); while (a === h) a = rng.pick(pool); return [h, a]; }
const freshen = (rng, ps) => { for (const p of ps) p.fitness = 85 + rng.int(0, 15); };
function aiMatchCfg(i, d, tag) {
  const rng = stream('diag', tag, d, i), [h, a] = pairIn(rng, d), hp = squadOf(h), ap = squadOf(a);
  freshen(rng, hp); freshen(rng, ap);
  const [hs, as] = setupPair(h, hp, a, ap, rng);
  return { cfg: { seed: `diag|${tag}|${d}|${i}`, home: { club: h, players: hp, xi: hs.xi, subs: hs.subs, tactics: hs.tactics }, away: { club: a, players: ap, xi: as.xi, subs: as.subs, tactics: as.tactics } }, gap: avg(hs.ratings) - avg(as.ratings) };
}
const avg = R => (R.att + R.mid + R.def) / 3;

/** Everything the aggregate checks need from one finished match. */
function matchRecord(res, gap, d) {
  const S = res.stats, ev = res.events, goals = ev.filter(e => e.type === 'goal');
  return {
    d, gap: +gap.toFixed(2), hg: res.score[0], ag: res.score[1],
    sh: [S[0].shots, S[1].shots], ot: [S[0].onTarget, S[1].onTarget], xg: [S[0].xg, S[1].xg], poss: S[0].poss,
    cor: S[0].corners + S[1].corners, fouls: S[0].fouls + S[1].fouls, y: S[0].yellows + S[1].yellows, r: S[0].reds + S[1].reds,
    pens: ev.filter(e => SHOT.has(e.type) && e.pen).length, penGoals: goals.filter(e => e.pen).length,
    spGoals: goals.filter(e => e.atype === 'setpiece').length, big: ev.filter(e => SHOT.has(e.type) && e.big).length,
    gm: goals.map(e => [e.min, e.side]), inj: res.injuries.length,
    subs: ev.filter(e => e.type === 'sub').map(e => [e.min, e.side]), tac: ev.filter(e => e.type === 'tactic' && !e.user).map(e => [e.min, e.side]),
    consistent: [0, 1].every(s => { const sh = ev.filter(e => e.side === s && SHOT.has(e.type)); return sh.filter(e => e.type === 'goal').length === res.score[s] && sh.length === S[s].shots && sh.filter(e => e.type === 'goal' || e.type === 'save').length === S[s].onTarget; }),
  };
}

// ---------- jobs (run inside workers) ----------
const JOBS = {
  baseline: ({ i, n }) => { const d = i % 4, k = Math.floor(i / 4); const { cfg, gap } = aiMatchCfg(k, d, 'base'); return matchRecord(simulate(cfg), gap, d); },
  fairness: ({ i }) => {
    // Mirror match: one club against an exact copy of itself on neutral ground, both sides with the same setup.
    const rng = stream('fair', i), d = i % 4, pool = world(rng).clubs.filter(c => c.division === d), c = rng.pick(pool), p = squadOf(c);
    freshen(rng, p); const [s] = setupPair(c, p, c, p, rng);
    const side = { club: c, players: p, xi: s.xi, subs: s.subs, tactics: s.tactics };
    const neutral = simulate({ seed: `fair|${i}`, neutral: true, home: side, away: { ...side, club: { ...c, id: c.id + 'b' } } });
    const home = simulate({ seed: `fairh|${i}`, home: side, away: { ...side, club: { ...c, id: c.id + 'b' } } });
    // "User" vs AI: identical sides, one marked as the user's (manual subs), the same seed, then roles swapped.
    const u0 = simulate({ seed: `fairu|${i}`, neutral: true, home: { ...side, auto: { subs: false, tactics: false } }, away: { ...side, club: { ...c, id: c.id + 'b' }, auto: { subs: false, tactics: false } } });
    return { neutral: neutral.score, home: home.score, user: u0.score, d };
  },
  seasons: ({ i }) => {
    const w = previewWorld(`diag-season-${i}`), clubs = w.clubs.filter(x => x.division === 3);
    const c = newCareer(w, clubs[i % clubs.length].id, 'Diag');
    let guard = 0; while (c.round < LEAGUE_ROUNDS && guard++ < 200) quickRound(c);
    const out = [];
    for (let d = 0; d < 4; d++) {
      const ids = c.world.clubs.filter(x => x.division === d).map(x => [x.id, x.strength]);
      const seq = new Map(ids.map(([id]) => [id, []]));
      for (const round of c.fixtures[d]) for (const f of round) if (f.hg != null) { seq.get(f.h).push(f.hg > f.ag ? 3 : f.hg === f.ag ? 1 : 0); seq.get(f.a).push(f.ag > f.hg ? 3 : f.hg === f.ag ? 1 : 0); }
      out.push({ d, teams: ids.map(([id, strength]) => ({ strength, res: seq.get(id) })) });
    }
    return out;
  },
  experiments: ({ i, name }) => EXPS[name](i),
  // One sample: the same match played with each of the eight styles for the tested side; the opponent plays style Y.
  stylegrid: ({ i }) => {
    const b = expBase(i, 'grid'), Y = OPTIONS.style[i % OPTIONS.style.length], opp = side(b, { players: b.opp, ...b.os }, { ...b.os.tactics, style: Y });
    const R = b.ms.ratings, out = {};
    for (const X of OPTIONS.style) { const r = runPair(b, side(b, b.ms, { ...b.ms.tactics, style: X }, { players: b.mp }), opp); out[X] = [r.pts, r.gf - r.ga, r.xf, r.xa, r.poss]; }
    const O = b.os.ratings, edge = { Possession: R.passing - O.stamina, 'Tiki-taka': R.passing - O.stamina, Gegenpressing: R.stamina - O.passing, 'Counter-attacking': R.atkPace - O.defPace, Direct: R.att - O.def, 'Wing play': R.wide - O.wide, 'Low block': O.att - R.att };
    return { Y, d: b.d, edge, gap: avg(b.ms.ratings) - avg(b.os.ratings), suits: Object.fromEntries(OPTIONS.style.map(X => [X, styleSuits(R, X)])), R: { pas: R.passing, sta: R.stamina, pace: R.atkPace, wide: R.wide, wc: R.wideCount }, out };
  },
};

// ---------- paired decision experiments ----------
// Each runs the same seed twice: A (baseline) and B (one decision changed for the tested side only).
function expBase(i, tag) {
  const rng = stream('exp', tag, i), d = i % 4, [me, op] = pairIn(rng, d), mp = squadOf(me), opp = squadOf(op);
  freshen(rng, mp); freshen(rng, opp);
  const [ms, os] = setupPair(me, mp, op, opp, rng), home = rng.chance(0.5);
  return { d, home, me, op, mp, opp, ms, os, seed: `exp|${tag}|${i}` };
}
function runPair(b, mine, theirs, opts = {}) {
  const A = { club: b.me, auto: { subs: true, tactics: false }, ...mine }, B = { club: b.op, auto: { subs: true, tactics: false }, ...theirs };
  const st = createMatch({ seed: b.seed, record: !!opts.record, home: b.home ? A : B, away: b.home ? B : A });
  const res = finish(st), s = b.home ? 0 : 1, o = 1 - s, mineP = res.players.filter(p => p.side === s), oppP = res.players.filter(p => p.side === o);
  const sh = res.events.filter(e => SHOT.has(e.type));
  return {
    pts: res.score[s] > res.score[o] ? 3 : res.score[s] === res.score[o] ? 1 : 0, gf: res.score[s], ga: res.score[o], xf: res.stats[s].xg, xa: res.stats[o].xg,
    convF: res.stats[s].xg ? res.score[s] - res.stats[s].xg : 0, convA: res.score[o] - res.stats[o].xg,
    passAcc: mineP.reduce((t, p) => t + p.passOk, 0) / Math.max(1, mineP.reduce((t, p) => t + p.passes, 0)),
    oppPassAcc: oppP.reduce((t, p) => t + p.passOk, 0) / Math.max(1, oppP.reduce((t, p) => t + p.passes, 0)),
    yel: mineP.reduce((t, p) => t + p.yellow, 0), inj: mineP.filter(p => p.injured).length,
    wins: mineP.reduce((t, p) => t + p.tackles + p.ints, 0), endFit: mean(mineP.filter(p => p.out == null).map(p => p.endFit)),
    wideXf: sh.filter(e => e.side === s && e.lane !== 'centre').reduce((t, e) => t + e.xg, 0),
    aerial: mineP.reduce((t, p) => t + p.aer, 0), headXf: sh.filter(e => e.side === s && e.header).reduce((t, e) => t + e.xg, 0),
    lateXf: sh.filter(e => e.side === s && e.min > 70).reduce((t, e) => t + e.xg, 0), lateXa: sh.filter(e => e.side === o && e.min > 70).reduce((t, e) => t + e.xg, 0),
    poss: res.stats[s].poss, ctrXf: res.stats[s].byType.counter.xg, ctrXa: res.stats[o].byType.counter.xg, prsXf: res.stats[s].byType.press.xg, prsXa: res.stats[o].byType.press.xg, dirXf: res.stats[s].byType.direct.xg,
  };
}
const side = (b, sel, tactics, extra = {}) => ({ players: extra.players || sel.players, xi: sel.xi, subs: sel.subs, tactics, ...extra });
const withAttr = (ps, ids, f) => ps.map(p => (ids.has(p.id) ? f({ ...p, attr: { ...p.attr } }) : p));
const roleIds = (sel, roles) => new Set(FORMATIONS[sel.tactics.formation].map((r, k) => (roles.includes(r[0]) ? sel.xi[k] : null)).filter(Boolean));
const EXPS = {
  'Fit XI (100) vs tired XI (72)': i => { const b = expBase(i, 'fit'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics);
    const set = f => b.mp.map(p => ({ ...p, fitness: f }));
    return [runPair(b, side(b, b.ms, b.ms.tactics, { players: set(72) }), opp), runPair(b, side(b, b.ms, b.ms.tactics, { players: set(100) }), opp)]; },
  'Natural positions vs players out of position': i => { const b = expBase(i, 'pos'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics);
    const f = FORMATIONS[b.ms.tactics.formation], out = f.map((r, k) => k).filter(k => f[k][0] !== 'GK'), xi = [...b.ms.xi];
    // Rotate the outfield players through each other's positions (a defender up front, a striker at the back...).
    const rot = out.map((k, j) => b.ms.xi[out[(j + 4) % out.length]]); out.forEach((k, j) => (xi[k] = rot[j]));
    return [runPair(b, { players: b.mp, xi, subs: b.ms.subs, tactics: b.ms.tactics }, opp), runPair(b, side(b, b.ms, b.ms.tactics, { players: b.mp }), opp)]; },
  'Strong keeper (+15) vs weak keeper (-15)': i => { const b = expBase(i, 'gk'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics), gk = new Set([b.ms.xi[0]]);
    const g = dv => b.mp.map(p => (gk.has(p.id) ? { ...p, gk: Math.max(20, Math.min(95, p.gk + dv)) } : p));
    return [runPair(b, side(b, b.ms, b.ms.tactics, { players: g(-15) }), opp), runPair(b, side(b, b.ms, b.ms.tactics, { players: g(15) }), opp)]; },
  'Strong finishers (+15 attack) vs weak (-15)': i => { const b = expBase(i, 'fin'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics), ids = roleIds(b.ms, ['ST', 'AM', 'WG']);
    const g = dv => withAttr(b.mp, ids, p => { p.attr.att = Math.max(20, Math.min(95, p.attr.att + dv)); return p; });
    return [runPair(b, side(b, b.ms, b.ms.tactics, { players: g(-15) }), opp), runPair(b, side(b, b.ms, b.ms.tactics, { players: g(15) }), opp)]; },
  // Phase 4b: traits (everyone else on the side has none, so only the trait differs) and the crowd.
  ...Object.fromEntries([['Flair attackers (ST/AM/WG) vs none', 'flair', ['ST', 'AM', 'WG']], ['Hot-headed defenders vs none', 'hothead', ['CB', 'FB', 'WB', 'DM']],
    ['Tireless XI vs none', 'tireless', null], ['Big-moment XI vs none', 'clutch', null], ['Leader at centre-back vs none', 'leader', ['CB']], ['Injury-prone XI vs none', 'fragile', null], ['Erratic XI vs consistent XI', 'erratic', null]].map(([name, tr, roles]) => [`Traits: ${name}`, i => {
    const b = expBase(i, 'tr' + tr), opp = side(b, { players: b.opp.map(p => ({ ...p, traits: [] })), ...b.os }, b.os.tactics);
    let ids = roles ? new Set(roleIds(b.ms, roles)) : new Set(b.ms.xi); if (roles?.[0] === 'CB') ids = new Set([...ids].slice(0, 1));
    const base = tr === 'erratic' ? ['consistent'] : [];
    const set = on => b.mp.map(p => ({ ...p, traits: on && ids.has(p.id) ? [tr] : ids.has(p.id) ? base : [] }));
    return [runPair(b, side(b, b.ms, b.ms.tactics, { players: set(false) }), opp), runPair(b, side(b, b.ms, b.ms.tactics, { players: set(true) }), opp)]; }])),
  'Crowd: big home crowd (ground 1.6x typical) vs small (0.6x)': i => { const b = { ...expBase(i, 'crowd'), home: true }, opp = side(b, { players: b.opp, ...b.os }, b.os.tactics);
    const cap = k => ({ ...side(b, b.ms, b.ms.tactics, { players: b.mp }), club: { ...b.me, capacity: Math.round([40000, 19000, 11000, 6500][b.me.division] * k) } });
    return [runPair(b, cap(0.6), opp), runPair(b, cap(1.6), opp)]; },
  'High press vs low press': i => { const b = expBase(i, 'press'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics);
    return [runPair(b, side(b, b.ms, { ...b.ms.tactics, press: 'Low' }, { players: b.mp }), opp), runPair(b, side(b, b.ms, { ...b.ms.tactics, press: 'High' }, { players: b.mp }), opp)]; },
  'Attacking vs balanced mentality': i => { const b = expBase(i, 'ment'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics);
    return [runPair(b, side(b, b.ms, { ...b.ms.tactics, mentality: 'Balanced' }, { players: b.mp }), opp), runPair(b, side(b, b.ms, { ...b.ms.tactics, mentality: 'Attacking' }, { players: b.mp }), opp)]; },
  'Defensive vs balanced mentality': i => { const b = expBase(i, 'ment'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics);
    return [runPair(b, side(b, b.ms, { ...b.ms.tactics, mentality: 'Balanced' }, { players: b.mp }), opp), runPair(b, side(b, b.ms, { ...b.ms.tactics, mentality: 'Defensive' }, { players: b.mp }), opp)]; },
  'Fresh wingers vs tired full-backs (their FBs at 60 vs 100)': i => { const b = expBase(i, 'wing'), fb = roleIds(b.os, ['FB', 'WB']);
    const o = f => side(b, { players: b.opp, ...b.os }, b.os.tactics, { players: b.opp.map(p => (fb.has(p.id) ? { ...p, fitness: f } : p)) });
    return [runPair(b, side(b, b.ms, b.ms.tactics, { players: b.mp }), o(100)), runPair(b, side(b, b.ms, b.ms.tactics, { players: b.mp }), o(60))]; },
  'Substitutions made vs none': i => { const b = expBase(i, 'subs'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics);
    return [runPair(b, { ...side(b, b.ms, b.ms.tactics, { players: b.mp }), auto: { subs: false, tactics: false } }, opp), runPair(b, side(b, b.ms, b.ms.tactics, { players: b.mp }), opp)]; },
  'Stronger squad (+5 all attributes) vs weaker (-5)': i => { const b = expBase(i, 'str'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics), all = new Set(b.mp.map(p => p.id));
    const g = dv => withAttr(b.mp, all, p => { for (const k of Object.keys(p.attr)) p.attr[k] = Math.max(15, Math.min(97, p.attr[k] + dv)); p.gk = Math.max(15, Math.min(97, p.gk + dv)); return p; });
    return [runPair(b, side(b, b.ms, b.ms.tactics, { players: g(-5) }), opp), runPair(b, side(b, b.ms, b.ms.tactics, { players: g(5) }), opp)]; },
  ...Object.fromEntries(OPTIONS.style.slice(1).map(sty => [`Style: ${sty} vs Balanced`, i => { const b = expBase(i, 'style'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics);
    return [runPair(b, side(b, b.ms, { ...b.ms.tactics, style: 'Balanced' }, { players: b.mp }), opp), runPair(b, side(b, b.ms, { ...b.ms.tactics, style: sty }, { players: b.mp }), opp)]; }])),
  // Suitability: does the same squad change matter more under one style than another?
  ...Object.fromEntries(['Balanced', 'Tiki-taka', 'Possession'].map(sty => [`Fit: ${sty}, passers +8 vs -8`, i => { const b = expBase(i, 'suit'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics), all = new Set(b.mp.map(p => p.id));
    const g = dv => withAttr(b.mp, all, p => { p.attr.pas = Math.max(15, Math.min(97, p.attr.pas + dv)); return p; });
    return [runPair(b, side(b, b.ms, { ...b.ms.tactics, style: sty }, { players: g(-8) }), opp), runPair(b, side(b, b.ms, { ...b.ms.tactics, style: sty }, { players: g(8) }), opp)]; }])),
  ...Object.fromEntries(['Balanced', 'Counter-attacking'].map(sty => [`Fit: ${sty}, forwards' pace +10 vs -10`, i => { const b = expBase(i, 'suit2'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics), ids = roleIds(b.ms, ['ST', 'WG', 'AM', 'WM']);
    const g = dv => withAttr(b.mp, ids, p => { p.attr.pac = Math.max(15, Math.min(97, p.attr.pac + dv)); return p; });
    return [runPair(b, side(b, b.ms, { ...b.ms.tactics, style: sty }, { players: g(-10) }), opp), runPair(b, side(b, b.ms, { ...b.ms.tactics, style: sty }, { players: g(10) }), opp)]; }])),
  ...Object.fromEntries(['Low block', 'Counter-attacking'].map(sty => [`Underdog (own squad -6): ${sty} vs Balanced`, i => { const b = expBase(i, 'dog'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics), all = new Set(b.mp.map(p => p.id));
    const weak = withAttr(b.mp, all, p => { for (const k of Object.keys(p.attr)) p.attr[k] = Math.max(15, p.attr[k] - 6); p.gk = Math.max(15, p.gk - 6); return p; });
    return [runPair(b, side(b, b.ms, { ...b.ms.tactics, style: 'Balanced' }, { players: weak }), opp), runPair(b, side(b, b.ms, { ...b.ms.tactics, style: sty }, { players: weak }), opp)]; }])),
  'Familiarity: settled vs new (formation, style and players all new)': i => { const b = expBase(i, 'fam'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics), t = b.ms.tactics;
    const mk = (fam, n) => ({ club: { ...b.me, fam: { f: { [t.formation]: fam }, s: { [t.style]: fam } } }, players: b.mp.map(p => ({ ...p, chem: { club: b.me.id, n } })) });
    const A = mk(0.45, 0), B = mk(1, 20);
    return [runPair(b, { ...side(b, b.ms, t, { players: A.players }), club: A.club }, opp), runPair(b, { ...side(b, b.ms, t, { players: B.players }), club: B.club }, opp)]; },
  'Home vs away (same match, venue swapped)': i => { const b = expBase(i, 'home'), opp = side(b, { players: b.opp, ...b.os }, b.os.tactics), me = side(b, b.ms, b.ms.tactics, { players: b.mp });
    return [runPair({ ...b, home: false }, me, opp), runPair({ ...b, home: true }, me, opp)]; },
};
const EXP_METRICS = { pts: 'points', yel: 'yellow cards', inj: 'injuries', poss: 'possession %', ctrXf: 'counter xG for', ctrXa: 'counter xG against', prsXf: 'press-win xG for', prsXa: 'press-win xG against', dirXf: 'long-ball xG for', xf: 'xG for', xa: 'xG against', convF: 'goals − xG (for)', convA: 'goals − xG (against)', passAcc: 'pass accuracy', oppPassAcc: 'their pass accuracy', wins: 'tackles+interceptions', endFit: 'fitness at the end', wideXf: 'xG from wide', lateXf: 'xG after 70\'', lateXa: 'xG against after 70\'' };

// ---------- worker plumbing ----------
if (!isMainThread) {
  const { job, items } = workerData; const out = [];
  for (const it of items) out.push(JOBS[job](it));
  parentPort.postMessage(out);
}
async function runAll(job, items) {
  const k = Math.min(cpus().length, items.length), chunks = Array.from({ length: k }, () => []);
  items.forEach((it, j) => chunks[j % k].push(it));
  const parts = await Promise.all(chunks.map(c => new Promise((ok, bad) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { job, items: c } }); w.on('message', ok); w.on('error', bad); })));
  return parts.flat();
}
function save(mode, json, rows) {
  mkdirSync('diag-out', { recursive: true });
  writeFileSync(`diag-out/${mode}.json`, JSON.stringify({ engine: ENGINE_VERSION, at: new Date().toISOString(), ...json }, null, 1));
  if (rows?.length) writeFileSync(`diag-out/${mode}.csv`, [Object.keys(rows[0]).join(','), ...rows.map(r => Object.values(r).map(v => (typeof v === 'string' && v.includes(',') ? `"${v}"` : v)).join(','))].join('\n'));
}
let bench = null; try { bench = JSON.parse(readFileSync(new URL('../data/benchmarks.json', import.meta.url))); } catch { /* optional */ }

// ---------- modes ----------
async function baseline(n) {
  const t0 = Date.now(), recs = await runAll('baseline', Array.from({ length: n * 4 }, (_, i) => ({ i })));
  const ms = (Date.now() - t0) / recs.length;
  const rows = [];
  console.log(`Engine ${ENGINE_VERSION} · ${recs.length.toLocaleString()} matches · ${ms.toFixed(1)} ms/match (all cores)\n`);
  for (let d = 0; d < 4; d++) {
    const R = recs.filter(r => r.d === d), B = bench?.divisions?.[d];
    const g = R.map(r => r.hg + r.ag), side2 = f => R.flatMap(r => [f(r, 0), f(r, 1)]);
    const fav = R.filter(r => r.gap !== 0).map(r => (r.gap > 0 ? r.hg < r.ag : r.ag < r.hg) ? 1 : 0);
    const allGoals = R.flatMap(r => r.gm);
    const M = {
      goalsPerMatch: ci(g), homeWin: ci(R.map(r => +(r.hg > r.ag))), draw: ci(R.map(r => +(r.hg === r.ag))), awayWin: ci(R.map(r => +(r.hg < r.ag))),
      nilNil: ci(R.map(r => +(r.hg + r.ag === 0))), btts: ci(R.map(r => +(r.hg > 0 && r.ag > 0))), over25: ci(g.map(x => +(x > 2.5))),
      cleanSheetPerTeam: ci(side2((r, s) => +((s ? r.hg : r.ag) === 0))), homeGoals: ci(R.map(r => r.hg)), awayGoals: ci(R.map(r => r.ag)),
      shotsPerTeam: ci(side2((r, s) => r.sh[s])), onTargetPerTeam: ci(side2((r, s) => r.ot[s])),
      cornersPerMatch: ci(R.map(r => r.cor)), foulsPerMatch: ci(R.map(r => r.fouls)), yellowsPerMatch: ci(R.map(r => r.y)), redsPerMatch: ci(R.map(r => r.r)),
      firstHalfGoalShare: [allGoals.filter(([m]) => m <= 45).length / Math.max(1, allGoals.length), NaN],
      favouriteLose: ci(fav),
    };
    const X = { xgPerMatch: ci(R.map(r => r.xg[0] + r.xg[1])), goalsOverXg: [mean(g) / mean(R.map(r => r.xg[0] + r.xg[1])), NaN], pensPerMatch: ci(R.map(r => r.pens)), penConv: [R.reduce((t, r) => t + r.penGoals, 0) / Math.max(1, R.reduce((t, r) => t + r.pens, 0)), NaN],
      setPieceGoalShare: [R.reduce((t, r) => t + r.spGoals, 0) / Math.max(1, allGoals.length), NaN], bigChancesPerMatch: ci(R.map(r => r.big)), possSd: [Math.sqrt(mean(R.map(r => (r.poss - 50) ** 2))), NaN],
      goalsAfter75Share: [allGoals.filter(([m]) => m > 75).length / Math.max(1, allGoals.length), NaN], injuriesPerMatch: ci(R.map(r => r.inj)), inconsistent: [R.filter(r => !r.consistent).length, NaN] };
    console.log(`${DIVS[d]} (${R.length} matches)`.padEnd(40) + 'engine'.padEnd(22) + 'real (football-data.co.uk)'.padEnd(24) + 'verdict');
    for (const [k, v] of Object.entries(M)) {
      const real = B?.[k], rv = Array.isArray(real) ? real : real != null ? [real, 0] : null, isP = /Win|draw|nilNil|btts|over25|cleanSheet|Share|favourite/i.test(k);
      const f = x => (isP ? pct(x) : fmt(x)), tol = isP ? 0.03 : Math.max(0.1 * (rv?.[0] ?? 1), 0.05);
      const ok = !rv ? '' : Math.abs(v[0] - rv[0]) <= tol ? 'ok' : v[0] > rv[0] ? 'HIGH' : 'LOW';
      console.log(`  ${k.padEnd(36)}${f(v).padEnd(22)}${(rv ? f(rv) : '–').padEnd(24)}${ok}`);
      rows.push({ division: DIVS[d], metric: k, engine: +v[0].toFixed(4), engineCI: isNaN(v[1]) ? '' : +v[1].toFixed(4), real: rv ? rv[0] : '', realCI: rv ? rv[1] : '', verdict: ok });
    }
    for (const [k, v] of Object.entries(X)) { console.log(`  ${k.padEnd(36)}${(Number.isInteger(v[0]) ? String(v[0]) : /Share|Conv/.test(k) ? pct(v) : fmt(v)).padEnd(22)}(engine only)`); rows.push({ division: DIVS[d], metric: k, engine: +v[0].toFixed(4), engineCI: isNaN(v[1]) ? '' : +v[1].toFixed(4), real: '', realCI: '', verdict: '' }); }
    console.log('');
  }
  // Strength: how often the side rated higher wins, by gap
  console.log('Result by rating gap (home − away), all divisions: n, home W/D/L');
  for (const lo of [-9, -6, -3, 0, 3, 6, 9]) { const R = recs.filter(r => r.gap >= lo - 1.5 && r.gap < lo + 1.5); if (R.length < 30) continue; console.log(`  ${String(lo).padStart(3)}: ${String(R.length).padStart(6)}  ${(mean(R.map(r => +(r.hg > r.ag))) * 100).toFixed(1)}% / ${(mean(R.map(r => +(r.hg === r.ag))) * 100).toFixed(1)}% / ${(mean(R.map(r => +(r.hg < r.ag))) * 100).toFixed(1)}%`); }
  save('baseline', { matchesPerDivision: n, msPerMatch: ms, rows }, rows);
  writeFileSync('diag-out/baseline-matches.json', JSON.stringify(recs));
}

async function seasons(n) {
  const all = await runAll('seasons', Array.from({ length: n }, (_, i) => ({ i })));
  const rows = [];
  console.log(`Engine ${ENGINE_VERSION} · ${n} full careers (one league season each, ${LEAGUE_ROUNDS} rounds, 20 clubs per division)\n`);
  const longest = (r, v) => { let b = 0, c = 0; for (const x of r) { c = x === v ? c + 1 : 0; b = Math.max(b, c); } return b; };
  const lag1 = r => { const m = mean(r), a = r.slice(1).map((x, j) => (x - m) * (r[j] - m)), v = mean(r.map(x => (x - m) ** 2)); return v ? mean(a) / v : 0; };
  for (let d = 0; d < 4; d++) {
    const S = all.flat().filter(x => x.d === d), B = bench?.divisions?.[d], games = LEAGUE_ROUNDS;
    const champ = S.map(s => Math.max(...s.teams.map(t => t.res.reduce((a, b) => a + b, 0))) / games);
    const bottom = S.map(s => Math.min(...s.teams.map(t => t.res.reduce((a, b) => a + b, 0))) / games);
    const spread = S.map(s => { const p = s.teams.map(t => mean(t.res)), m = mean(p); return Math.sqrt(mean(p.map(x => (x - m) ** 2))); });
    // Streaks against chance: the same results in a random order (per team) give the streak lengths luck alone would.
    const rng = stream('shuffle', d); const shuf = r => { const a = [...r]; for (let k = a.length - 1; k > 0; k--) { const j = rng.int(0, k); [a[k], a[j]] = [a[j], a[k]]; } return a; };
    const teams = S.flatMap(s => s.teams);
    const winS = mean(teams.map(t => longest(t.res, 3))), winShuf = mean(teams.map(t => mean([0, 1, 2, 3, 4].map(() => longest(shuf(t.res), 3)))));
    const loseS = mean(teams.map(t => longest(t.res, 0))), loseShuf = mean(teams.map(t => mean([0, 1, 2, 3, 4].map(() => longest(shuf(t.res), 0)))));
    const ac = ci(teams.map(t => lag1(t.res)));
    // Strength rank vs finishing rank
    const rankCorr = mean(S.map(s => { const byS = [...s.teams].sort((a, b) => b.strength - a.strength).map(t => t), pts = t => t.res.reduce((a, b) => a + b, 0); const byP = [...s.teams].sort((a, b) => pts(b) - pts(a)); const rs = new Map(byS.map((t, k) => [t, k])), rp = new Map(byP.map((t, k) => [t, k])), n2 = s.teams.length; return 1 - 6 * s.teams.reduce((t, x) => t + (rs.get(x) - rp.get(x)) ** 2, 0) / (n2 * (n2 * n2 - 1)); }));
    const topWins = mean(S.map(s => { const best = [...s.teams].sort((a, b) => b.strength - a.strength)[0], pts = t => t.res.reduce((a, b) => a + b, 0); return +(pts(best) === Math.max(...s.teams.map(pts))); }));
    const realChamp = B ? B.championPoints[0] / 46 : null, realBottom = B ? B.bottomPoints[0] / 46 : null; // EFL: 24 clubs, 46 games
    if (d === 0 && B) { /* Premier League: 20 clubs, 38 games */ }
    const rc = B ? (d === 0 ? B.championPoints[0] / 38 : realChamp) : null, rb = B ? (d === 0 ? B.bottomPoints[0] / 38 : realBottom) : null;
    console.log(`${DIVS[d]}`);
    const line = (k, v, r) => { console.log(`  ${k.padEnd(44)}${v.padEnd(18)}${r ?? ''}`); rows.push({ division: DIVS[d], metric: k, engine: v, real: r ?? '' }); };
    line('champion points per game', fmt(ci(champ)), rc != null ? `real ${rc.toFixed(2)}` : '');
    line('bottom club points per game', fmt(ci(bottom)), rb != null ? `real ${rb.toFixed(2)}` : '');
    line('spread of points per game (sd)', fmt(ci(spread), 3), B ? `real ${B.ppgSpread[0].toFixed(3)}` : '');
    line('strongest club wins the league', `${(topWins * 100).toFixed(0)}%`, '');
    line('strength rank vs final rank (Spearman)', topWins >= 0 ? rankCorr.toFixed(2) : '', '');
    // Points per game by strength rank (1 = strongest): what the board should expect from a squad of that rank.
    const byRank = Array.from({ length: 20 }, (_, r) => mean(S.map(s => mean([...s.teams].sort((a, b) => b.strength - a.strength)[r].res))));
    line('ppg by strength rank 1 / 5 / 10 / 15 / 20', [0, 4, 9, 14, 19].map(r => byRank[r].toFixed(2)).join(' / '), `board expects ${[1, 5, 10, 15, 20].map(r => expectedPpg(r, d).toFixed(2)).join(' / ')}`);
    line('longest winning run (actual / same results shuffled)', `${winS.toFixed(2)} / ${winShuf.toFixed(2)}`, 'equal = no momentum effect');
    line('longest losing run (actual / shuffled)', `${loseS.toFixed(2)} / ${loseShuf.toFixed(2)}`, '');
    line('result autocorrelation, game to game', fmt(ac, 3), 'within ±noise of 0 = results independent');
    console.log('');
  }
  save('seasons', { careers: n, rows }, rows);
}

async function fairness(n) {
  const R = await runAll('fairness', Array.from({ length: n }, (_, i) => ({ i })));
  const res = k => ({ w: ci(R.map(r => +(r[k][0] > r[k][1]))), l: ci(R.map(r => +(r[k][0] < r[k][1]))), gd: ci(R.map(r => r[k][0] - r[k][1])) });
  const N = res('neutral'), H = res('home'), U = res('user');
  console.log(`Engine ${ENGINE_VERSION} · ${n} mirror matches (a club against an identical copy of itself)\n`);
  console.log(`  neutral ground: first side wins ${pct(N.w)}, second side wins ${pct(N.l)}, goal difference ${fmt(N.gd)}  (expect equal, 0)`);
  console.log(`  manual-subs sides: first ${pct(U.w)}, second ${pct(U.l)}, goal difference ${fmt(U.gd)}  (expect equal, 0)`);
  console.log(`  home vs away: home wins ${pct(H.w)}, away wins ${pct(H.l)}, home goal difference ${fmt(H.gd)}`);
  // After-scoring and late-goal checks from the baseline sample.
  const B = await runAll('baseline', Array.from({ length: Math.max(4000, n) }, (_, i) => ({ i })));
  let after = 0, scored = 0; const window = new Array(18).fill(0); let teamWindows = 0;
  for (const r of B) {
    for (const [m, s] of r.gm) { if (m > 85) continue; scored++; if (r.gm.some(([m2, s2]) => s2 !== s && m2 > m && m2 <= m + 5)) after++; }
    for (const [m] of r.gm) window[Math.min(17, Math.floor((m - 1) / 5))]++;
    teamWindows += 2;
  }
  // Base rate: chance a given team scores in a given 5-minute window, averaged over the match.
  const base = mean(window.slice(0, 17)) / (B.length * 2);
  console.log(`\n  team concedes within 5 minutes of scoring: ${(after / scored * 100).toFixed(1)}%  vs any team scoring in a 5-minute window ${(base * 100).toFixed(1)}%  (much higher = artificial)`);
  let tacAfter = 0, tacN = 0; for (const r of B) for (const [m, s] of r.tac) { if (m > 85) continue; tacN++; if (r.gm.some(([m2, s2]) => s2 !== s && m2 > m && m2 <= m + 5)) tacAfter++; }
  console.log(`  side concedes within 5 minutes of an AI tactical change: ${(tacAfter / Math.max(1, tacN) * 100).toFixed(1)}% (n=${tacN})`);
  const tot = window.reduce((a, b) => a + b, 0);
  console.log(`  goals by 15 minutes: ${[0, 1, 2, 3, 4, 5].map(k => `${k * 15 + 1}–${k * 15 + 15}: ${((window[k * 3] + window[k * 3 + 1] + window[k * 3 + 2]) / tot * 100).toFixed(1)}%`).join('  ')}`);
  const heavy = d => mean(B.filter(r => r.d === d && Math.abs(r.gap) >= 6).map(r => +(Math.abs(r.hg - r.ag) >= 4 && Math.sign(r.hg - r.ag) === Math.sign(r.gap))));
  console.log(`  heavy defeats (4+ goals) for clear underdogs (gap ≥ 6): ${[0, 1, 2, 3].map(d => `${DIVS[d]} ${(heavy(d) * 100).toFixed(1)}%`).join(', ')}`);
  save('fairness', { neutral: N, user: U, home: H, afterScoring: after / scored, baseWindow: base, afterTactic: tacAfter / Math.max(1, tacN), timing: window });
}

async function experiments(n) {
  const names = Object.keys(EXPS).filter(k => !process.env.EXP || k.toLowerCase().includes(process.env.EXP.toLowerCase())), rows = [];
  console.log(`Engine ${ENGINE_VERSION} · paired-seed experiments, ${n} pairs each (the same match played twice, one decision changed)\n`);
  for (const name of names) {
    const P = await runAll('experiments', Array.from({ length: n }, (_, i) => ({ i, name })));
    console.log(name);
    for (const [k, label] of Object.entries(EXP_METRICS)) {
      const d = ci(P.map(([a, b]) => b[k] - a[k])), base = mean(P.map(([a]) => a[k]));
      if (!isFinite(d[0]) || Math.abs(base) < 1e-9 && Math.abs(d[0]) < 1e-9) continue;
      const sig = Math.abs(d[0]) > d[1] ? '*' : ' ';
      console.log(`  ${label.padEnd(26)} ${base.toFixed(3).padStart(8)} → ${(base + d[0]).toFixed(3).padStart(8)}   change ${d[0] >= 0 ? '+' : ''}${d[0].toFixed(3)} ±${d[1].toFixed(3)} ${sig}`);
      rows.push({ experiment: name, metric: label, A: +base.toFixed(4), B: +(base + d[0]).toFixed(4), change: +d[0].toFixed(4), ci95: +d[1].toFixed(4), significant: sig === '*' });
    }
    const w = P.map(([a, b]) => b.pts - a.pts); console.log(`  B better ${(mean(w.map(x => +(x > 0))) * 100).toFixed(0)}% · same ${(mean(w.map(x => +(x === 0))) * 100).toFixed(0)}% · worse ${(mean(w.map(x => +(x < 0))) * 100).toFixed(0)}% of pairs\n`);
  }
  save('experiments', { pairs: n, rows }, rows);
}

/** Style against style. Each cell: points for style X minus points for Balanced in the same match, opponent fixed. */
async function stylegrid(n) {
  const S = OPTIONS.style, P = await runAll('stylegrid', Array.from({ length: n }, (_, i) => ({ i })));
  console.log(`Engine ${ENGINE_VERSION} · style grid, ${n} samples (each one match played with all ${S.length} styles)\n`);
  const cell = (rows, X, k = 0) => ci(rows.map(r => r.out[X][k] - r.out.Balanced[k]));
  const f = ([m, e]) => `${m >= 0 ? '+' : ''}${m.toFixed(2)}${Math.abs(m) > e ? '*' : ' '}`;
  const table = (title, groups) => {
    console.log(title); console.log('  ' + 'style'.padEnd(18) + groups.map(([g]) => g.slice(0, 10).padStart(11)).join(''));
    for (const X of S.slice(1)) console.log('  ' + X.padEnd(18) + groups.map(([, rows]) => (rows.length > 30 ? f(cell(rows, X)) : '  -').padStart(11)).join(''));
    console.log('  ' + 'n'.padEnd(18) + groups.map(([, rows]) => String(rows.length).padStart(11)).join('') + '\n');
  };
  table('Points vs Balanced, by the opponent\'s style (* = 95% interval excludes 0)', [['all', P], ...S.map(Y => [Y, P.filter(r => r.Y === Y)])]);
  table('By strength gap (your XI minus theirs)', [['underdog<-3', P.filter(r => r.gap < -3)], ['even', P.filter(r => Math.abs(r.gap) <= 3)], ['favour>3', P.filter(r => r.gap > 3)]]);
  console.log('By squad fit (styleSuits): points vs Balanced when the squad suits the style / does not');
  for (const X of S.slice(1)) { const y = P.filter(r => r.suits[X]), no = P.filter(r => !r.suits[X]); console.log(`  ${X.padEnd(18)} suits ${y.length > 30 ? f(cell(y, X)) : '  -'} (n ${y.length})   not ${no.length > 30 ? f(cell(no, X)) : '  -'} (n ${no.length})`); }
  console.log('\nBy the match-up the style relies on (your edge over this opponent: bottom / middle / top third)');
  for (const X of S.slice(1)) { const v = P.map(r => r.edge[X]).sort((a, b) => a - b), lo = v[Math.floor(v.length / 3)], hi = v[Math.floor(2 * v.length / 3)];
    const g = [P.filter(r => r.edge[X] < lo), P.filter(r => r.edge[X] >= lo && r.edge[X] < hi), P.filter(r => r.edge[X] >= hi)];
    console.log(`  ${X.padEnd(18)} ${g.map(rows => f(cell(rows, X)).padStart(7)).join(' ')}   (edge cut points ${lo.toFixed(1)} / ${hi.toFixed(1)})`); }
  console.log('\nWhat each style does to the match (mean over all samples; goal-difference spread = how much it gambles)');
  console.log('  ' + 'style'.padEnd(18) + 'pts'.padStart(7) + 'xG for'.padStart(8) + 'xG ag'.padStart(8) + 'poss'.padStart(7) + 'GD sd'.padStart(7));
  for (const X of S) { const m = k => mean(P.map(r => r.out[X][k])), gd = P.map(r => r.out[X][1]), sd = Math.sqrt(mean(gd.map(x => (x - mean(gd)) ** 2)));
    console.log('  ' + X.padEnd(18) + m(0).toFixed(3).padStart(7) + m(2).toFixed(2).padStart(8) + m(3).toFixed(2).padStart(8) + m(4).toFixed(1).padStart(7) + sd.toFixed(2).padStart(7)); }
  save('stylegrid', { samples: n, rows: P.length }, S.slice(1).flatMap(X => S.map(Y => { const c = cell(P.filter(r => r.Y === Y), X); return { style: X, vs: Y, pts: +c[0].toFixed(3), ci95: +c[1].toFixed(3) }; })));
}

function trace(seed) {
  const { cfg } = aiMatchCfg(+seed || 0, 3, 'trace'); cfg.seed = String(seed);
  const st = createMatch(cfg); st.trace = [];
  const res = finish(st), names = [cfg.home.club.name, cfg.away.club.name];
  console.log(`${names[0]} ${res.score[0]}–${res.score[1]} ${names[1]}   xG ${res.stats[0].xg}–${res.stats[1].xg}   seed ${cfg.seed}\n`);
  const tr = new Map(st.trace.map(t => [t.id, t]));
  for (const e of res.events) {
    if (['attack', 'corner'].includes(e.type)) continue;
    const t = e.id != null && tr.get(e.id);
    const why = t ? `  [xG ${t.xg.toFixed(3)} × finishing/keeper ${t.f.toFixed(2)} (shooter ${t.fin.toFixed(1)}, keeper ${t.gk.toFixed(1)}) = P(goal) ${t.p.toFixed(3)}; defenders tight ${t.tight}, close ${t.close}, in lane ${t.lane}${t.header ? ', header' : ''}${t.pen ? ', penalty' : ''}]` : '';
    console.log(`${String(e.min).padStart(3)}'  ${e.type.padEnd(7)} ${names[e.side] ?? ''} ${e.name ?? ''}${e.xg != null ? ` (${e.atype}, ${e.lane})` : ''}${why}`);
  }
}

if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, arg] = process.argv.slice(2);
  if (mode === 'baseline') await baseline(+arg || 2500);
  else if (mode === 'seasons') await seasons(+arg || 8);
  else if (mode === 'fairness') await fairness(+arg || 4000);
  else if (mode === 'experiments') await experiments(+arg || 1500);
  else if (mode === 'stylegrid') await stylegrid(+arg || 4000);
  else if (mode === 'trace') trace(arg ?? '1');
  else console.log('modes: baseline [n] | seasons [n] | fairness [n] | experiments [n] | trace <seed>');
}
