// Match momentum, built only from engine events and the engine's per-segment possession.
//
// Attacking pressure for a team at minute m, over a rolling five-minute window (recent minutes weigh more):
//   35% chance quality   sum of xG of its shots
//   25% territory        attacks that reached the final third without producing a shot
//                        (shots are left out here so they are not counted twice)
//   20% shots            number of shots
//   15% possession       the engine's possession for that five-minute segment (it has no final-third split)
//    5% corners
// Each count is normalised with a soft cap (1 - e^(-v/k)), k set near the 90th percentile of real windows.
// Momentum is the user's pressure minus the opponent's, from -1 to 1. Goals add nothing beyond their chance's xG.

export const WEIGHTS = { xg: 0.35, territory: 0.25, shots: 0.2, poss: 0.15, corners: 0.05 };
const K = { xg: 0.16, territory: 0.75, shots: 0.75, corners: 0.5 };
const LAG_W = [1, 0.8, 0.6, 0.4, 0.2]; // minute m, m-1, ... m-4
const SHOT = new Set(['goal', 'save', 'miss', 'block']);
const soft = (v, k) => 1 - Math.exp(-v / k);

/** Bucket events by minute and side once, for fast repeated queries. */
export function indexEvents(events) {
  const by = Array.from({ length: 92 }, () => [mk(), mk()]);
  for (const e of events) {
    if (e.side == null || e.min == null) continue;
    const b = by[Math.max(0, Math.min(91, e.min))][e.side];
    if (SHOT.has(e.type)) { b.xg += e.xg || 0; b.shots++; }
    else if (e.type === 'attack') b.territory++;
    else if (e.type === 'corner') b.corners++;
  }
  return by;
}
const mk = () => ({ xg: 0, shots: 0, territory: 0, corners: 0 });

/** Home possession share for the segment containing minute m (0.5 before any data). */
const possAt = (log, m) => log[Math.max(0, Math.ceil(m / 5) - 1)]?.poss ?? 0.5;

/** Pressure of each side at minute m: [home, away], each 0..1 (possession term excluded). */
export function pressureAt(idx, m) {
  const out = [0, 0];
  for (const side of [0, 1]) {
    const w = mk();
    for (let lag = 0; lag < 5; lag++) {
      const mm = m - lag; if (mm < 1) break;
      const b = idx[mm][side];
      for (const k of Object.keys(w)) w[k] += b[k] * LAG_W[lag];
    }
    out[side] = WEIGHTS.xg * soft(w.xg, K.xg) + WEIGHTS.territory * soft(w.territory, K.territory) + WEIGHTS.shots * soft(w.shots, K.shots) + WEIGHTS.corners * soft(w.corners, K.corners);
  }
  return out;
}

/** Momentum at minute m from the user's side: positive = user on top. */
export function momentumAt(idx, log, m, u) {
  const [ph, pa] = pressureAt(idx, m), poss = possAt(log, m);
  const d = ph - pa + WEIGHTS.poss * (2 * poss - 1);
  return Math.max(-1, Math.min(1, u === 0 ? d : -d));
}

/** Bars of `bucket` minutes from kick-off up to minute `upTo` (inclusive). */
export function momentumBars(events, log, upTo, u, bucket = 2, idx = indexEvents(events)) {
  const bars = [];
  for (let from = 1; from <= Math.min(90, upTo); from += bucket) {
    const to = Math.min(from + bucket - 1, 90, upTo);
    let v = 0, n = 0;
    for (let m = from; m <= to; m++) { v += momentumAt(idx, log, m, u); n++; }
    bars.push({ from, to, v: +(v / n).toFixed(3) });
  }
  return bars;
}

/** Events worth marking on the timeline. */
export function markers(events, upTo) {
  return events.filter(e => e.min <= upTo && ['goal', 'red', 'sub', 'tactic', 'ht'].includes(e.type))
    .map(e => ({ id: e.id, min: e.min, type: e.type, side: e.side }));
}

/** Mean momentum over minutes (a, b]. */
function meanOver(idx, log, a, b, u) {
  let v = 0, n = 0;
  for (let m = Math.max(1, a + 1); m <= b; m++) { v += momentumAt(idx, log, m, u); n++; }
  return n ? v / n : 0;
}

/** A one-line read of the game, for above the graph. */
export function momentumSummary(events, log, upTo, u, names, idx = indexEvents(events)) {
  if (upTo < 6) return 'Early exchanges.';
  const me = names[u], them = names[1 - u];
  const last = meanOver(idx, log, upTo - 10, upTo, u), prev = meanOver(idx, log, upTo - 20, upTo - 10, u);
  const change = [...events].reverse().find(e => e.type === 'tactic' && e.side === u && e.user && e.min <= upTo && e.min >= upTo - 15);
  if (change && upTo - change.min >= 5) {
    const before = meanOver(idx, log, change.min - 10, change.min, u), after = meanOver(idx, log, change.min, upTo, u);
    if (after - before > 0.12) return `${me} gaining control since the change at ${change.min}'.`;
    if (before - after > 0.12) return `${them} have grown into the game since your change at ${change.min}'.`;
  }
  if (last > 0.22) return `${me} dominating the last 10 minutes.`;
  if (last < -0.22) return `${them} dominating the last 10 minutes.`;
  if (last - prev < -0.15 && last < 0) return `${them} pressure increasing.`;
  if (last - prev > 0.15 && last > 0) return `${me} pushing forward.`;
  if (last > 0.08) return `${me} edging the last 10 minutes.`;
  if (last < -0.08) return `${them} edging the last 10 minutes.`;
  return 'Match evenly balanced.';
}

/** Where a side's attacks went in minutes (a, b]: counts by lane, chances weighted by xG. */
export function laneShares(events, side, a, b) {
  const z = { left: 0, centre: 0, right: 0 };
  for (const e of events) {
    if (e.side !== side || e.min <= a || e.min > b || !e.lane) continue;
    if (e.type === 'attack') z[e.lane] += 1; else if (SHOT.has(e.type)) z[e.lane] += 1 + (e.xg || 0) * 3;
  }
  const total = z.left + z.centre + z.right;
  return { ...z, total };
}
