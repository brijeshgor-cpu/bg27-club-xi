// Live match intelligence. Pure functions, no DOM, no randomness.
// - livePlayers: each player's match so far, built only from events the viewer has seen.
// - insights: the assistant manager's rule-based advice. Tactical advice runs the engine's own projection
//   model (tactics.projectXg) over the minutes left; substitution advice uses the same effectiveness
//   measure the AI managers use. Nothing here changes the match: the manager decides.
// - pauseReason: which moments Smart Pause stops for.
import { teamRatings, projectXg, fatigueDrain, OPTIONS, tacticFam } from './tactics.js';
import { roleRating, familiarity, conditionMult, formIndex, hasTrait } from './player.js';
import { baseRating, shapeRating } from './engine.js';
import { indexEvents, momentumAt } from './momentum.js';
import { phases, impacts, changeWords } from './analysis.js';

const SHOT = new Set(['goal', 'save', 'miss', 'block']);
const ACTS = ['passes', 'passOk', 'prog', 'drib', 'dribOk', 'tackles', 'ints', 'clear', 'aer', 'crosses', 'fouls']; // blocks come from shot events
const blank = (p, side, min) => ({ id: p.id, name: p.name, pos: p.pos, role: p.role, side, in: min, out: null, onPitch: true, goals: 0, assists: 0, shots: 0, onT: 0, xg: 0, keyPasses: 0, saves: 0, conceded: 0, yellow: 0, red: false, injured: false,
  passes: 0, passOk: 0, prog: 0, drib: 0, dribOk: 0, tackles: 0, ints: 0, clear: 0, blocks: 0, aer: 0, crosses: 0, fouls: 0 });

/**
 * Each player's match up to `minute`, from seen events only.
 * starters: per side, [{ id, name, pos, role }] as they kicked off. names: bench lookups for substitutes.
 * acts (optional): per side, Map of player id → on-ball actions seen so far (passes, tackles, ...), from the
 * live view's frames; without it only events count.
 */
export function livePlayers(starters, events, minute, bench = [[], []], acts = null) {
  const out = [new Map(), new Map()], xg = [0, 0];
  starters.forEach((list, s) => list.forEach(p => out[s].set(p.id, blank(p, s, 0))));
  const benchInfo = bench.map(b => new Map(b.map(p => [p.id, p])));
  const evs = [...events].sort((a, b) => a.id - b.id); // engine order, whatever order they were revealed in
  for (const e of evs) {
    if (e.min > minute) continue;
    const S = e.side, mine = S != null ? out[S] : null;
    if (SHOT.has(e.type)) {
      const p = mine.get(e.pid); xg[S] += e.xg;
      if (p) { p.shots++; p.xg += e.xg; if (e.type === 'goal' || e.type === 'save') p.onT++; if (e.type === 'goal') p.goals++; }
      if (e.kp && mine.get(e.kp)) { mine.get(e.kp).keyPasses++; if (e.type === 'goal') mine.get(e.kp).assists++; }
      const opp = out[1 - S];
      if (e.type === 'goal') for (const q of opp.values()) if (q.onPitch) q.conceded++;
      if (e.type === 'save' && e.gkId && opp.get(e.gkId)) opp.get(e.gkId).saves++;
      if (e.type === 'block' && e.pid2 && opp.get(e.pid2)) opp.get(e.pid2).blocks++;
    } else if (e.type === 'yellow') { const p = mine.get(e.pid); if (p) p.yellow++; }
    else if (e.type === 'red') { const p = mine.get(e.pid); if (p) { p.red = true; if (e.second) p.yellow++; p.out = e.min; p.onPitch = false; } }
    else if (e.type === 'injury') { const p = mine.get(e.pid); if (p) { p.injured = true; p.out = e.min; p.onPitch = false; } }
    else if (e.type === 'sub') {
      const o = mine.get(e.pid2); if (o && o.onPitch) { o.out = e.min; o.onPitch = false; } // an injured player already left
      const b = benchInfo[S].get(e.pid) || { id: e.pid, name: e.name, pos: e.role };
      mine.set(e.pid, blank({ ...b, role: e.role || o?.role }, S, e.min));
    }
  }
  const score = [0, 1].map(s => evs.filter(e => e.type === 'goal' && e.side === s && e.min <= minute).length);
  for (const s of [0, 1]) for (const p of out[s].values()) {
    const a = acts?.[s]?.get(p.id); if (a) for (const k of ACTS) p[k] = a[k] || 0;
    p.mins = Math.max(0, (p.out ?? minute) - p.in);
    p.rating = shapeRating(baseRating(p, p.mins, Math.sign(score[s] - score[1 - s]), xg[1 - s]), p.mins);
  }
  return out.map(m => [...m.values()]);
}

