// Match highlights: which moments of a match get a short animated sequence, and the story each one tells.
// Everything is read from what the engine recorded (events and the positions of every touch); nothing here
// feeds back into the simulation, so results are identical with highlights on or off.
// Coordinates are normalised so the attacking side always attacks to the right: X 0..1 towards the goal it
// attacks (goal line at X = 1), Y 0..1 across, from its left touchline to its right.

const SHOT = new Set(['goal', 'save', 'miss', 'block']);
export const HL_MODES = [['extended', 'Extended'], ['key', 'Key'], ['goals', 'Goals only'], ['off', 'Off']];
export const HL_SPEEDS = [['normal', 'Normal'], ['fast', 'Fast']];

/** How notable an engine event is: 'goal', 'key' (major chance), 'ext' (promising moment) or null. */
export function tierOf(e) {
  if (SHOT.has(e.type)) {
    if (e.type === 'goal') return 'goal';
    if (e.pen || e.how === 'post' || e.how === 'bar' || e.xg >= 0.15 || (e.type === 'save' && e.xg >= 0.1) || (e.atype === 'counter' && e.xg >= 0.1)) return 'key';
    return e.xg >= 0.07 ? 'ext' : null;
  }
  if (e.type === 'attack' && e.depth >= 0.88) return 'ext';
  return null;
}
/** Whether a moment of this tier is shown with the given Highlights setting. */
export function shows(tier, mode) {
  if (!tier || mode === 'off') return false;
  if (mode === 'goals') return tier === 'goal';
  if (mode === 'key') return tier !== 'ext';
  return true;
}

// ---------- reading frames ----------
const IDX = new WeakMap();
function at(f, id) {
  let ix = IDX.get(f.ids); if (!ix) { ix = new Map(f.ids.map(([, x], i) => [x, i])); IDX.set(f.ids, ix); }
  const i = ix.get(id); return i == null ? null : [f.P[i * 2], f.P[i * 2 + 1]];
}
const sideOf = (f, id) => f.ids.find(([, x]) => x === id)?.[0];
const nrm = (side, x, y) => (side === 0 ? [x, y] : [1 - x, 1 - y]);
const TOUCH = new Set(['pass', 'through', 'cross', 'carry', 'dribble', 'header', 'restart', 'tackle', 'intercept', 'loose']);
const d2 = (a, b) => (a[0] - b[0]) ** 2 * 2.4 + (a[1] - b[1]) ** 2; // pitch is about 1.55 times longer than wide

/**
 * Build the highlight for an engine event (a shot, or a dangerous attack that came to nothing).
 * frames: recorded frames, oldest first, covering at least the last 15 seconds before the event.
 * opts: { names: [home, away], nameOf: id => full name, gks: Set of goalkeeper ids, minT: earliest match time
 * the build-up may start (the end of the previous highlight), fast: shorter timings }.
 */
