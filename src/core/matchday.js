// Matchday (finance F2): supporters, rivals, ticket prices and the attendance demand model.
//
// Every club has a fanbase (how many people would come to an ordinary game at a normal price), a supporter
// satisfaction score (0-100), a default ticket price and, from geography, its rivals. A home crowd is the demand for
// that match, capped by capacity:
//
//   demand = fanbase × 0.8 × league position × form × visitors' pull × derby × satisfaction × stakes × price × day
//
// The same crowd sets the gate money and feeds the match engine's home-crowd effect (cfg.fill), so a fuller ground
// helps the home side a little: cheap tickets buy atmosphere and goodwill at the cost of income. All money is whole
// pounds at the game's own scale (see docs/FINANCE.md).
import { stream } from './rng.js';
import { TICKET } from './finance.js';
import { facMult, openSeats } from './infra.js';

export const TYPICAL_CAP = [40000, 19000, 11000, 6500]; // as in gen.js: a division's typical ground
export const FAN_RATIO = [1.05, 0.95, 0.88, 0.82]; // a division's normal fanbase for its typical ground: lower leagues rarely fill theirs
export const SPEND = [8, 6, 5, 4.5]; // food, drink, programmes and shop, per head
const OPS_HEAD = [3, 2, 1.5, 1.2], OPS_FIX = [50000, 15000, 5000, 2000]; // stewarding, policing, staff, cleaning
const ELASTIC = 0.9; // demand falls by e^(−0.9 × the fraction above the division's normal price)
export const PRICE_MIN = 0.5, PRICE_MAX = 2.5; // of the division's normal price
// Season tickets (F3): bought before the first match, they reserve a seat at every home league game.
export const ST_GAMES = 19, ST_DISC = 0.2; // home league games covered; the usual discount on 19 match tickets
export const ST_SHARE = [0.6, 0.5, 0.44, 0.4]; // share of the fanbase who buy at the usual discount when content
const ST_ELASTIC = 1.4, ST_SHOW = [0.88, 0.96], ST_OVERLAP = 0.9; // holders who come; holders already in a match's demand

// Approximate positions (lat, lon) of the real towns clubs are named after, for derbies.
const TOWN = {
  Highbury: [51.555, -0.108], Aston: [52.509, -1.885], Bournemouth: [50.735, -1.838], Brentford: [51.488, -0.289], Brighton: [50.862, -0.083],
  Burnley: [53.789, -2.230], Chelsea: [51.482, -0.191], Croydon: [51.398, -0.086], Everton: [53.439, -2.966], Fulham: [51.475, -0.222],
  Leeds: [53.778, -1.572], Liverpool: [53.431, -2.961], Manchester: [53.463, -2.291], Newcastle: [54.976, -1.622], Nottingham: [52.940, -1.133],
  Sunderland: [54.915, -1.388], Tottenham: [51.604, -0.066], 'West Ham': [51.539, -0.017], Wolverhampton: [52.590, -2.130],
  Birmingham: [52.476, -1.868], Blackburn: [53.729, -2.489], Bristol: [51.440, -2.620], Charlton: [51.486, 0.036], Coventry: [52.448, -1.496],
  Derby: [52.915, -1.447], Hull: [53.746, -0.368], Ipswich: [52.055, 1.145], Leicester: [52.620, -1.142], Middlesbrough: [54.578, -1.217],
  Millwall: [51.486, -0.051], Norwich: [52.622, 1.309], Oxford: [51.716, -1.208], Portsmouth: [50.796, -1.064], Preston: [53.772, -2.688],
  'Queens Park': [51.509, -0.232], Sheffield: [53.370, -1.471], Southampton: [50.906, -1.391], Stoke: [52.988, -2.176], Swansea: [51.643, -3.935],
  Watford: [51.650, -0.402], 'West Bromwich': [52.509, -1.964], Wrexham: [53.052, -3.004], Wimbledon: [51.405, -0.191], Barnsley: [53.552, -1.468],
  Blackpool: [53.805, -3.048], Bolton: [53.581, -2.536], Bradford: [53.804, -1.759], Burton: [52.822, -1.627], Cardiff: [51.473, -3.203],
  Doncaster: [53.510, -1.114], Exeter: [50.731, -3.521], Huddersfield: [53.654, -1.768], Leyton: [51.560, -0.013], Lincoln: [53.218, -0.541],
  Luton: [51.884, -0.432], Mansfield: [53.138, -1.201], Northampton: [52.235, -0.933], Peterborough: [52.565, -0.240], Plymouth: [50.388, -4.151],
  Burslem: [53.050, -2.192], Reading: [51.422, -0.983], Rotherham: [53.428, -1.362], Stevenage: [51.890, -0.194], Stockport: [53.400, -2.150],
  Wigan: [53.548, -2.654], Wycombe: [51.631, -0.800], Accrington: [53.765, -2.371], Barnet: [51.616, -0.231], Barrow: [54.118, -3.235],
  Bromley: [51.390, 0.022], Cambridge: [52.212, 0.154], Cheltenham: [51.906, -2.060], Chesterfield: [53.254, -1.425], Colchester: [51.923, 0.898],
  Crawley: [51.100, -0.195], Crewe: [53.087, -2.436], Fleetwood: [53.917, -3.025], Gillingham: [51.384, 0.561], Grimsby: [53.570, -0.046],
  Harrogate: [53.983, -1.517], 'Milton Keynes': [52.010, -0.734], Newport: [51.588, -2.988], Notts: [52.943, -1.137], Oldham: [53.555, -2.129],
  Salford: [53.514, -2.391], Shrewsbury: [52.689, -2.749], Swindon: [51.564, -1.771], Tranmere: [53.373, -3.033], Walsall: [52.565, -1.991],
};
const townOf = club => club.name.replace(/ \S+$/, '');
function km([a, b], [c, d]) {
  const x = (d - b) * Math.cos((a + c) / 2 * Math.PI / 180), y = c - a;
  return Math.sqrt(x * x + y * y) * 111.2;
}