// ---------- assistant ----------
const pmf = (l, k) => { let f = 1; for (let i = 2; i <= k; i++) f *= i; return Math.exp(-l) * l ** k / f; };
/** Expected points from here, given the score and Poisson goals for the minutes left. Knockout: a win is worth 3, a draw 1.5. */
export function expectedPoints(score, xa, xb, knockout = false) {
  let ep = 0;
  for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
    const p = pmf(xa, i) * pmf(xb, j), d = score[0] + i - (score[1] + j);
    ep += p * (d > 0 ? 3 : d === 0 ? (knockout ? 1.5 : 1) : 0);
  }
  return ep;
}

const effOf = (p, role, fit, load = 0) => roleRating(p, role) * familiarity(p.pos, role) * conditionMult(fit, p.morale, formIndex(p)) * (1 - 0.18 * 0.25 * (load / 20) ** 2); // load: match fatigue (sim.js acute)
const last = n => n.split(' ').slice(-1)[0];
const pct = v => `${Math.round(v * 100)}%`;
const DIM = { mentality: 'mentality', style: 'style', press: 'pressing', width: 'width' };

/** Projected xG for both sides over the minutes left, from each side's own point of view. */
function project(st, u, tu, to, rem) {
  const me = st.sides[u], op = st.sides[1 - u];
  const Rm = teamRatings(me.onPitch, u === 0 && !st.neutral), Ro = teamRatings(op.onPitch, u === 1 && !st.neutral);
  return { xf: projectXg(Rm, tu, Ro, to).xg * rem / 90, xa: projectXg(Ro, to, Rm, tu).xg * rem / 90 };
}

/** The single tactical change (one setting) that most improves expected points from here, if it is worth making. */
export function tacticalAdvice(st, u, minute, score, knockout = false) {
  const rem = 90 - minute; if (rem < 6) return null;
  const me = st.sides[u], op = st.sides[1 - u], cur = me.tactics, sc = [score[u], score[1 - u]];
  const base = project(st, u, cur, op.tactics, rem), ep0 = expectedPoints(sc, base.xf, base.xa, knockout);
  let best = null;
  for (const k of Object.keys(DIM)) for (const v of OPTIONS[k]) {
    if (v === cur[k]) continue;
    if (k === 'press' && v === 'High' && rem > 30) continue; // the projection ignores fatigue, so only late on
    const t = { ...cur, [k]: v }, pr = project(st, u, t, op.tactics, rem);
    // A style the squad has barely played costs organisation the projection does not see (Phase 5 study: switching to
    // an unfamiliar style mid-match concedes more than projected), so the assistant only suggests styles it knows.
    if (k === 'style' && v !== 'Balanced' && tacticFam(me.club, t)[1] < 0.6) continue;
    const ep = expectedPoints(sc, pr.xf, pr.xa, knockout);
    if (!best || ep > best.ep) best = { k, v, t, ep, pr };
  }
  // A single change is forecast to about ±0.1 points (tools/projcheck.mjs), so only a clearer gain is worth a tip.
  if (!best || best.ep - ep0 < 0.15) return null;
  return { ...best, ep0, base, gain: best.ep - ep0, rem };
}

