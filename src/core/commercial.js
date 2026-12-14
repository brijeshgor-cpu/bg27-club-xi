// Commercial (finance F3): broadcasting money and commercial deals.
//
// Broadcasting: each division's TV deal pays every club an equal share in ten monthly instalments (August to May),
// a facility fee to both clubs whenever a match is shown live (the most attractive fixtures each round), and a merit
// payment for league position at the end of the season (the league prize money, finance.js). A relegated club gets
// parachute payments for two seasons, paid with the instalments, that stop if it goes back up.
//
// Commercial deals: up to five slots (main shirt sponsor, kit supplier, commercial partners, training ground,
// stadium naming rights). The last two open up as the fanbase grows. A deal's value comes from the club's division,
// fanbase, last season and supporter mood. AI clubs sign the plain deal on offer; you choose between three offers per
// open slot (security, a longer deal, or less guaranteed money with bonuses) before the first match, or your
// assistant signs the safest one. Signed deals run their term: there is no cancelling and no signing fee, so nothing
// is gained by renegotiating. Guaranteed money is paid weekly over the league season; bonuses when earned.
import { stream } from './rng.js';
import { post } from './ledger.js';
import { TYPICAL_CAP, FAN_RATIO, rivalK } from './matchday.js';
import { facMult } from './infra.js';

export const TV_SHARE = [4.2e6, 0.75e6, 0.4e6, 0.22e6]; // equal share per club per season
export const TV_PICKS = [3, 2, 1, 1], TV_FEE = [120000, 25000, 10000, 8000]; // live matches a round; fee per club
export const PARA = [0.5, 0.25]; // parachute: share of the TV money lost, in the first and second season down
const TV_EVERY = 4, LEAGUE = 38; // an instalment every fourth league round: 10 a season

export const COMM = [5.0e6, 2.7e6, 2.5e6, 1.75e6]; // a typical club's commercial value with every slot filled (F6: League One/Two
// widened so that a club moving between them, with the same fanbase, is worth more to sponsors in the higher division)
export const SLOTS = [
  { k: 'shirt', label: 'Main shirt sponsor', share: 0.42, fans: 0 },
  { k: 'kit', label: 'Kit supplier', share: 0.22, fans: 0 },
  { k: 'partners', label: 'Commercial partners', share: 0.12, fans: 0 },
  { k: 'training', label: 'Training ground', share: 0.09, fans: 9000 },
  { k: 'naming', label: 'Stadium naming rights', share: 0.15, fans: 22000 },
];
const NAMES = ['Vertex', 'Apex', 'Nova', 'Harbour', 'Northgate', 'Crest', 'Summit', 'Brightwater', 'Ironbridge', 'Meridian', 'Kestrel', 'Lumen', 'Redline', 'Oakridge', 'Bluefin', 'Stratus', 'Halcyon', 'Pinnacle', 'Evergreen', 'Copperfield', 'Westmoor', 'Saltire', 'Larkspur', 'Foxglove'];
const TRADES = ['Energy', 'Sports', 'Technologies', 'Insurance', 'Building Society', 'Logistics', 'Motors', 'Brewing', 'Telecom', 'Bank', 'Holidays', 'Foods', 'Homes', 'Airways'];
const KIT = ['Stridewell', 'Kinetik', 'Forma', 'Velocita', 'Arrowline', 'Pacer', 'Tempo Athletic', 'Northpeak'];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const round = (v, to = 1000) => Math.round(v / to) * to;