/** Derby intensity from distance: a same-city derby matters most. */
const derbyK = dist => dist < 20 ? 1.3 : dist < 45 ? 1.18 : 1.08;

/** Each club's rivals: up to two nearest clubs within 45 km, else its nearest within 100 km. Seeded pairs if no map. */
function assignRivals(world) {
  const pos = new Map(world.clubs.map(cl => [cl.id, TOWN[townOf(cl)]]));
  for (const cl of world.clubs) {
    const p = pos.get(cl.id);
    if (!p) continue;
    const near = world.clubs.filter(o => o.id !== cl.id && pos.get(o.id)).map(o => ({ id: o.id, d: km(p, pos.get(o.id)) })).sort((a, b) => a.d - b.d);
    let pick = near.filter(x => x.d < 45).slice(0, 2);
    if (!pick.length && near[0]?.d < 100) pick = [near[0]];
    cl.supp.rivals = pick.map(x => ({ id: x.id, k: derbyK(x.d) }));
  }
  // Clubs with no position (invented names): seeded pairs within each division.
  const rest = world.clubs.filter(cl => !pos.get(cl.id));
  const rng = stream(world.seed, 'rivals');
  for (let d = 0; d < 4; d++) {
    const list = rest.filter(cl => cl.division === d);
    for (let i = list.length - 1; i > 0; i--) { const j = rng.int(0, i); [list[i], list[j]] = [list[j], list[i]]; }
    for (let i = 0; i + 1 < list.length; i += 2) { list[i].supp.rivals = [{ id: list[i + 1].id, k: 1.18 }]; list[i + 1].supp.rivals = [{ id: list[i].id, k: 1.18 }]; }
  }
}

/** Supporters for every club, created once (new careers and upgraded saves). */
export function initSupport(world) {
  if (world.clubs.every(cl => cl.supp)) return;
  const rng = stream(world.seed, 'supporters');
  for (const cl of world.clubs) {
    if (cl.supp) continue;
    cl.supp = { fans: Math.round(cl.capacity * FAN_RATIO[cl.division] * rng.range(0.85, 1.15) / 10) * 10, sat: 55, price: TICKET[cl.division], exp: 10, rivals: [], drv: { res: 0, price: 0, table: 0 }, fg: 0 };
  }
  assignRivals(world);
}

export const refPrice = club => TICKET[club.division];
export const rivalK = (club, oppId) => club.supp?.rivals?.find(r => r.id === oppId)?.k || 1;

/** The ticket price for one fixture: a per-match price if set (your club), else the club's default. */
export const fixtureKey = (season, round, cup = false) => `${cup ? 'c' : 'l'}${season}:${round}`;
export function priceFor(club, key) { return club.supp.over?.[key] ?? club.supp.price; }