export function buildHighlight(e, frames, opts) {
  const side = e.side, opp = 1 - side, minT = opts.minT ?? -1;
  const isShot = SHOT.has(e.type);
  let end = -1;
  if (isShot) end = frames.findIndex(f => f.k === 'shot' && f.ev === e.id);
  else { const i = frames.findIndex(f => f.t >= e.t - 0.01 && f.poss === side); if (i >= 0) { end = i; while (end + 1 < frames.length && frames[end + 1].poss === side && !frames[end + 1].cut && frames[end + 1].t - frames[i].t < 12) end++; } }
  if (end < 0) return null;
  // The move: back from the shot while the same side had the ball, up to 14 seconds, from a restart at most.
  const last = isShot ? end - 1 : end, seq = [];
  for (let j = last; j >= 0; j--) {
    const f = frames[j];
    if (f.poss !== side || f.t < (isShot ? e.t : frames[end].t) - 14 || f.t <= minT || f.k === 'kickoff' || f.k === 'shot') break;
    seq.unshift(f);
    if (f.cut) break;
  }
  if (!seq.length && last >= 0 && frames[last].t > minT) seq.push(frames[last]);
  if (!seq.length) return null;
  // Key moments: the start, then the last few touches (runs of carries count once), then the shot.
  const touches = seq.filter((f, i) => i === seq.length - 1 || (TOUCH.has(f.k) && !(f.k === 'carry' && seq[i + 1]?.k === 'carry')));
  let keys = touches.length > 4 ? [touches[0], ...touches.slice(-3)] : touches;
  if (keys[0] !== seq[0] && seq[0].cut) keys = [seq[0], ...keys.slice(-3)];
  const shotF = isShot ? frames[end] : null, endF = isShot ? shotF : frames[end + 1] || frames[end];
  const P = (f, id) => { const p = at(f, id); return p ? nrm(side, p[0], p[1]) : null; };
  const ballOf = f => nrm(side, f.x, f.y);
  // Who is involved: the attackers on the ball in the move (the shooter always), the nearest defenders, the keeper.
  const att = [];
  for (const f of keys) for (const id of [f.a, f.b, f.c]) if (id && sideOf(f, id) === side && !att.includes(id)) att.push(id);
  if (isShot && e.pid) { const i = att.indexOf(e.pid); if (i >= 0) att.splice(i, 1); att.push(e.pid); }
  const attackers = att.filter(id => !opts.gks.has(id)).slice(-3);
  const ref = isShot ? (P(frames[last] || shotF, e.pid) || ballOf(keys[keys.length - 1])) : ballOf(keys[keys.length - 1]);
  const lastKey = keys[keys.length - 1];
  const defIds = lastKey.ids.filter(([s, id]) => s === opp && !opts.gks.has(id)).map(([, id]) => id)
    .map(id => ({ id, p: P(lastKey, id) })).filter(x => x.p).sort((a, b) => d2(a.p, ref) - d2(b.p, ref)).map(x => x.id);
  const defenders = [];
  if (isShot && e.type === 'block' && e.pid2) defenders.push(e.pid2);
  for (const id of defIds) { if (defenders.length >= (attackers.length >= 3 ? 1 : 2)) break; if (!defenders.includes(id)) defenders.push(id); }
  const keeper = lastKey.ids.find(([s, id]) => s === opp && opts.gks.has(id))?.[1] || null;
  const ids = [...attackers, ...defenders, ...(keeper ? [keeper] : [])];
  const players = ids.map(id => ({ id, side: id === keeper ? opp : attackers.includes(id) ? side : opp, gk: id === keeper, name: opts.nameOf(id) || '' }));
  // Positions at every key moment (held from the last known one if a player is missing from a frame).
  const frameKeys = [...keys, ...(isShot ? [shotF] : [])];
  const pos = frameKeys.map(f => Object.fromEntries(ids.map(id => [id, P(f, id)])));
  for (let k = 0; k < pos.length; k++) for (const id of ids) if (!pos[k][id]) pos[k][id] = (k ? pos[k - 1][id] : null) || pos.slice(k).find(p => p[id])?.[id] || [0.9, 0.5];
  const steps = keys.map((f, i) => ({ t: f.t, kind: f.cut ? f.kind || 'restart' : f.k, a: f.a || null, b: f.b || null, c: f.c || null, ball: ballOf(f), z: f.z || 0, pos: pos[i] }));
  // The shot: from where the shooter struck it to where it ended up.
  let shot = null;
  if (isShot) {
    const from = P(frames[last] && frames[last].t > minT ? frames[last] : keys[keys.length - 1], e.pid) || steps[steps.length - 1].ball;
    let to = ballOf(shotF);
    const gy = 0.5 + (e.gm?.[0] || 0) / 68; // goal-mouth position (metres from the centre) in the attacker's frame
    if (e.type === 'goal') to = [1.012, Math.max(0.47, Math.min(0.53, gy))];
    else if (e.type === 'save') to = [0.985, Math.max(0.455, Math.min(0.545, gy))];
    else if (e.type === 'miss') to = [1.004, e.how === 'post' ? (gy < 0.5 ? 0.4462 : 0.5538) : e.how === 'bar' || e.how === 'over' ? Math.max(0.455, Math.min(0.545, gy)) : gy < 0.5 ? Math.min(0.43, gy) : Math.max(0.57, gy)];
    shot = { from, to, h: e.gm?.[1] || 0, type: e.type, how: e.how || null, header: !!e.header, pen: !!e.pen, xg: e.xg, gkTo: e.type === 'save' ? to : null, pos: pos[pos.length - 1] };
  }
  // Where the attack developed, for the shaded zone.
  const bx = steps.map(s => s.ball[0]).concat(shot ? [shot.from[0]] : []), by = steps.map(s => s.ball[1]).concat(shot ? [shot.from[1]] : []);
  const zone = { x0: Math.max(0, Math.min(...bx) - 0.04), x1: 1, y0: Math.max(0, Math.min(...by) - 0.09), y1: Math.min(1, Math.max(...by) + 0.09) };
  const start = steps[0], restart = start.kind === 'corner' || start.kind === 'fk' || start.kind === 'pen' || start.kind === 'throw' ? start.kind : null;
  const kinds = new Set(steps.map(s => s.kind)), dist = shot ? Math.hypot((1 - shot.from[0]) * 105, (0.5 - shot.from[1]) * 68) : 0;
  const type = e.pen ? 'penalty' : restart === 'corner' ? 'corner' : restart === 'fk' && steps.length <= 2 && isShot ? 'freekick'
    : e.atype === 'counter' ? 'counter' : kinds.has('cross') ? 'wing' : kinds.has('through') ? 'through' : isShot && dist > 20 ? 'longshot' : isShot ? 'buildup' : 'attack';
  zone.kind = type === 'penalty' || type === 'corner' || type === 'freekick' ? 'setpiece' : type === 'counter' ? 'counter'
    : zone.x0 > 0.78 ? 'box' : flankOf(steps);
  if (zone.kind === 'setpiece' || zone.kind === 'box') Object.assign(zone, { x0: 1 - 16.5 / 105, y0: 0.5 - 20.15 / 68, y1: 0.5 + 20.15 / 68 });
  // Outcome of a move that brought no shot.
  let outcome = null;
  if (!isShot) {
    const k = endF.k, kind = endF.cut ? endF.kind : null;
    outcome = endF === frames[end] ? { word: 'CHANCE GONE', why: 'lost' }
      : k === 'intercept' ? { word: 'INTERCEPTED', why: 'int', who: endF.b } : k === 'tackle' ? { word: 'TACKLED', why: 'tackle', who: endF.a }
      : k === 'claim' ? { word: 'CLAIMED', why: 'claim', who: endF.b } : k === 'clear' || (k === 'cross' && endF.def) ? { word: 'CLEARED', why: 'clear', who: endF.a || endF.b }
      : k === 'offside' || endF.off ? { word: 'OFFSIDE', why: 'offside', who: endF.b } : kind === 'fk' || k === 'foul' ? { word: 'FOULED', why: 'foul' }
      : kind === 'corner' ? { word: 'CORNER', why: 'corner' } : k === 'out' || kind ? { word: 'OUT OF PLAY', why: 'out' } : { word: 'CHANCE GONE', why: 'lost' };
  }
  const h = { id: e.id, ev: e, min: e.min, side, def: opp, type, tier: tierOf(e), players, steps, shot, zone, outcome, xg: isShot ? e.xg : null, t0: steps[0].t, t1: Math.max(steps[0].t, isShot ? e.t : frames[end].t) };
  h.lines = lines(h, opts);
  h.stages = timings(h, opts.fast);
  return h;
}