// ---------- broadcasting ----------
/** The live TV picks for a league round: the most attractive fixtures (big crowds, derbies, top sides). */
export function tvPicks(c, d, r) {
  const list = c.fixtures?.[d]?.[r];
  if (!list) return [];
  const by = new Map(c.world.clubs.map(cl => [cl.id, cl]));
  const appeal = fx => {
    const h = by.get(fx.h), a = by.get(fx.a);
    return ((h.supp?.fans || 0) + (a.supp?.fans || 0)) * rivalK(h, a.id) * ((h.supp?.exp ?? 10) <= 6 && (a.supp?.exp ?? 10) <= 6 ? 1.15 : 1);
  };
  return list.map(fx => ({ fx, v: appeal(fx) })).sort((x, y) => y.v - x.v || x.fx.h.localeCompare(y.fx.h)).slice(0, TV_PICKS[d]).map(x => x.fx);
}
/** Clubs shown live this round (league picks; every play-off match). */
export function onTV(c, lists) {
  const ids = new Set();
  if (c.round < LEAGUE) { for (let d = 0; d < 4; d++) for (const fx of tvPicks(c, d, c.round)) { ids.add(fx.h); ids.add(fx.a); } }
  else for (const fx of lists) { ids.add(fx.h); ids.add(fx.a); }
  return ids;
}
export const isInstalment = r => r < LEAGUE && r % TV_EVERY === 0;
export const instalments = () => Math.ceil(LEAGUE / TV_EVERY);
/** This season's parachute payment for a club (0 if none or promoted again). */
export const parachute = (club, season) => (club.para || []).find(p => p.s === season && club.division > p.from)?.a || 0;

/** Relegated: two seasons of parachute payments. Called with the division already updated. */
export function relegated(club, from, to, season) {
  const lost = TV_SHARE[from] - TV_SHARE[to];
  club.para = PARA.map((f, i) => ({ s: season + 1 + i, a: round(f * lost), from }));
}

// ---------- commercial deals ----------
/** What the club is worth to sponsors per season with every slot filled. */
export function commValue(club) {
  const s = club.supp, d = club.division, norm = TYPICAL_CAP[d] * FAN_RATIO[d];
  const size = clamp(Math.pow((s?.fans || norm) / norm, 0.7), 0.5, 2.5);
  const h = (club.history || []).at(-1);
  const perf = !h ? 1 : h.div > d ? 1.05 : h.div < d ? 0.95 : 1.06 - 0.12 * (h.pos - 1) / 19; // last season
  const mood = 0.92 + 0.16 * (s?.sat ?? 55) / 100;
  const fac = facMult(club, 'commercial', 0.6); // against the usual commercial operation for the division (infra.js)
  return COMM[d] * size * perf * mood * fac;
}
export const slotOpen = (club, slot) => (club.supp?.fans || 0) >= slot.fans;
const active = (club, season) => (club.comm?.deals || []).filter(x => x.from <= season && x.to >= season);
export const dealsOf = (club, season) => active(club, season);
export const guaranteed = (club, season) => active(club, season).reduce((t, x) => t + x.g, 0);

function sponsorName(rng, slot, used) {
  for (let i = 0; i < 20; i++) {
    const n = slot === 'kit' ? rng.pick(KIT) : `${rng.pick(NAMES)} ${rng.pick(TRADES)}`;
    if (!used.has(n.split(' ')[0])) { used.add(n.split(' ')[0]); return n; }
  }
  return `${rng.pick(NAMES)} Group`;
}

/** Three offers for an open slot: always a one-season deal for security, then two of: longer, promotion/top-six bonus, win bonus, cup bonus. */
function makeOffers(c, club, slot, used) {
  const rng = stream(c.seed, c.season, 'sponsor', club.id, slot.k), d = club.division;
  const G = commValue(club) * slot.share * rng.range(0.92, 1.08);
  const kinds = rng.shuffle(['long', 'goal', 'win', 'cup']).slice(0, 2);
  const one = (kind) => {
    const o = { slot: slot.k, kind, name: sponsorName(rng, slot.k, used), yrs: 1, g: round(G), bonus: null };
    if (kind === 'long') { o.yrs = rng.int(2, 3); o.g = round(G * 1.04); }
    if (kind === 'goal') { o.g = round(G * 0.72); o.bonus = d === 0 ? { k: 'top6', a: round(G * 0.9) } : { k: 'promo', a: round(G * 1.2) }; }
    if (kind === 'win') { o.g = round(G * 0.65); o.bonus = { k: 'win', a: round(G * 0.028, 100) }; }
    if (kind === 'cup') { o.g = round(G * 0.85); o.bonus = { k: 'cup', a: round(G * 0.05, 100) }; }
    return o;
  };
  return [one('secure'), ...kinds.map(one)];
}

export const BONUS_TEXT = { promo: 'if promoted', top6: 'for a top-six finish', win: 'per league win', cup: 'per cup round won' };

/**
 * Season start: deals that ran out are dropped; AI clubs fill every open slot with the plain offer (one to three
 * seasons); your club gets three offers per open slot. Returns the slots you have offers for.
 */
