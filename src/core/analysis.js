// Tactical analysis. Pure functions over match events and the per-phase log; no DOM, no randomness.
// Everything is computed from what the engine recorded: shots (with their position and xG), goals, cards,
// substitutions, tactical changes and possession per five-minute phase. Nothing here is positional
// tracking: the engine does not simulate player positions, so there are no heatmaps or passing networks.
import { indexEvents, momentumAt } from './momentum.js';
import { FORMATIONS, formationLabel } from './player.js';

const SHOT = new Set(['goal', 'save', 'miss', 'block']);
const r2 = v => Math.round(v * 100) / 100;
export const per90 = (v, mins) => (mins > 0 ? v * 90 / mins : 0);

/** One-line description of a set of tactics. */
export const setupLabel = t => `${formationLabel(t.formation)} · ${t.mentality} · ${t.style} · ${t.press} press · ${t.width} width`;
const DIM = { formation: 'formation', mentality: 'mentality', style: 'style', press: 'pressing', width: 'width' };
/** What a tactical change changed, in words. */
export function changeWords(e) {
  if (e.type === 'sub') return `${e.name} on for ${e.name2}`;
  const d = Object.keys(DIM).filter(k => e.from[k] !== e.to[k]).map(k => (k === 'formation' ? formationLabel(e.to[k]) : `${e.to[k]} ${DIM[k]}`));
  return d.length ? d.join(', ') : 'Tactics confirmed';
}

/**
 * Tactical phases for side u: the match split at each change that side made (tactics or substitutions),
 * up to minute `upTo`. A change at minute M applies from minute M+1, the next five-minute phase.
 * start: that side's tactics at kick-off.
 */
export function phases(events, log, u, start, upTo = 90) {
  const evs = [...events].sort((a, b) => a.id - b.id), idx = indexEvents(events);
  const mine = evs.filter(e => e.side === u && (e.type === 'tactic' || e.type === 'sub') && e.min < upTo);
  const cuts = [...new Set(mine.map(e => e.min))].sort((a, b) => a - b);
  const bounds = [0, ...cuts.filter(m => m > 0), upTo].filter((v, i, a) => i === 0 || v > a[i - 1]);
  const out = [];
  let tac = { ...start };
  for (const e of mine) if (e.min === 0 && e.type === 'tactic') tac = { ...e.to };
  for (let i = 0; i < bounds.length - 1; i++) {
    const a = bounds[i], b = bounds[i + 1];
    const changes = i === 0 ? [] : mine.filter(e => e.min === a);
    for (const e of changes) if (e.type === 'tactic') tac = { ...e.to };
    const inn = e => e.min > a && e.min <= b;
    const shots = evs.filter(e => SHOT.has(e.type) && inn(e));
    const sum = (sd, f) => shots.filter(e => e.side === sd).reduce((t, e) => t + f(e), 0);
    let poss = 0, n = 0;
    for (let j = Math.floor(a / 5); j * 5 + 5 <= b && j < log.length; j++) { poss += u === 0 ? log[j].poss : 1 - log[j].poss; n++; }
    let mom = 0; for (let m = a + 1; m <= b; m++) mom += momentumAt(idx, log, m, u);
    const opp = evs.filter(e => e.side === 1 - u && (e.type === 'tactic' || e.type === 'sub') && e.min >= a && e.min < b);
    const reds = evs.filter(e => e.type === 'red' && inn(e));
    const goalsBefore = s => evs.filter(e => e.type === 'goal' && e.side === s && e.min <= a).length;
    out.push({
      from: a, to: b, mins: b - a, tactics: { ...tac }, changes,
      xf: r2(sum(u, e => e.xg)), xa: r2(sum(1 - u, e => e.xg)), sf: shots.filter(e => e.side === u).length, sa: shots.filter(e => e.side !== u).length,
      gf: shots.filter(e => e.side === u && e.type === 'goal').length, ga: shots.filter(e => e.side !== u && e.type === 'goal').length,
      poss: n ? Math.round(poss / n * 100) : null, mom: r2(mom / Math.max(1, b - a)),
      lead: goalsBefore(u) - goalsBefore(1 - u), oppChanges: opp, reds,
    });
  }
  return out;
}