/** The flank a move went down: the widest point the ball reached in the attacking half. */
function flankOf(steps) {
  let y = 0.5; for (const s of steps) if (s.ball[0] > 0.45 && Math.abs(s.ball[1] - 0.5) > Math.abs(y - 0.5)) y = s.ball[1];
  return y < 0.28 ? 'left' : y > 0.72 ? 'right' : 'centre';
}

// ---------- the words ----------
const sur = n => (n || '').split(' ').slice(-1)[0];
function lines(h, opts) {
  const T = opts.names[h.side], S = h.shot ? sur(h.ev.name) : '', N = id => sur(opts.nameOf(id)), st = h.steps;
  const first = st.find(s => s.c && h.players.some(p => p.id === s.c && p.side === h.side)) || st[0];
  const A = N(first.c || first.a), flank = h.zone.kind === 'left' || h.zone.kind === 'right' ? h.zone.kind : null;
  const build = h.type === 'penalty' ? `Penalty to ${T}. ${S} steps up.`
    : h.type === 'corner' ? `Corner to ${T}.${N(st[0].a) ? ` ${N(st[0].a)} to deliver.` : ''}`
    : h.type === 'freekick' ? `Free kick to ${T} within shooting range.`
    : st[0].kind === 'fk' ? `Free kick to ${T}. They look for a quick delivery.`
    : st[0].kind === 'throw' ? `Throw-in to ${T} in the final third.`
    : h.type === 'counter' ? `${T} break forward at speed.`
    : h.type === 'longshot' ? `${S} finds room outside the box.`
    : flank && A ? `${A} finds space down the ${flank}.`
    : A ? `${A} picks it up ${first.ball[0] > 0.66 ? 'around the edge of the box' : first.ball[0] > 0.45 ? 'in the opposition half' : 'in midfield'}.` : `${T} work it forward.`;
  const create = [];
  for (let i = 1; i < st.length; i++) {
    const s = st[i], a = N(s.a), b = N(s.b);
    create.push(s.kind === 'through' ? `${a} slides a through ball towards ${b}.` : s.kind === 'cross' ? `${a} crosses towards ${b}.`
      : s.kind === 'pass' ? `${a} finds ${b}.` : s.kind === 'dribble' ? `${a} takes on ${b}.` : s.kind === 'carry' ? `${a} drives forward.`
      : s.kind === 'header' ? `${b} wins the header.` : s.kind === 'tackle' ? `${a} wins the ball.` : s.kind === 'intercept' ? `${b} steps in to win it.` : `${T} keep the ball moving.`);
  }
  const shot = !h.shot ? null : h.shot.pen ? `${S} shoots…` : h.shot.header ? `${S} rises to head it…` : h.type === 'longshot' ? `${S} tries from distance…` : `${S} shoots…`;
  let out, word;
  if (h.shot) {
    const e = h.ev, K = sur(e.gk) || 'The keeper';
    word = e.type === 'goal' ? 'GOAL' : e.type === 'save' ? 'SAVED' : e.type === 'block' ? 'BLOCKED' : e.how === 'post' ? 'OFF THE POST' : e.how === 'bar' ? 'OFF THE CROSSBAR' : e.how === 'over' ? 'OVER' : 'WIDE';
    out = e.type === 'goal' ? `GOAL! ${e.name} scores for ${T}${e.name2 ? `, set up by ${sur(e.name2)}` : ''}.` : e.type === 'save' ? `${K} saves${e.pen ? ' the penalty' : ''}!`
      : e.type === 'block' ? `Blocked${e.blocker ? ` by ${sur(e.blocker)}` : ''}.` : e.how === 'post' ? 'Off the post!' : e.how === 'bar' ? 'Off the crossbar!'
      : e.how === 'over' ? 'Over the bar.' : Math.abs((e.gm?.[0] || 0)) < 4.6 ? 'Just wide.' : 'Wide of the target.';
  } else {
    const o = h.outcome, W = N(o.who); word = o.word;
    out = o.why === 'int' ? `${W || opts.names[h.def]} cut${W ? 's' : ''} it out.` : o.why === 'tackle' ? `${W || opts.names[h.def]} win${W ? 's' : ''} it back.` : o.why === 'claim' ? `${W || 'The keeper'} claims it.`
      : o.why === 'clear' ? `${W ? `${W} clears` : 'Cleared'}.` : o.why === 'offside' ? `${W ? `${W} is` : 'Caught'} offside.` : o.why === 'foul' ? 'Brought down. Free kick.'
      : o.why === 'corner' ? `Behind for a corner.` : o.why === 'out' ? 'The ball runs out of play.' : 'The chance is gone.';
  }
  return { build, create, shot, out, word };
}