// League tables and form, computed once per round (the demand model reads the table as it stood before the round).
let tcache = { k: null, c: null, m: null };
function standing(c, clubId, divTable) {
  const k = `${c.season}|${c.round}`;
  if (tcache.k !== k || tcache.c !== c) {
    tcache = { k, c, m: new Map() };
    for (let d = 0; d < 4; d++) { const t = divTable(c, d); t.forEach((r, i) => tcache.m.set(r.id, { pos: i + 1, n: t.length, p: r.p, form: r.form })); }
  }
  return tcache.m.get(clubId);
}

/**
 * The demand for a home game and the crowd it brings. `fx` is a fixture {h, a, cup?, neutral?}; `ctx` carries
 * divTable and the stage (cup rounds); `est` leaves out the luck of the day (forecasts). With `generic`, an ordinary league game against an average visitor at
 * `price` (the pricing table). Returns { att, demand, price, cap, fill, parts, derby }.
 */
export function crowdFor(c, home, away, ctx) {
  const s = home.supp, cap = openSeats(home), d = home.division, ref = refPrice(home);
  const st = ctx.divTable ? standing(c, home.id, ctx.divTable) : null;
  const posR = st && st.p >= 3 ? (st.pos - 1) / Math.max(1, st.n - 1) : (s.exp - 1) / 19;
  const parts = {};
  parts.pos = 0.88 + 0.24 * (1 - posR);
  const form = st?.form?.length >= 3 && !ctx.generic ? st.form.reduce((t, r) => t + (r === 'W' ? 3 : r === 'D' ? 1 : 0), 0) / st.form.length : 1.35;
  parts.form = Math.max(0.94, Math.min(1.06, 1 + 0.05 * (form - 1.35)));
  parts.opp = away && !ctx.generic ? 1 + 0.08 * Math.max(-1.2, Math.min(1.5, Math.log((away.supp?.fans || TYPICAL_CAP[d]) / TYPICAL_CAP[d]))) : 1;
  const dk = away && !ctx.generic ? rivalK(home, away.id) : 1;
  parts.derby = dk;
  parts.sat = 0.85 + 0.27 * s.sat / 100;
  const late = !ctx.cup && !ctx.generic && c.round >= 28;
  parts.stakes = ctx.playoff ? 1.15 : late && st && (st.pos <= 6 || st.pos > st.n - 4) ? 1.06 : 1;
  parts.day = ctx.cup ? 0.8 * (1 + 0.08 * (ctx.stage || 0)) : 1;
  const price = ctx.price ?? s.price;
  parts.price = Math.exp(-ELASTIC * (price / ref - 1));
  const noise = ctx.generic || ctx.est ? 1 : stream(c.seed, c.season, c.round, ctx.cup ? 'cupgate' : 'gate', home.id).range(0.95, 1.06);
  let demand = s.fans * 0.8 * noise;
  for (const v of Object.values(parts)) demand *= v;
  // Season-ticket holders (league games only) hold their seats whatever the fixture; most of them come. Match
  // tickets go to the rest of the demand, in the seats they leave. Holders paid in the summer, so only match
  // tickets earn money on the day.
  const H = ctx.cup || ctx.playoff ? 0 : Math.min(cap, ctx.holders ?? (s.st?.s === c.season ? s.st.n : 0));
  let att, walk, came = 0;
  if (H > 0) {
    const show = ctx.generic || ctx.est ? (ST_SHOW[0] + ST_SHOW[1]) / 2 : stream(c.seed, c.season, c.round, 'show', home.id).range(...ST_SHOW);
    walk = Math.max(0, Math.min(cap - H, Math.round(demand - H * ST_OVERLAP)));
    came = Math.round(H * show); att = came + walk;
  } else att = walk = Math.max(0, Math.min(cap, Math.round(demand)));
  return { att, walk, holders: came, demand: Math.round(demand), price, cap, fill: cap ? att / cap : 0, parts, derby: dk > 1 };
}

/** Matchday money for a crowd: match tickets (`paid` of the crowd: holders paid in the summer), food/drink/shop, and the cost of staging the game. */
export function gateMoney(club, att, price, paid = att) {
  const d = club.division;
  return { tickets: Math.round(paid * price), extras: Math.round(att * SPEND[d] * facMult(club, 'hospitality', 0.8) * facMult(club, 'commercial', 0.25)), ops: att ? Math.round(att * OPS_HEAD[d] + OPS_FIX[d]) : 0 };
}