/** Tired players who have a clearly better option on the bench. */
export function subAdvice(st, u, minute, used = new Set()) {
  const s = st.sides[u]; if (s.subsUsed >= 5) return [];
  const out = [];
  for (const pl of [...s.onPitch].filter(x => x.role !== 'GK').sort((a, b) => a.fit - b.fit)) {
    if (!(pl.fit < 75 || (minute >= 50 && pl.fit < 92))) continue;
    let best = null, bv = 0;
    for (const p of s.bench) {
      if (s.usedBench.has(p.id) || used.has(p.id) || p.injury) continue;
      const v = effOf(p, pl.role, p.fitness); if (v > bv) { bv = v; best = p; }
    }
    if (!best) continue;
    const gain = bv / effOf(pl.p, pl.role, pl.fit, pl.load);
    if (gain < 1.03) continue;
    used.add(best.id);
    out.push({ out: pl, in: best, gain });
    if (out.length >= 2) break;
  }
  return out;
}

/**
 * The assistant's advice, best first. Call it only between five-minute phases, when everything the engine
 * has simulated has been shown: it reads the engine's current line-ups, fitness and tactics.
 * ctx: { st, u, minute, score, events (seen), log (seen), names, knockout }
 */
export function insights(ctx) {
  const { st, u, minute, score, events, log, names, knockout } = ctx;
  const o = 1 - u, me = st.sides[u], op = st.sides[o], list = [];
  if (minute >= 90) return list;
  // Substitutions (only when you make them yourself).
  if (!me.auto.subs) for (const a of subAdvice(st, u, minute)) {
    list.push({ id: `sub:${a.out.p.id}`, tone: a.out.fit < 75 ? 'warn' : 'tip', score: (a.gain - 1) * 8 + Math.max(0, 85 - a.out.fit) / 40,
      title: a.out.fit < 85 ? `${last(a.out.p.name)} is tiring` : `Fresh legs for ${last(a.out.p.name)}`, text: `Fitness ${Math.round(a.out.fit)}. ${a.in.name} would be about ${pct(a.gain - 1)} more effective as ${a.out.role} right now.`,
      act: { type: 'sub', out: a.out.p.id, in: a.in.id } });
  }
  // A booked player at risk: a strict referee or a hot head, in a role that has to make challenges.
  if (!me.auto.subs && me.subsUsed < 5 && minute >= 30 && minute <= 80) {
    for (const pl of me.onPitch) {
      if (!pl.yellow || !['CB', 'FB', 'WB', 'DM'].includes(pl.role)) continue;
      const hot = hasTrait(pl.p, 'hothead'), strict = (st.ref ?? 1) >= 1.12;
      if (!hot && !strict) continue;
      let best = null, bv = 0;
      for (const p of me.bench) { if (me.usedBench.has(p.id) || p.injury) continue; const v = effOf(p, pl.role, p.fitness); if (v > bv) { bv = v; best = p; } }
      if (!best || bv / effOf(pl.p, pl.role, pl.fit, pl.load) < 0.9) continue;
      list.push({ id: `card:${pl.p.id}`, tone: 'warn', score: 0.9 + (hot && strict ? 0.4 : 0),
        title: `${last(pl.p.name)} is on a yellow`, text: `${hot && strict ? 'Hot-headed, and the referee is strict' : hot ? 'He is hot-headed' : 'The referee is strict'}: one more foul could leave you with ten men. ${best.name} could take his place as ${pl.role}.`,
        act: { type: 'sub', out: pl.p.id, in: best.id } });
      break;
    }
  }
  // Tactics, from the engine's projection.
  const adv = tacticalAdvice(st, u, minute, score, knockout);
  if (adv) {
    const lead = score[u] - score[o], verb = lead < 0 ? 'Chasing the game' : lead > 0 ? 'Protecting the lead' : 'Level game';
    list.push({ id: `tac:${adv.k}:${adv.v}`, tone: 'tip', score: adv.gain * 6,
      title: `Try ${adv.v} ${DIM[adv.k]}`, text: `${verb}. Projected for the last ${adv.rem} minutes: ${adv.pr.xf.toFixed(2)} xG for, ${adv.pr.xa.toFixed(2)} against (now ${adv.base.xf.toFixed(2)} and ${adv.base.xa.toFixed(2)}). Expected ${knockout ? 'value' : 'points'} ${adv.ep0.toFixed(2)} → ${adv.ep.toFixed(2)}.`,
      act: { type: 'tactics', tactics: adv.t }, gain: adv.gain });
  }
  // Pressing cost.
  if (me.tactics.press === 'High' && minute < 75) {
    const avg = me.onPitch.reduce((t, x) => t + x.fit, 0) / Math.max(1, me.onPitch.length);
    if (avg < 70) {
      const hi = me.onPitch.reduce((t, x) => t + fatigueDrain(x.p, x.role, me.tactics), 0), md = me.onPitch.reduce((t, x) => t + fatigueDrain(x.p, x.role, { ...me.tactics, press: 'Medium' }), 0);
      list.push({ id: 'info:press', tone: 'warn', score: 0.5 + (70 - avg) / 30, title: 'The high press is costing energy', text: `Team fitness ${Math.round(avg)}. Pressing high drains about ${pct(hi / md - 1)} more fitness than a medium press.`, act: { type: 'tactics', tactics: { ...me.tactics, press: 'Medium' } } });
    }
  }
  // Reading the game.
  const xg = [0, 1].map(s => events.filter(e => e.side === s && SHOT.has(e.type)).reduce((t, e) => t + e.xg, 0));
  if (minute >= 30) {
    if (score[u] > score[o] && xg[o] - xg[u] >= 0.8) list.push({ id: 'info:xg-lead', tone: 'warn', score: 0.4, title: 'Riding your luck', text: `You lead, but ${names[o]} have created more: ${xg[o].toFixed(2)} xG to your ${xg[u].toFixed(2)}.` });
    if (score[u] < score[o] && xg[u] - xg[o] >= 0.8) list.push({ id: 'info:xg-behind', tone: 'info', score: 0.35, title: 'The chances are coming', text: `You trail, but you have created ${xg[u].toFixed(2)} xG to their ${xg[o].toFixed(2)}.` });
  }
  if (minute >= 10) {
    const idx = indexEvents(events); let v = 0; for (let k = minute - 9; k <= minute; k++) v += momentumAt(idx, log, k, u); v /= 10;
    if (v < -0.22) list.push({ id: `info:mom-${Math.floor(minute / 15)}`, tone: 'warn', score: 0.3, title: 'Under pressure', text: `${names[o]} have had the better of the last 10 minutes.` });
  }
  const ot = [...events].reverse().find(e => e.type === 'tactic' && e.side === o && minute - e.min <= 10);
  if (ot) {
    const ch = Object.keys(DIM).filter(k => ot.from[k] !== ot.to[k]).map(k => `${ot.to[k]} ${DIM[k]}`);
    if (ch.length) list.push({ id: `info:opp-${ot.id}`, tone: 'info', score: 0.45, title: `${names[o]} have changed approach`, text: `Now playing ${ch.join(', ')}.` });
  }
  // What your last change has done so far.
  const ph = phases(events, log, u, me.startTactics, minute), imp = impacts(ph, u, names).pop();
  if (imp && imp.after.mins >= 10 && imp.after.mins <= 30) list.push({ id: `info:impact-${imp.at}`, tone: imp.verdict === 'Worse spell since' ? 'warn' : 'info', score: 0.42,
    title: `Since your change at ${imp.at}'`, text: `${changeWords(imp.changes[0])}${imp.changes.length > 1 ? ` and ${imp.changes.length - 1} more` : ''}: per 90 minutes, xG for ${imp.xfB.toFixed(2)} → ${imp.xfA.toFixed(2)}, against ${imp.xaB.toFixed(2)} → ${imp.xaA.toFixed(2)}. ${imp.verdict}${imp.caveats.length ? ` (${imp.caveats[0]})` : ''}.` });
  // What the match itself is showing (observations, not orders).
  if (minute >= 50) {
    const fb = op.onPitch.filter(x => (x.role === 'FB' || x.role === 'WB') && x.fit < 68).sort((a, b) => a.fit - b.fit)[0];
    if (fb) { const their = (fb.slot?.[0] ?? 0.5) < 0.5 ? 'left' : 'right', ours = their === 'left' ? 'right' : 'left';
      list.push({ id: `info:fb-${fb.p.id}`, tone: 'tip', score: 0.38, title: `Their ${their}-back is tiring`, text: `${last(fb.p.name)} is down to ${Math.round(fb.fit)} fitness. Attacks down your ${ours} side should find space.` }); }
  }
  const mid = me.onPitch.filter(x => ['DM', 'CM', 'AM', 'WM'].includes(x.role));
  if (minute >= 45 && mid.length >= 2) {
    const avg = mid.reduce((t, x) => t + x.fit, 0) / mid.length;
    if (avg < 68) list.push({ id: `info:midfit-${Math.floor(minute / 15)}`, tone: 'warn', score: 0.36, title: 'Your midfield is tiring', text: `Average fitness in midfield is ${Math.round(avg)}. Fresh legs there would help you keep the ball.` });
  }
  if (minute >= 25) {
    const poss = Math.round((me.possSum / Math.max(1, st.seg)) * 100);
    if (poss >= 58 && xg[u] < 0.012 * minute && xg[u] <= xg[o] + 0.15) list.push({ id: `info:sterile-${Math.floor(minute / 20)}`, tone: 'info', score: 0.34, title: 'Plenty of the ball, few chances', text: `${poss}% possession but only ${xg[u].toFixed(2)} xG. A more direct style or more width could turn possession into chances.` });
  }
  const recent = events.filter(e => SHOT.has(e.type) && minute - e.min <= 20);
  const behind = recent.filter(e => e.side === o && e.through);
  if (behind.length >= 2) list.push({ id: `info:behind-${Math.floor(minute / 20)}`, tone: 'warn', score: 0.4, title: 'Space behind your defence', text: `${names[o]} have had ${behind.length} chances from balls in behind in the last 20 minutes. A deeper line would close that space.` });
  const counters = recent.filter(e => e.side === u && e.atype === 'counter'), cx = counters.reduce((t, e) => t + e.xg, 0);
  if (counters.length >= 2 && cx >= 0.35) list.push({ id: `info:counter-${Math.floor(minute / 20)}`, tone: 'info', score: 0.33, title: 'The counter-attack is working', text: `${counters.length} chances on the break in the last 20 minutes (${cx.toFixed(2)} xG). Keep the outlet ball on.` });
  const reds = [u, o].map(s => events.filter(e => e.type === 'red' && e.side === s).length);
  if (reds[0] > reds[1]) list.push({ id: `info:red-${reds[0]}`, tone: 'warn', score: 0.6, title: `Down to ${11 - reds[0]} men`, text: 'Your shape is now short a player; check the projection before committing men forward.' });
  if (reds[1] > reds[0]) list.push({ id: `info:oppred-${reds[1]}`, tone: 'info', score: 0.55, title: `${names[o]} are down to ${11 - reds[1]}`, text: 'They are a player short. Pushing on could pay off.' });
  return list.sort((a, b) => b.score - a.score);
}

/** Smart Pause: the moments worth stopping for. level: 'off' | 'key' | 'all'. */
export function pauseReason(e, u, names, level) {
  if (level === 'off' || !e) return null;
  if (e.type === 'goal') return e.side === u ? `Goal for ${names[u]}` : `${names[1 - u]} score`;
  if (e.type === 'red') return e.side === u ? `${e.name} is sent off` : `${names[e.side]} are down to ten`;
  if (e.type === 'injury' && e.side === u) return `${e.name} is injured`;
  if (e.type === 'ht') return 'Half-time';
  return null;
}
/** Assistant advice strong enough to pause for (Smart Pause 'all'). */
export const pauseWorthy = i => !!i && ((i.act?.type === 'tactics' && (i.gain ?? 0) >= 0.1) || (i.act?.type === 'sub' && i.tone === 'warn'));
