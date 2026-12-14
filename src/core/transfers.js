// Transfer market: asking prices and AI-to-AI trading. User deals are negotiated in negotiation.js.
import { hashStr } from './rng.js';
import { transfer } from './ledger.js';
import { overall } from './player.js';

export const WINDOW = r => r <= 4 || (r >= 19 && r <= 22);
export const MAX_SQUAD = 32, MIN_SQUAD = 18;

export function askingPrice(p, world) {
  if (!p.clubId) return Math.round(p.value * 0.25 / 1e4) * 1e4;
  const club = world.clubs.find(c => c.id === p.clubId);
  const ranked = club.squad.map(id => world.players[id]).filter(x => x.pos === p.pos).sort((a, b) => b.ovr - a.ovr);
  const key = ranked.indexOf(p) === 0 ? 0.45 : 0.15;
  return Math.round(p.value * (1.1 + key) * (p.listed ? 0.85 : 1) / 1e4) * 1e4;
}

/** Estimated potential range (unscouted players show a band around the true value). */
export function potentialRange(p, scouted, sharp = 0) { // sharp: the scouting network's benefit (infra.js), narrows the estimate
  if (scouted) return [p.potential, p.potential];
  const h = hashStr(p.id), w = Math.round((4 + (h % 5)) * (1 - 0.8 * sharp)), off = ((h >> 4) % (w + 1)) - Math.floor(w / 2);
  const mid = p.potential + off;
  return [Math.max(p.ovr, mid - w), Math.min(99, mid + w)];
}

/** Players will not drop to a club far below their level. */
/** Will a player move here? He must not be far better than the club's best man; `margin` grows with manager reputation. */
export function willJoin(p, buyer, world, margin = 5) {
  const top = Math.max(...buyer.squad.map(id => world.players[id]?.ovr || 0));
  return p.ovr <= top + margin;
}

export function buy(world, buyer, p, price) {
  const seller = world.clubs.find(c => c.id === p.clubId);
  if (buyer.budget < price || buyer.squad.length >= MAX_SQUAD) return false;
  buyer.budget -= price; transfer(world, buyer, seller, price, 'buys', 'sales', `${p.name}${seller ? ` from ${seller.name}` : ''} to ${buyer.name}`);
  if (seller) { seller.squad = seller.squad.filter(id => id !== p.id); seller.budget += Math.round(price * 0.6); }
  else world.freeAgents = world.freeAgents.filter(id => id !== p.id);
  p.clubId = buyer.id; buyer.squad.push(p.id); p.listed = false; p.morale = Math.min(90, p.morale + 8);
  return true;
}

/** AI transfer activity for one window round. Returns news strings. */
export function aiTransfers(world, userClubId, season, rng, n = 6) {
  const news = [];
  const ai = world.clubs.filter(c => c.id !== userClubId);
  for (let i = 0; i < n; i++) {
    const club = rng.pick(ai);
    if (club.squad.length >= 28) continue;
    const sq = club.squad.map(id => world.players[id]);
    const groups = { GK: ['GK'], DEF: ['CB', 'FB'], MID: ['DM', 'CM', 'AM'], ATT: ['WG', 'ST'] };
    let weakest = null, wv = 1e9;
    for (const [g, ps] of Object.entries(groups)) {
      const top = sq.filter(p => ps.includes(p.pos)).sort((a, b) => b.ovr - a.ovr).slice(0, g === 'GK' ? 1 : 3);
      const v = top.reduce((t, p) => t + p.ovr, 0) / Math.max(1, top.length);
      if (v < wv) { wv = v; weakest = ps; }
    }
    // Look at listed players, free agents and players at clubs in lower divisions.
    const cands = Object.values(world.players).filter(p => !p.retired && weakest.includes(p.pos) && !p.loan && p.clubId !== club.id && p.clubId !== userClubId && p.ovr > wv + 1 && p.age <= 31);
    const affordable = cands.filter(p => askingPrice(p, world) <= club.budget * 0.7 && willJoin(p, club, world)).filter(p => !p.clubId || p.listed || world.clubs.find(c => c.id === p.clubId).division > club.division || rng.chance(0.15));
    if (!affordable.length) continue;
    const target = rng.pick(affordable.sort((a, b) => b.ovr - a.ovr).slice(0, 5));
    const price = askingPrice(target, world), from = world.clubs.find(c => c.id === target.clubId);
    if (from && from.squad.length <= 20) continue;
    if (buy(world, club, target, price)) news.push(`${club.name} sign ${target.name} (${target.pos}, ${target.ovr}) ${from ? 'from ' + from.name : 'on a free'} for ${fmtMoney(price)}.`);
  }
  // Sell surplus: AI clubs over 28 release lowest players to free agency.
  for (const c of ai) while (c.squad.length > 28) {
    const worst = c.squad.map(id => world.players[id]).sort((a, b) => a.ovr - b.ovr)[0];
    c.squad = c.squad.filter(id => id !== worst.id); worst.clubId = null; world.freeAgents.push(worst.id);
  }
  return news;
}

export function fmtMoney(v) {
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  if (a >= 1e6) return `${s}£${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}m`;
  if (a >= 1e3) return `${s}£${Math.round(a / 1e3)}k`;
  return `${s}£${a}`;
}
export { overall };