/** An ordinary home league game at a given price: crowd and net money (the pricing table and the forecast). */
export function typicalGame(c, club, price = club.supp.price, divTable = null, holders = undefined) {
  const g = crowdFor(c, club, null, { generic: true, price, divTable, holders });
  const m = gateMoney(club, g.att, price, g.walk);
  return { ...g, ...m, net: m.tickets + m.extras - m.ops };
}

/** Clubs set their prices each season to fill most of the ground (your club keeps yours). */
function priceAI(c, club) {
  const s = club.supp, ref = refPrice(club);
  const posF = 0.88 + 0.24 * (1 - (s.exp - 1) / 19);
  const r = s.fans * 0.8 * posF * (0.85 + 0.27 * s.sat / 100) / club.capacity; // demand at the normal price
  const mult = Math.max(0.8, Math.min(1.4, 1 + Math.log(r / 0.93) / ELASTIC));
  s.price = Math.max(1, Math.round(ref * mult));
}

/** Season start: each club's expected finish (from squad strength) and the AI clubs' ticket prices. */
export function seasonStart(c, rankOf) {
  initSupport(c.world);
  const fresh = c.world.clubs.filter(cl => !cl.supp.priced);
  for (const cl of c.world.clubs) {
    cl.supp.exp = rankOf(cl);
    if (cl.supp.over) for (const k of Object.keys(cl.supp.over)) if (+k.slice(1).split(':')[0] < c.season) delete cl.supp.over[k];
    if (cl.id !== c.userClubId || fresh.includes(cl)) priceAI(c, cl); // your club starts at the price it charged before you
    if (cl.id !== c.userClubId || !cl.supp.stp) cl.supp.stp = stDefault(cl);
    cl.supp.priced = 1;
  }
}

// ---------- season tickets ----------
/** A season ticket at the usual discount on this season's match price. */
export const stDefault = club => Math.max(1, Math.round(ST_GAMES * club.supp.price * (1 - ST_DISC) / 5) * 5);
export const stSold = (c, club) => club.supp?.st?.s === c.season;
/** Discount a season ticket gives on buying 19 match tickets at the default price (negative: dearer). */
export const stDiscount = (club, price = club.supp.stp) => 1 - price / (ST_GAMES * club.supp.price);

/**
 * Season-ticket demand at a price: loyal supporters, more when they are happy and expect a good season, fewer as the
 * price rises, and few if it saves little on match tickets. Returns { n, revenue, renew, prev, disc }.
 */
export function stDemand(c, club, price = club.supp.stp) {
  const s = club.supp, d = club.division, ref = refPrice(club), perGame = price / ST_GAMES;
  const perf = 0.9 + 0.2 * (1 - ((s.exp ?? 10) - 1) / 19);
  const value = Math.exp(-ST_ELASTIC * (perGame / ((1 - ST_DISC) * ref) - 1));
  const saving = Math.max(0, Math.min(1.3, 1 + 2.5 * ((1 - perGame / s.price) - ST_DISC))); // why commit for no saving?
  const n = Math.max(0, Math.round(Math.min(club.capacity * 0.85, s.fans * 0.85, s.fans * ST_SHARE[d] * (0.7 + 0.6 * s.sat / 100) * perf * value * saving)));
  const prev = s.st?.s === c.season ? s.st.prev : s.st?.n || 0, lastP = s.st?.price || price;
  const renew = Math.max(0.4, Math.min(0.97, 0.55 + 0.4 * s.sat / 100 - 0.6 * Math.max(0, price / lastP - 1)));
  return { n, revenue: n * price, renew: prev ? Math.min(renew, n / prev) : null, prev, disc: stDiscount(club, price) };
}

/**
 * Sell the season's tickets, once a season, at each club's season-ticket price: AI clubs when the season is set up,
 * yours before your first match (`which`: 'ai' or 'user'). Supporters notice the price too. Returns your sale or null.
 */