/**
 * Each change: the spell before against the spell after, per 90 minutes, with the engine model's expectation
 * at the moment of the change and the things that make the comparison unfair. A before/after comparison inside
 * one match describes what happened; it is too noisy to prove what the change did (see test/analysis.mjs).
 */
export function impacts(ph, u, names) {
  const out = [];
  for (let k = 1; k < ph.length; k++) {
    const b = ph[k - 1], a = ph[k];
    const net = p => per90(p.xf - p.xa, p.mins);
    const proj = a.changes.filter(e => e.proj).map(e => e.proj);
    const expDelta = proj.length ? r2(proj.reduce((t, p) => t + (p[1][0] - p[1][1]) - (p[0][0] - p[0][1]), 0)) : null;
    const delta = r2(net(a) - net(b));
    const caveats = [];
    if (a.mins < 10) caveats.push('only a few minutes of evidence');
    if (a.lead !== b.lead) caveats.push(a.lead > b.lead ? 'you had scored, which changes how both sides play' : 'you had conceded, which changes how both sides play');
    if (a.oppChanges.length) caveats.push(`${names[1 - u]} also made changes`);
    if (a.reds.length) caveats.push('a red card in this spell');
    const verdict = a.mins < 10 ? 'Too early to tell' : delta >= 0.6 ? 'Better spell since' : delta <= -0.6 ? 'Worse spell since' : 'Similar since';
    out.push({ at: a.from, changes: a.changes, before: b, after: a, xfB: r2(per90(b.xf, b.mins)), xaB: r2(per90(b.xa, b.mins)), xfA: r2(per90(a.xf, a.mins)), xaA: r2(per90(a.xa, a.mins)), delta, expDelta, verdict, caveats });
  }
  return out;
}

/** Channel of a shot from its position, from the attacker's point of view. */
export const shotChannel = e => (e.x < 0.38 ? 'left' : e.x > 0.62 ? 'right' : 'centre');
/** Attacking zones: share of attacks (when known) and the shots, xG and goals from each channel. */
export function zones(events, side, lanes) {
  const z = Object.fromEntries(['left', 'centre', 'right'].map(k => [k, { shots: 0, xg: 0, goals: 0, share: null }]));
  for (const e of events) if (e.side === side && SHOT.has(e.type) && e.x != null) { const c = z[shotChannel(e)]; c.shots++; c.xg += e.xg; if (e.type === 'goal') c.goals++; }
  if (lanes && lanes.total > 0) for (const k of Object.keys(z)) z[k].share = lanes[k] / lanes.total;
  for (const k of Object.keys(z)) z[k].xg = r2(z[k].xg);
  return z;
}

/** Each side's best ten-minute spell by momentum. */
export function bestSpells(events, log, upTo = 90) {
  const idx = indexEvents(events), best = [{ v: -9 }, { v: -9 }];
  for (let s = 0; s + 10 <= upTo; s += 1) {
    let v = 0; for (let m = s + 1; m <= s + 10; m++) v += momentumAt(idx, log, m, 0);
    v /= 10;
    if (v > best[0].v) best[0] = { v, from: s, to: s + 10 };
    if (-v > best[1].v) best[1] = { v: -v, from: s, to: s + 10 };
  }
  return best.map(b => ({ ...b, v: r2(b.v) }));
}

/** The moments that decided the match: goals, big chances missed, big saves, red cards. */
export function keyMoments(events) {
  const out = [];
  for (const e of [...events].sort((a, b) => a.min - b.min || a.id - b.id)) {
    if (e.type === 'goal') out.push({ e, kind: 'goal', weight: 3 });
    else if (e.type === 'red') out.push({ e, kind: 'red', weight: 2.5 });
    else if (SHOT.has(e.type) && e.xg >= 0.3) out.push({ e, kind: e.type === 'save' ? 'save' : 'miss', weight: 1 + e.xg });
  }
  return out;
}