export function commercialStart(c) {
  const out = [];
  for (const cl of c.world.clubs) {
    const cm = (cl.comm ||= { deals: [], offers: null });
    cm.deals = cm.deals.filter(x => x.to >= c.season);
    const used = new Set(cm.deals.map(x => x.name.split(' ')[0]));
    const open = SLOTS.filter(sl => slotOpen(cl, sl) && !cm.deals.some(x => x.slot === sl.k));
    if (cl.id === c.userClubId) {
      if (cm.offers?.s === c.season) continue;
      cm.offers = open.length ? { s: c.season, slots: Object.fromEntries(open.map(sl => [sl.k, makeOffers(c, cl, sl, used)])) } : null;
      out.push(...open.map(sl => sl.k));
    } else {
      const rng = stream(c.seed, c.season, 'sponsor-ai', cl.id);
      for (const sl of open) cm.deals.push({ slot: sl.k, name: sponsorName(rng, sl.k, used), g: round(commValue(cl) * sl.share), bonus: null, from: c.season, to: c.season + rng.int(0, 1) });
      cm.offers = null;
    }
  }
  return out;
}

/** Sign one of the offers for a slot (your club, before the first match). Returns the deal, or null. */
export function signOffer(c, club, slot, i) {
  const cm = club.comm, o = cm?.offers?.s === c.season ? cm.offers.slots[slot]?.[i] : null;
  if (!o || cm.deals.some(x => x.slot === slot && x.to >= c.season)) return null;
  const deal = { slot, name: o.name, g: o.g, bonus: o.bonus, from: c.season, to: c.season + o.yrs - 1, kind: o.kind };
  cm.deals.push(deal);
  delete cm.offers.slots[slot];
  if (!Object.keys(cm.offers.slots).length) cm.offers = null;
  return deal;
}
export const offersOpen = (c, club) => club.comm?.offers?.s === c.season && c.round === 0 ? club.comm.offers.slots : null;

/** Before the first match: any slot you left open gets its one-season offer. Returns the deals signed. */
export function autoSign(c, club) {
  const slots = club.comm?.offers?.s === c.season ? Object.keys(club.comm.offers.slots) : [];
  const out = slots.map(k => signOffer(c, club, k, 0)).filter(Boolean);
  if (club.comm) club.comm.offers = null;
  return out;
}

/**
 * A round's commercial money for a club: the weekly share of its guaranteed deals (league rounds), the TV
 * instalment and any parachute (every fourth round), and the live-TV facility fee. Returns what was posted.
 */
export function commercialRound(c, club, live, opp = '') {
  const s = c.season, r = c.round, d = club.division, out = { sponsor: 0, tv: 0 };
  if (r < LEAGUE) {
    const g = guaranteed(club, s);
    if (g) out.sponsor = post(c.world, club, 'sponsor', g / LEAGUE, 'Sponsorship and commercial deals', `spon:${s}:${r}`);
  }
  if (isInstalment(r)) {
    const k = r / TV_EVERY + 1, n = instalments();
    out.tv += post(c.world, club, 'tv', TV_SHARE[d] / n, `Broadcasting: ${['Premier', 'Championship', 'League One', 'League Two'][d]} TV deal (${k} of ${n})`, `tv:${s}:${r}`);
    const pa = parachute(club, s);
    if (pa) out.tv += post(c.world, club, 'tv', pa / n, `Parachute payment (${k} of ${n})`, `para:${s}:${r}`);
  }
  if (live) out.tv += post(c.world, club, 'tv', TV_FEE[d], `Live TV facility fee${opp ? ` v ${opp}` : ''}`, `tvfee:${s}:${r}`);
  return out;
}

/** Bonuses earned (your deals): a league win, a cup round won, or the season's outcome. Returns the total paid. */
export function payBonus(c, club, kind, tag, label) {
  let t = 0;
  for (const x of active(club, c.season)) if (x.bonus?.k === kind) t += post(c.world, club, 'sponsor', x.bonus.a, `${label}: ${x.name}`, `bon:${kind}:${x.slot}:${tag}`);
  return t;
}
export const SLOT_LABEL = Object.fromEntries(SLOTS.map(x => [x.k, x.label]));