// ---------- timings (milliseconds) ----------
/** Stage lengths: BUILD_UP, CHANCE_CREATION (split over the passes), SHOT, OUTCOME, RETURN_TO_LIVE. */
export function timings(h, fast) {
  const k = fast ? 0.55 : 1, n = h.steps.length - 1;
  const build = h.type === 'penalty' ? 1300 : 900;
  const create = n ? Math.max(1000, Math.min(1800, n * 620)) : 0;
  const shot = h.shot ? (h.type === 'longshot' || h.type === 'freekick' ? 800 : 650) : 0;
  const out = h.shot ? (h.shot.type === 'goal' ? 2400 : h.type === 'penalty' ? 2000 : 1800) : 1500;
  return [['BUILD_UP', build], ['CHANCE_CREATION', create], ['SHOT', shot], ['OUTCOME', out], ['RETURN_TO_LIVE', 400]].filter(([, ms]) => ms > 0).map(([name, ms]) => ({ name, ms: Math.round(ms * k) }));
}
export const totalMs = h => h.stages.reduce((t, s) => t + s.ms, 0);

/** Candidates for a stretch of play: every notable event with its built highlight, in match order, never overlapping. */
export function candidates(events, frames, opts) {
  const out = []; let minT = opts.minT ?? -1;
  for (const e of events) {
    const tier = tierOf(e); if (!tier) continue;
    const h = buildHighlight(e, frames, { ...opts, minT });
    if (!h) continue;
    out.push(h); minT = h.t1;
  }
  return out;
}
