// The season calendar. Season 1 is 2026/27; league matchdays are weekly from 9 August (as the fixture list always showed), with a one-week
// winter break after matchday 19. Cup ties are midweek, three days before the league round they precede.
// Everything that needs a date (the finance ledger's months, fixture labels) comes from here.
import { SEASON_END } from './league.js';

/** Date of a round (local time, so labels match the player's calendar). Rounds past the play-offs are the summer. */
export function dateOf(season, round, mid = false) {
  const r = Math.max(0, round);
  const extra = r >= 19 ? 7 : 0, summer = r >= SEASON_END ? 21 : 0; // season-end business is dated in June
  return new Date(2025 + season, 7, 9 + Math.min(r, SEASON_END) * 7 + extra + summer - (mid ? 3 : 0));
}
/** A month as a sortable number (year × 12 + month). */
export const monthKey = d => d.getFullYear() * 12 + d.getMonth();
export const monthOf = (season, round, mid = false) => monthKey(dateOf(season, round, mid));
export const monthLabel = k => new Date(Math.floor(k / 12), k % 12, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
export const seasonLabel = season => `${2025 + season}/${String((2026 + season) % 100).padStart(2, '0')}`;
export const dayLabel = (season, round, mid = false) => dateOf(season, round, mid).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
