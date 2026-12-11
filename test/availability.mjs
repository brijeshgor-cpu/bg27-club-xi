// Return dates for injured and suspended players match when they are actually available again.
import { previewWorld, newCareer, quickRound, endSeason, SEASON_END, userFixture, returnInfo, squad } from '../src/core/career.js';
import { available } from '../src/core/ai.js';
let checked = 0, right = 0, maybe = 0, wrong = [];
for (const seed of ['av1', 'av2', 'av3', 'av4', 'av5', 'av6']) {
  const w = previewWorld(seed), cl = w.clubs.filter(c => c.division === 3)[2], c = newCareer(w, cl.id, 'T');
  for (let season = 0; season < 2; season++) {
    const pending = new Map(); // player id -> predicted { round, kind }
    let guard = 0;
    while (c.round < SEASON_END && guard++ < 120) {
      const fx = userFixture(c), key = fx ? `${c.round}|${fx.cup ? 'cup' : 'league'}` : null;
      if (fx) for (const [id, pr] of pending) {
        const p = c.world.players[id];
        if (!p || p.clubId !== c.userClubId) { pending.delete(id); continue; }
        if (available(p)) { checked++; if (pr.key === key) right++; else if (pr.sooner) maybe++; else wrong.push({ seed, id, pr: pr.key, got: key }); pending.delete(id); }
      }
      quickRound(c);
      if (fx) for (const pr of pending.values()) pr.n--;
      if (c.sacked) { c.sacked = false; c.board.confidence = 50; }
      // Predict when a player drops out, and again if a new injury or ban lengthens his absence.
      for (const p of squad(c)) if (!available(p)) {
        const r = returnInfo(c, p), old = pending.get(p.id);
        if (r?.back && (!old || r.n > old.n)) pending.set(p.id, { key: `${r.back.round}|${r.back.kind === 'league' || r.back.kind.startsWith('Play') ? 'league' : 'cup'}`, sooner: r.sooner, n: r.n });
      }
    }
    endSeason(c); c.offers = null;
  }
}
console.log(`availability: ${right}/${checked} exact, ${maybe} earlier because of a cup tie flagged as possible, ${wrong.length} wrong`);
if (wrong.length) { console.log(wrong.slice(0, 5)); process.exit(1); }
if (checked < 30) { console.log('too few cases'); process.exit(1); }
