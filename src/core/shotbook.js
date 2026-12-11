// Season shot book: every shot in your club's matches (position, xG, outcome) and who set up whom.
// Compact, so it can live in the save: about 25 KB a season. The current and the previous season are kept.
// Older saves simply start with an empty book.
const SHOT = { goal: 0, save: 1, miss: 2, block: 3 };
export const OUTCOMES = ['goal', 'save', 'miss', 'block'];
const empty = season => ({ season, matches: 0, shots: [], links: {}, names: {} });

/** Record the user's match. fx: the fixture; res: the engine result. Called once per played match. */
export function recordMatch(c, fx, res) {
  const side = fx.h === c.userClubId ? 0 : 1;
  const b = c.shotbook ||= { cur: empty(c.season), prev: null };
  if (b.cur.season !== c.season) { b.prev = b.cur.matches ? b.cur : b.prev; b.cur = empty(c.season); }
  const cur = b.cur;
  cur.matches++;
  for (const e of res.events) {
    if (!(e.type in SHOT) || e.x == null) continue;
    const mine = e.side === side;
    cur.shots.push([+e.x.toFixed(2), +e.y.toFixed(3), +e.xg.toFixed(2), SHOT[e.type], mine ? 0 : 1]);
    if (!mine) continue;
    const key = `${e.kp || '-'}>${e.pid}`, l = cur.links[key] ||= [0, 0, 0];
    l[0]++; l[1] = +(l[1] + e.xg).toFixed(2); if (e.type === 'goal') l[2]++;
    cur.names[e.pid] = e.name; if (e.kp && e.type === 'goal' && e.name2) cur.names[e.kp] = e.name2;
  }
}

/** The book for display: this season if it has matches, otherwise last season. */
export function seasonBook(c) {
  const b = c.shotbook; if (!b) return null;
  if (b.cur?.matches) return b.cur;
  return b.prev?.matches ? b.prev : null;
}
/** Shots in the shape the analysis views use. */
export const bookShots = book => book.shots.map(([x, y, xg, o, s], i) => ({ id: i + 1, x, y, xg, type: OUTCOMES[o], mine: s === 0 }));
/** Creator → shooter pairs, best first. */
export function partnerships(book, nameOf) {
  return Object.entries(book.links).map(([k, [n, xg, goals]]) => { const [kp, pid] = k.split('>'); return { kp: kp === '-' ? null : kp, pid, n, xg, goals, from: kp === '-' ? null : nameOf(kp) || book.names[kp] || '?', to: nameOf(pid) || book.names[pid] || '?' }; })
    .sort((a, b) => b.xg - a.xg);
}