/** First half against second half, from side u's point of view. */
export function halves(events, log, u) {
  return [[0, 45], [45, 90]].map(([a, b]) => {
    const sh = events.filter(e => SHOT.has(e.type) && e.min > a && e.min <= b);
    const segs = log.slice(a / 5, b / 5);
    return {
      xf: r2(sh.filter(e => e.side === u).reduce((t, e) => t + e.xg, 0)), xa: r2(sh.filter(e => e.side !== u).reduce((t, e) => t + e.xg, 0)),
      sf: sh.filter(e => e.side === u).length, sa: sh.filter(e => e.side !== u).length,
      gf: sh.filter(e => e.side === u && e.type === 'goal').length, ga: sh.filter(e => e.side !== u && e.type === 'goal').length,
      poss: segs.length ? Math.round(segs.reduce((t, l) => t + (u === 0 ? l.poss : 1 - l.poss), 0) / segs.length * 100) : null,
    };
  });
}

/**
 * Shot heat: xG spread over a grid with a small Gaussian blur. Pitch frame: px 0..1 along the pitch (your goal
 * on the left, theirs on the right), py 0..1 across. Your shots heat the right end, shots against the left.
 * shots: [{ x, y, xg, mine }] in the attacker's frame (x across, y towards goal). Returns cells per side.
 */
export function heatGrid(shots, cols = 36, rows = 22, sigma = 0.03) {
  const grid = [new Float64Array(cols * rows), new Float64Array(cols * rows)];
  const two = 2 * sigma * sigma;
  for (const s of shots) {
    const px = s.mine ? s.y : 1 - s.y, py = s.mine ? s.x : 1 - s.x, g = grid[s.mine ? 0 : 1];
    let norm = 0; const w = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const cx = (i + 0.5) / cols, cy = (j + 0.5) / rows, d = ((cx - px) ** 2 + ((cy - py) * 0.65) ** 2) / two;
      if (d < 9) { const v = Math.exp(-d); w.push([j * cols + i, v]); norm += v; }
    }
    for (const [k, v] of w) g[k] += s.xg * v / (norm || 1); // each shot spreads exactly its xG
  }
  return { cols, rows, mine: grid[0], theirs: grid[1] };
}

/**
 * Chance-creation network for one side: who set up whose shots. Nodes sit at formation positions (the shape
 * the team lined up in), not tracked positions. players: [{ id, name, role, in, mins }] who played.
 */
export function chanceNetwork(events, players, side, formation) {
  const slots = (FORMATIONS[formation] || FORMATIONS['4-3-3']).map(([role, x, y]) => ({ role, x, y }));
  const played = players.filter(p => p.mins > 0 || p.in === 0);
  const used = new Set(), pos = new Map();
  const starters = played.filter(p => p.in === 0), subsOn = events.filter(e => e.type === 'sub' && e.side === side);
  for (const p of starters) { let k = slots.findIndex((s, i) => !used.has(i) && s.role === p.role); if (k < 0) k = slots.findIndex((s, i) => !used.has(i)); if (k >= 0) { used.add(k); pos.set(p.id, { x: slots[k].x, y: slots[k].y }); } }
  for (const e of subsOn) { const o = pos.get(e.pid2); if (o && !pos.has(e.pid)) pos.set(e.pid, { x: o.x > 0.8 ? o.x - 0.13 : o.x + 0.13, y: Math.max(0, o.y - 0.06) }); }
  const nodes = new Map(played.filter(p => pos.has(p.id)).map(p => [p.id, { id: p.id, name: p.name, role: p.role, ...pos.get(p.id), shots: 0, xg: 0, goals: 0, created: 0, xgc: 0, assists: 0 }]));
  const edges = new Map();
  for (const e of events) {
    if (!SHOT.has(e.type) || e.side !== side) continue;
    const sh = nodes.get(e.pid); if (sh) { sh.shots++; sh.xg += e.xg; if (e.type === 'goal') sh.goals++; }
    if (!e.kp) continue;
    const cr = nodes.get(e.kp); if (cr) { cr.created++; cr.xgc += e.xg; if (e.type === 'goal') cr.assists++; }
    if (!cr || !sh) continue;
    const k = `${e.kp}>${e.pid}`, ed = edges.get(k) || { from: e.kp, to: e.pid, n: 0, xg: 0, goals: 0 };
    ed.n++; ed.xg += e.xg; if (e.type === 'goal') ed.goals++; edges.set(k, ed);
  }
  for (const n of nodes.values()) { n.xg = r2(n.xg); n.xgc = r2(n.xgc); }
  return { nodes: [...nodes.values()], edges: [...edges.values()].map(e => ({ ...e, xg: r2(e.xg) })).sort((a, b) => a.xg - b.xg) };
}
