// Manager reputation (0–100) and the job market.
// Reputation rises with objectives, promotions and trophies, falls with relegation and sackings.
// It decides which clubs offer you a job, how patient boards are, and which players will join.

export const REP_START = [58, 44, 30, 18];
/** Reputation a club looks for in a new manager: its division, then how strong it is within it. */
export const DIV_NEED = [62, 44, 28, 12];
const TIERS = [[80, 'World class'], [65, 'Elite'], [50, 'Respected'], [35, 'Established'], [20, 'Promising'], [0, 'Unknown']];

export const repTier = r => TIERS.find(([t]) => r >= t)[1];
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Starting reputation for a new career at a club in division d. */
export const startRep = d => REP_START[d];

/**
 * Reputation change for a finished season. `s` holds the season's facts.
 * Gains shrink as reputation grows (harder to impress when already famous) and count for more in higher divisions.
 */
export function seasonRepChange(rep, s) {
  const { division: d, pos, target, met, promoted, relegated, champion, cup, sacked } = s;
  let up = 0, down = 0;
  if (met) up += 3 + Math.min(4, target - pos) * 0.75; else down += 2.5 + Math.min(6, pos - target) * 0.5;
  if (promoted) up += 5;
  if (champion) up += d === 0 ? 10 : 4;
  if (relegated) down += 7;
  if (cup === 'Winners') up += 4 + (3 - d) * 0.5; else if (cup === 'Runners-up') up += 2.5; else if (cup === 'Semi-final') up += 1;
  if (sacked) down += 6;
  const weight = [1.35, 1.12, 1.0, 0.9][d];
  const gain = up * weight * (1 - rep / 115), loss = down * (0.6 + rep / 150);
  return +(gain - loss).toFixed(1);
}

/** Points to stay above for the board: famous managers get a little more patience. */
// Engine 6.4: 16 → 22 (range 10–20 → 14–26). Boards had grown too patient: mid-season confidence rarely fell near the old line.
export const sackLine = rep => +clamp(22 - (rep - 40) / 8, 14, 26).toFixed(1);

/** Extra quality a player accepts above your best man, by reputation (base game: 5). */
export const joinMargin = rep => clamp(5 + (rep - 40) / 10, 3, 9);

/** How much reputation a club needs. `strength` and `range` place it within its division. */
export function clubNeed(division, strengthRank, clubsInDiv = 20) {
  return Math.round(DIV_NEED[division] + (0.5 - (strengthRank - 1) / (clubsInDiv - 1)) * 14);
}

/**
 * Job offers. `vac` lists clubs that have parted with their manager: { id, division, need, reason }.
 * `sacked`: you are out of work, so smaller clubs count and at least two offers are guaranteed
 * (from `fallback`, the clubs that would take anyone, if the vacancies are out of reach).
 * Otherwise only a step up is offered: a higher division, or a clearly bigger club in the same one.
 */
export function pickOffers(vac, rep, current, sacked, fallback = []) {
  const reach = v => v.id !== current?.id && v.need <= rep + (sacked ? -2 : 4);
  const stepUp = v => !current || v.division < current.division || (v.division === current.division && v.need >= current.need + 4);
  const list = vac.filter(v => reach(v) && (sacked || stepUp(v))).sort((a, b) => b.need - a.need).slice(0, 3);
  if (sacked && list.length < 2) {
    const rest = fallback.filter(f => f.id !== current?.id && !list.some(x => x.id === f.id));
    const near = rest.filter(f => f.need <= rep + 8).sort((a, b) => b.need - a.need);
    const far = rest.filter(f => f.need > rep + 8).sort((a, b) => a.need - b.need);
    for (const f of [...near, ...far]) { if (list.length >= 2) break; list.push({ ...f, reason: f.reason || 'looking for a new manager' }); }
  }
  return list.sort((a, b) => a.division - b.division || b.need - a.need);
}