export function sellSeasonTickets(c, post, which) {
  let mine = null;
  for (const cl of c.world.clubs) {
    const s = cl.supp;
    if (!s || s.st?.s === c.season || (cl.id === c.userClubId) !== (which === 'user')) continue;
    const q = stDemand(c, cl), prev = s.st?.n || 0;
    s.st = { s: c.season, n: q.n, price: s.stp, prev };
    if (q.n) post(c.world, cl, 'stix', q.revenue, `Season tickets: ${q.n.toLocaleString('en-GB')} sold at \u00a3${s.stp}`, `st:${c.season}`);
    s.sat = Math.max(0, Math.min(100, +(s.sat - Math.max(-3, Math.min(4, 6 * (-q.disc + ST_DISC)))).toFixed(1)));
    if (cl.id === c.userClubId) mine = { ...q, prev, price: s.stp };
  }
  return mine;
}

/** Supporters react to a result (and, at home, to the price and the atmosphere). Returns the change. */
export function afterMatch(c, club, opp, gf, ga, home, ctx = {}) {
  const s = club.supp;
  if (!s) return 0;
  const lvl = x => x.division * 20 + (x.supp?.exp ?? 10);
  const expPts = Math.max(0.3, Math.min(2.6, 1.35 + 0.06 * (lvl(opp) - lvl(club)) + (home ? 0.3 : -0.3)));
  const pts = gf > ga ? 3 : gf === ga ? 1 : 0;
  const dk = rivalK(club, opp.id);
  const res = (pts - expPts) * 1.6 * (dk > 1 ? 1.8 : 1);
  let price = 0;
  if (home && ctx.price) price = -3 * (ctx.price / refPrice(club) - 1) + (ctx.fill >= 0.98 ? 0.4 : 0);
  const st = ctx.pos ? (ctx.pos.p >= 6 ? ctx.pos.pos : s.exp) : s.exp;
  const target = 55 + 20 * Math.max(-1, Math.min(1, (s.exp - st) / 8));
  const table = 0.06 * (target - s.sat);
  const before = s.sat;
  s.sat = Math.max(0, Math.min(100, +(s.sat + res + price + table).toFixed(1)));
  const dv = s.drv ||= { res: 0, price: 0, table: 0 };
  dv.res = +(dv.res * 0.85 + res).toFixed(2); dv.price = +(dv.price * 0.85 + price).toFixed(2); dv.table = +(dv.table * 0.85 + table).toFixed(2);
  return s.sat - before;
}

/**
 * Season end: the fanbase grows with success and goodwill and drifts toward its division's normal size; mood
 * resets part of the way. `move` is +1 promoted, −1 relegated, 0 stayed (division already updated).
 */
export function seasonEnd(club, move, champion) {
  const s = club.supp;
  if (!s) return;
  const norm = TYPICAL_CAP[club.division] * FAN_RATIO[club.division];
  let g = 0.05 * (s.sat - 55) / 45 + (move > 0 ? 0.06 : move < 0 ? -0.05 : 0) + (champion ? 0.03 : 0) + 0.1 * Math.log(norm / s.fans);
  g = Math.max(-0.1, Math.min(0.12, g));
  s.fg = +g.toFixed(3);
  s.fans = Math.max(500, Math.round(s.fans * (1 + g) / 10) * 10);
  s.sat = +(s.sat + 0.3 * (55 - s.sat) + (move > 0 ? 8 : move < 0 ? -6 : 0)).toFixed(1);
  s.drv = { res: 0, price: 0, table: 0 };
}

export const SAT_WORDS = ['Furious', 'Unhappy', 'Content', 'Happy', 'Delighted'];
export const satWord = sat => SAT_WORDS[Math.min(4, Math.floor(sat / 20))];

/** Why supporters feel as they do: up to three short lines, biggest first. */
export function satDrivers(club) {
  const d = club.supp?.drv || {}, out = [];
  const add = (v, up, down) => { if (Math.abs(v) >= 0.8) out.push({ v, t: v > 0 ? up : down }); };
  add(d.res || 0, 'Results are beating expectations', 'Results are below expectations');
  add(d.price || 0, 'Tickets are seen as good value', 'Ticket prices are seen as steep');
  add(d.table || 0, 'The league position pleases them', 'The league position worries them');
  return out.sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 3);
}

/** A price's effect on supporter mood per home game, in words (the pricing table). */
export function priceMood(club, price) {
  const r = price / refPrice(club);
  return r <= 0.85 ? 'Pleased' : r <= 1.05 ? 'Neutral' : r <= 1.25 ? 'Grumbling' : 'Angry';
}
