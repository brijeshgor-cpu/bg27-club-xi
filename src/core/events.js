// Club events (Phase D): decisions that arise from the state of your career. Each comes with two or three choices,
// each choice with a cost as well as a benefit, worked through the systems that already exist (player morale, board
// confidence, the ledger, supporters, budgets, facilities). One event waits at a time, in the inbox on the home
// screen; if you do not answer within DEADLINE rounds the assistant takes the cautious choice (`def`) and says so.
// About 8–10 a season. AI clubs have takeovers and owner crises too, reported as news.
import { userClub, clubById, squad, addNews, LEAGUE_ROUNDS } from './career.js';
import { stream } from './rng.js';
import { post, transfer } from './ledger.js';
import { adjust } from './board.js';
import { weeklyWage, hasTrait } from './player.js';
import { fmtMoney, WINDOW } from './transfers.js';
import { removeFromLineup, openLoanOut } from './negotiation.js';
import { loanOffer, borrow } from './strategy.js';
import { squadRoles } from './reports.js';

export const DEADLINE = 2, MIN_GAP = 3, CHANCE = 0.45;
const REV = [46e6, 16e6, 8e6, 4e6]; // a typical season's revenue by division: scales the money in events
const abs = c => c.season * 50 + c.round;
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function eventState(c) { return (c.events ||= { pending: null, log: [], last: {}, promises: [], owner: null, seq: 0 }); }

function mood(c, p, d, why) {
  if (!p || !d) return;
  p.morale = clampN(p.morale + d, 10, 98);
  (p.mlog ||= []).unshift({ s: c.season, r: c.round, d, why }); p.mlog = p.mlog.slice(0, 6);
}
const sat = (cl, d) => { if (cl.supp) cl.supp.sat = clampN(cl.supp.sat + d, 0, 100); };
const avgRating = p => (p.ratingN ? p.ratingSum / p.ratingN : 0);
const topBy = (arr, f) => [...arr].sort((a, b) => f(b) - f(a));

/** An AI club that can buy `p` now (same or higher division, with the money); null if none. */
function buyerFor(c, p, fee) {
  const cl = userClub(c);
  return topBy(c.world.clubs.filter(x => x.id !== cl.id && x.division <= cl.division && x.balance > fee * 1.5), x => x.balance)[0] || null;
}
function sellPlayer(c, p, fee, why) {
  const cl = userClub(c), b = buyerFor(c, p, fee);
  if (!b) return null;
  removeFromLineup(c, p.id);
  cl.squad = cl.squad.filter(id => id !== p.id); b.squad.push(p.id); p.clubId = b.id; p.listed = false;
  transfer(c.world, b, cl, fee, 'buys', 'sales', `${p.name} to ${b.name} (${why})`);
  if (p.wage < weeklyWage(p)) p.wage = weeklyWage(p);
  return b;
}

// ---------- the events ----------
// when(c, x) → a weight (0: cannot happen now); make(c, rng) → { title, text, data, options: [{ k, label, note, ok? }] };
// apply[k](c, ev, rng) → the news line. `def` is the cautious choice the assistant takes at the deadline.
export const EVENTS = {
  transferRequest: {
    group: 'Players', cool: 20,
    pick: c => topBy(squad(c), p => p.ovr).slice(0, 6).find(p => p.morale < 35 && !p.loan && !promised(c, p.id)),
    when(c) { return WINDOW(c.round) && this.pick(c) ? 3 : 0; },
    make(c) {
      const p = this.pick(c), fee = Math.round(p.value * 1.1);
      return { title: `${p.name} hands in a transfer request`, text: `${p.name} (${p.pos}, ${p.ovr}) is unhappy and wants to leave. A club has asked about him at around ${fmtMoney(fee)}.`,
        data: { pid: p.id, fee }, options: [
          { k: 'sell', label: `Sell him for ${fmtMoney(fee)}`, note: 'You lose the player; the dressing room settles.' },
          { k: 'refuse', label: 'Refuse the request', note: 'He sulks, and other unsettled players take note.' },
          { k: 'contract', label: 'Offer a new contract (+25% wages)', note: 'He stays happy, at a cost on the wage bill.' }] };
    },
    def: 'refuse',
    apply: {
      sell(c, ev) { const p = c.world.players[ev.data.pid], b = p && sellPlayer(c, p, ev.data.fee, 'transfer request'); if (!b) return `No buyer came forward; ${p?.name || 'the player'} stays.`; adjust(c, 'events', 1); return `${p.name} sold to ${b.name} for ${fmtMoney(ev.data.fee)} after his transfer request.`; },
      refuse(c, ev) { const p = c.world.players[ev.data.pid]; mood(c, p, -8, 'Transfer request refused'); for (const q of squad(c)) if (q !== p && q.morale < 50) mood(c, q, -2, 'Unrest in the dressing room'); return `You turned down ${p?.name}'s request. He is not happy, and he is not alone.`; },
      contract(c, ev) { const p = c.world.players[ev.data.pid]; p.wage = Math.round(Math.max(p.wage, weeklyWage(p)) * 1.25 / 100) * 100; p.contract = Math.max(p.contract, c.season + 2); mood(c, p, 22, 'New contract'); return `${p.name} signs a new deal at ${fmtMoney(p.wage)} a week and withdraws his request.`; },
    },
  },
  playingTime: {
    group: 'Players', cool: 8,
    pick(c) { const roles = squadRoles(squad(c), c.tactics.formation); return squad(c).find(p => (p.benched || 0) >= 3 && roles[p.id] !== 'Squad player' && !p.injury && p.morale < 60 && !promised(c, p.id)); },
    when(c) { return this.pick(c) ? 2.5 : 0; },
    make(c) {
      const p = this.pick(c), opts = [
        { k: 'promise', label: 'Promise him 4 starts in the next 6 league matches', note: 'Keep it and he is happy; break it and he and the board remember.' },
        { k: 'earn', label: 'Tell him to earn his place', note: 'His morale drops.' }];
      if (WINDOW(c.round)) opts.push({ k: 'loan', label: 'Offer to loan him out', note: 'Opens loan talks; he may leave for the season.' });
      return { title: `${p.name} wants more football`, text: `${p.name} (${p.pos}, ${p.ovr}) has been left out for ${p.benched} matches and has asked for a meeting.`, data: { pid: p.id }, options: opts };
    },
    def: 'earn',
    apply: {
      promise(c, ev) { const p = c.world.players[ev.data.pid]; eventState(c).promises.push({ kind: 'starts', pid: p.id, season: c.season, need: 4, of: 6, got: 0, seen: 0 }); mood(c, p, 6, 'Promised more starts'); return `You promised ${p.name} four starts in the next six league matches.`; },
      earn(c, ev) { const p = c.world.players[ev.data.pid]; mood(c, p, -6, 'Told to earn his place'); return `${p.name} was told to earn his place.`; },
      loan(c, ev) { const p = c.world.players[ev.data.pid], r = openLoanOut(c, p.id); return r?.reason ? `${p.name} stays: ${r.reason}` : `Loan talks opened for ${p.name}. See Transfers.`; },
    },
  },
  payRise: {
    group: 'Players', cool: 12,
    pick: c => topBy(squad(c), p => p.ovr).slice(0, 5).find(p => !p.loan && p.contract > c.season && p.ratingN >= 5 && avgRating(p) >= 6.9 && p.wage < weeklyWage(p) * 0.92 && p.morale >= 35),
    when(c) { return this.pick(c) ? 2 : 0; },
    make(c) {
      const p = this.pick(c), wage = Math.round(weeklyWage(p) * 1.1 / 100) * 100;
      return { title: `${p.name}'s agent asks for a pay rise`, text: `${p.name} (${p.ovr}) is in form (average rating ${avgRating(p).toFixed(1)}) and earns ${fmtMoney(p.wage)} a week. His agent wants ${fmtMoney(wage)}.`,
        data: { pid: p.id, wage }, options: [
          { k: 'pay', label: `Pay ${fmtMoney(wage)} a week`, note: 'Wage bill rises; he stays focused.' },
          { k: 'refuse', label: 'Refuse: he has a contract', note: 'His morale falls.' },
          { k: 'list', label: 'Put him on the transfer list', note: 'Bids may come in; his morale falls while listed.' }] };
    },
    def: 'refuse',
    apply: {
      pay(c, ev) { const p = c.world.players[ev.data.pid]; p.wage = Math.max(p.wage, ev.data.wage); mood(c, p, 10, 'Pay rise'); return `${p.name} gets his rise to ${fmtMoney(p.wage)} a week.`; },
      refuse(c, ev) { const p = c.world.players[ev.data.pid]; mood(c, p, -10, 'Pay rise refused'); return `You refused ${p.name}'s pay demand.`; },
      list(c, ev) { const p = c.world.players[ev.data.pid]; p.listed = true; mood(c, p, -5, 'Transfer listed'); return `${p.name} is on the transfer list.`; },
    },
  },
  discipline: {
    group: 'Players', cool: 10,
    pick(c, rng) { const sq = squad(c).filter(p => !p.loan && !p.injury); if (!sq.length) return null; const hot = sq.filter(p => hasTrait(p, 'hothead')); return hot.length && rng.chance(0.7) ? rng.pick(hot) : rng.pick(sq); },
    when(c) { return squad(c).some(p => hasTrait(p, 'hothead')) ? 1.6 : 0.8; },
    make(c, rng) {
      const p = this.pick(c, rng), fine = Math.round(p.wage * 2 / 100) * 100;
      return { title: `${p.name} in trouble after a night out`, text: `${p.name} was involved in an incident in town and it is in the papers.`, data: { pid: p.id, fine }, options: [
        { k: 'fine', label: `Fine him two weeks' wages (${fmtMoney(fine)})`, note: 'He resents it; the rest of the squad sees standards kept.' },
        { k: 'drop', label: 'Drop him for the next match', note: 'He misses a match and is unhappy.' },
        { k: 'ignore', label: 'Deal with it privately', note: 'He is grateful; the board is not.' }] };
    },
    def: 'fine',
    apply: {
      fine(c, ev) { const p = c.world.players[ev.data.pid]; post(c.world, userClub(c), 'otherIn', ev.data.fine, `Fine: ${p.name}`); mood(c, p, -8, 'Fined by the club'); for (const q of squad(c)) if (q !== p) mood(c, q, 0.3, 'Standards kept'); return `${p.name} fined ${fmtMoney(ev.data.fine)}.`; },
      drop(c, ev) { const p = c.world.players[ev.data.pid]; p.suspended = Math.max(p.suspended || 0, 1); removeFromLineup(c, p.id); mood(c, p, -4, 'Dropped for discipline'); return `${p.name} is left out of the next match.`; },
      ignore(c, ev) { const p = c.world.players[ev.data.pid]; mood(c, p, 4, 'Backed by the manager'); adjust(c, 'events', -1.5); return `You kept ${p.name}'s night out in-house. The board would have liked a firmer line.`; },
    },
  },
  dressingRoom: {
    group: 'Players', cool: 12,
    when(c) { const r = c.results.filter(x => x.season === c.season).slice(-4); return r.length === 4 && r.filter(x => x.r === 'L').length >= 3 ? 3 : 0; },
    make(c) {
      const leader = squad(c).some(p => hasTrait(p, 'leader') && p.morale >= 50);
      return { title: 'Dressing room splits after a bad run', text: `Three defeats in four, and the senior players and the youngsters are blaming each other.${leader ? ' You have a leader in the squad who could help.' : ''}`, data: { leader }, options: [
        { k: 'meeting', label: 'Call a team meeting', note: leader ? 'With a leader to back you, it should clear the air.' : 'Without a leader in the room it could go either way.' },
        { k: 'seniors', label: 'Back the senior players', note: 'Players 28 and over are lifted; the young ones feel blamed.' },
        { k: 'youth', label: 'Back the young players', note: 'Players 23 and under are lifted; the seniors feel undermined.' }] };
    },
    def: 'meeting',
    apply: {
      meeting(c, ev, rng) { const good = ev.data.leader || rng.chance(0.5); for (const p of squad(c)) mood(c, p, good ? (ev.data.leader ? 5 : 2) : -2, 'Team meeting'); return good ? 'The team meeting cleared the air.' : 'The team meeting turned into a shouting match.'; },
      seniors(c) { for (const p of squad(c)) mood(c, p, p.age >= 28 ? 6 : p.age <= 23 ? -6 : 0, 'Took sides in the dressing room'); return 'You backed the senior players.'; },
      youth(c) { for (const p of squad(c)) mood(c, p, p.age <= 23 ? 6 : p.age >= 28 ? -6 : 0, 'Took sides in the dressing room'); return 'You backed the young players.'; },
    },
  },
  takeover: {
    group: 'Owner', cool: 250, // at most once in five seasons
    when(c) { const o = eventState(c).owner; return c.round >= 6 && c.round <= 30 && (!o || c.season - o.season >= 5) && c.season >= 2 ? (userClub(c).balance < 0 ? 0.6 : 0.25) : 0; },
    make(c, rng) {
      const cl = userClub(c), kind = rng.chance(cl.balance < 0 ? 0.6 : 0.35) ? 'stripper' : 'rich', cash = Math.round(REV[cl.division] * 0.45 / 1e5) * 1e5;
      const text = kind === 'rich'
        ? `A wealthy consortium has bought ${cl.name}. They will put in ${fmtMoney(cash)} and raise the wage budget, and they expect more: the objective goes up and their patience is shorter.`
        : `${cl.name} has been bought by an investor who plans to make the club pay for itself: your best-paid player is to be sold, the transfer budget is cut to nothing and the wage budget trimmed.`;
      return { title: kind === 'rich' ? 'Takeover: a wealthy new owner' : 'Takeover: a cost-cutting new owner', text: `${text} The takeover goes through whatever you say; how you react is up to you.`, data: { kind, cash }, options: [
        { k: 'welcome', label: 'Welcome the new owners', note: kind === 'rich' ? 'The new board likes you, and raises the target one more place.' : 'The board likes you; supporters do not.' },
        { k: 'neutral', label: 'Say nothing', note: 'No effect either way.' },
        { k: 'oppose', label: 'Speak out against it', note: kind === 'rich' ? 'The new board starts wary of you.' : 'Supporters are behind you; the new board is not.' }] };
    },
    def: 'neutral',
    imposed(c, ev) { // happens whatever the choice
      const cl = userClub(c), st = eventState(c); st.owner = { kind: ev.data.kind, season: c.season };
      if (ev.data.kind === 'rich') {
        post(c.world, cl, 'owner', ev.data.cash, 'New owners invest');
        cl.budget += Math.round(ev.data.cash * 0.7 / 1e5) * 1e5; cl.wageBudget = Math.round((cl.wageBudget || 0) * 1.15 / 5000) * 5000;
        c.board.objective.target = Math.max(1, c.board.objective.target - 2); c.board.objective.label = `Finish ${ordinal(c.board.objective.target)} or higher`;
        adjust(c, 'events', -6); // higher expectations: less room for error
        return `The new owners invest ${fmtMoney(ev.data.cash)}; the objective is now to finish ${ordinal(c.board.objective.target)} or higher.`;
      }
      const p = topBy(squad(c).filter(q => !q.loan), q => q.wage)[0], b = p && sellPlayer(c, p, Math.round(p.value * 0.85), 'sold by the new owners');
      if (b) post(c.world, cl, 'otherOut', -Math.round(p.value * 0.85 * 0.5), 'New owners take half the fee');
      cl.budget = 0; cl.wageBudget = Math.round((cl.wageBudget || 0) * 0.9 / 5000) * 5000;
      return `${b ? `${p.name} is sold to ${b.name}; ` : ''}the transfer budget is gone and the wage budget is cut by 10%.`;
    },
    apply: {
      welcome(c, ev) {
        adjust(c, 'events', ev.data.kind === 'rich' ? 6 : 4);
        if (ev.data.kind === 'stripper') { sat(userClub(c), -8); return 'You welcomed the new owners. Supporters are dismayed.'; }
        const o = c.board.objective; o.target = Math.max(1, o.target - 1); o.label = `Finish ${ordinal(o.target)} or higher`; // you have said you will deliver
        return `You welcomed the new owners, and they hold you to it: finish ${ordinal(o.target)} or higher.`;
      },
      neutral() { return 'You kept your counsel on the takeover.'; },
      oppose(c, ev) { adjust(c, 'events', -8); sat(userClub(c), ev.data.kind === 'stripper' ? 10 : -3); return 'You spoke out against the takeover.'; },
    },
  },
  ownerOffer: {
    group: 'Owner', cool: 50,
    when(c) { return c.round >= 3 && c.round <= 20 && c.board.confidence >= 55 && c.board.objective.target > 1 ? 1 : 0; },
    make(c) {
      const cl = userClub(c), cash = Math.round(REV[cl.division] * 0.12 / 1e5) * 1e5, t = Math.max(1, c.board.objective.target - 2);
      return { title: 'The owner offers money for ambition', text: `The owner will put ${fmtMoney(cash)} into the transfer budget if you aim higher this season: finish ${ordinal(t)} or better instead of ${ordinal(c.board.objective.target)}.`, data: { cash, t }, options: [
        { k: 'accept', label: `Take ${fmtMoney(cash)} and the higher target`, note: 'More to spend, and more to live up to.' },
        { k: 'decline', label: 'Decline politely', note: 'Nothing changes.' }] };
    },
    def: 'decline',
    apply: {
      accept(c, ev) { const cl = userClub(c); post(c.world, cl, 'owner', ev.data.cash, 'Owner investment'); cl.budget += ev.data.cash; c.board.objective.target = ev.data.t; c.board.objective.label = `Finish ${ordinal(ev.data.t)} or higher`; return `The owner invests ${fmtMoney(ev.data.cash)}; the target is now ${ordinal(ev.data.t)}.`; },
      decline() { return 'You declined the owner’s offer.'; },
    },
  },
  costCuts: {
    group: 'Owner', cool: 25,
    when(c) { const cl = userClub(c), bill = squad(c).reduce((t, p) => t + p.wage, 0); return cl.balance < 0 || (cl.wageBudget && bill > cl.wageBudget * 1.1) ? 2.5 : 0; },
    make(c) {
      const cl = userClub(c), p = topBy(squad(c).filter(q => !q.loan), q => q.wage)[0], o = loanOffer(c), need = Math.max(2e5, Math.round(Math.max(-cl.balance, REV[cl.division] * 0.05) / 1e5) * 1e5);
      const opts = [{ k: 'sell', label: `Sell ${p.name}, the top earner`, note: 'His wages go; so does he (85% of his value).' },
        { k: 'cut', label: 'Cut the wage budget by 15%', note: 'No signings until the summer; the squad hears about it.' }];
      if (o.ok) opts.push({ k: 'borrow', label: `Borrow ${fmtMoney(Math.min(o.max, need))} over 3 seasons`, note: 'Cash now, repayments with interest later.' });
      return { title: 'The owner demands cost cuts', text: `${cl.balance < 0 ? `The club is ${fmtMoney(-cl.balance)} in the red` : 'The wage bill is well over budget'} and the owner wants it dealt with.`, data: { pid: p.id, need: o.ok ? Math.min(o.max, need) : 0 }, options: opts };
    },
    def: 'cut',
    apply: {
      sell(c, ev) { const p = c.world.players[ev.data.pid], b = p && p.clubId === c.userClubId && sellPlayer(c, p, Math.round(p.value * 0.85), 'cost cutting'); return b ? `${p.name} sold to ${b.name} to cut costs.` : 'No buyer could be found; the owner is not pleased.'; },
      cut(c) { const cl = userClub(c); cl.wageBudget = Math.round((cl.wageBudget || 0) * 0.85 / 5000) * 5000; cl.budget = 0; for (const p of squad(c)) mood(c, p, -3, 'Cost cutting at the club'); return 'The wage budget is cut by 15% and the transfer budget frozen.'; },
      borrow(c, ev) { const r = borrow(c, ev.data.need, 3); return r.error ? `The loan fell through: ${r.error}` : `The club borrows ${fmtMoney(r.amount)} over three seasons.`; },
    },
  },
  fanProtest: {
    group: 'Supporters', cool: 12,
    when(c) { const s = userClub(c).supp; return s && s.sat < 40 ? 2.5 : 0; },
    make(c) {
      const cl = userClub(c), cost = Math.round(REV[cl.division] * 0.004 / 1000) * 1000;
      return { title: 'Supporters plan a protest', text: `Supporter mood is low (${Math.round(cl.supp.sat)}/100). A group is planning a protest at the next home match, over ${cl.supp.price > 0 ? 'ticket prices and results' : 'results'}.`, data: { cost }, options: [
        { k: 'cut', label: 'Cut ticket prices by 15%', note: 'Mood lifts; matchday income falls.' },
        { k: 'firm', label: 'Hold firm', note: 'The protest goes ahead and mood sinks further.' },
        { k: 'forum', label: `Hold a fans' forum (${fmtMoney(cost)})`, note: 'A small cost for a small lift.' }] };
    },
    def: 'forum',
    apply: {
      cut(c) { const s = userClub(c).supp; s.price = Math.max(1, Math.round(s.price * 0.85)); sat(userClub(c), 8); return `Ticket prices cut to £${s.price}.`; },
      firm(c) { sat(userClub(c), -5); return 'The protest went ahead outside the ground.'; },
      forum(c, ev) { post(c.world, userClub(c), 'otherOut', -ev.data.cost, "Fans' forum"); sat(userClub(c), 4); return "The fans' forum calmed things a little."; },
    },
  },
  sponsor: {
    group: 'Supporters', cool: 40,
    when() { return 0.7; },
    make(c) {
      const cl = userClub(c), cash = Math.round(REV[cl.division] * 0.06 / 1e4) * 1e4;
      return { title: 'A controversial sponsor calls', text: `A betting firm offers ${fmtMoney(cash)} for its name on the training kit. Supporters' groups have campaigned against deals like it.`, data: { cash }, options: [
        { k: 'take', label: `Take the ${fmtMoney(cash)}`, note: 'Money now; supporters are angry.' },
        { k: 'decline', label: 'Turn it down', note: 'Nothing changes.' }] };
    },
    def: 'decline',
    apply: {
      take(c, ev) { post(c.world, userClub(c), 'sponsor', ev.data.cash, 'Training kit sponsor (betting firm)'); sat(userClub(c), -8); return `The club takes ${fmtMoney(ev.data.cash)} from the betting firm. Supporters are not happy.`; },
      decline() { return 'You turned down the betting sponsor.'; },
    },
  },
  community: {
    group: 'Supporters', cool: 30,
    when() { return 0.8; },
    make(c) {
      const cl = userClub(c), cost = Math.round(REV[cl.division] * 0.005 / 1000) * 1000;
      return { title: 'Community day', text: `The club could open the training ground for a community day and school visits. It costs about ${fmtMoney(cost)} and a training session.`, data: { cost }, options: [
        { k: 'host', label: `Host it (${fmtMoney(cost)})`, note: 'More fans in the long run; a little lost fitness work.' },
        { k: 'skip', label: 'Not this season', note: 'Nothing changes.' }] };
    },
    def: 'skip',
    apply: {
      host(c, ev) { const cl = userClub(c); post(c.world, cl, 'otherOut', -ev.data.cost, 'Community day'); if (cl.supp) cl.supp.fans = Math.round(cl.supp.fans * 1.03); sat(cl, 3); for (const p of squad(c)) p.fitness = Math.max(30, p.fitness - 2); return 'The community day was a success: the fan base grows.'; },
      skip() { return 'No community day this season.'; },
    },
  },
  staffPoach: {
    group: 'Staff', cool: 50,
    key: c => ['training', 'scouting', 'medical'].find(k => (userClub(c).facilities?.[k] || 1) >= 2),
    when(c) { return this.key(c) ? 0.9 : 0; },
    make(c) {
      const cl = userClub(c), k = this.key(c), role = { training: 'head coach', scouting: 'chief scout', medical: 'head physio' }[k], cost = Math.round(REV[cl.division] * 0.01 / 1000) * 1000;
      return { title: `A rival wants your ${role}`, text: `Another club has offered your ${role} a better contract.`, data: { k, role, cost }, options: [
        { k: 'match', label: `Match the offer (${fmtMoney(cost)})`, note: 'He stays; it costs money.' },
        { k: 'release', label: 'Let him go', note: `Your ${k} facility works a level lower for half a season while a replacement settles.` }] };
    },
    def: 'match',
    apply: {
      match(c, ev) { post(c.world, userClub(c), 'otherOut', -ev.data.cost, `New contract: ${ev.data.role}`); return `Your ${ev.data.role} stays on improved terms.`; },
      release(c, ev) { userClub(c).facDip = { k: ev.data.k, rounds: 19 }; return `Your ${ev.data.role} leaves; the ${ev.data.k} facility is a level down until a replacement settles.`; },
    },
  },
  press: {
    group: 'Media', cool: 8,
    when() { return 1; },
    make(c, rng) {
      const q = rng.pick(['A journalist asks whether your job is safe.', 'A rival manager has called your side boring. The press want a reply.', 'You are asked about the referee from the last match.']);
      return { title: 'Press conference flashpoint', text: q, data: {}, options: [
        { k: 'calm', label: 'Keep it calm', note: 'Nothing changes.' },
        { k: 'fiery', label: 'Come out fighting', note: 'The players love it; the board winces; supporters split.' }] };
    },
    def: 'calm',
    apply: {
      calm() { return 'A calm press conference.'; },
      fiery(c) { for (const p of squad(c)) mood(c, p, 3, 'Manager stood up for the team'); adjust(c, 'events', -2); sat(userClub(c), 2); return 'A fiery press conference: the dressing room loved it.'; },
    },
  },
};
const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const promised = (c, pid) => eventState(c).promises.some(x => x.pid === pid && !x.done);

/** Open the choices of the waiting event, with what each does. */
export const pendingEvent = c => eventState(c).pending;

/** Answer the waiting event. `auto`: the assistant answered at the deadline. */
export function chooseEvent(c, k, auto = false) {
  const st = eventState(c), ev = st.pending;
  if (!ev) return { error: 'No event is waiting.' };
  const E = EVENTS[ev.key], opt = ev.options.find(o => o.k === k);
  if (!E || !opt) return { error: 'That choice is not available.' };
  const rng = stream(c.seed, c.season, c.round, `ev:${ev.id}`);
  let text = '';
  try { text = E.apply[k](c, ev, rng) || ''; } catch (e) { text = ''; }
  st.pending = null;
  st.log.unshift({ id: ev.id, key: ev.key, season: c.season, round: c.round, title: ev.title, choice: opt.label, auto, text });
  st.log = st.log.slice(0, 40);
  addNews(c, `${auto ? 'Assistant decided: ' : ''}${text}`, auto ? 'info' : 'good');
  return { ok: true, text };
}

/** Each league round (career.js processRound): promises, the deadline, AI club events and maybe a new event. */
export function eventsRound(c, x = {}) {
  const st = eventState(c), cl = userClub(c), rng = stream(c.seed, c.season, c.round, 'events');
  if (cl.facDip && --cl.facDip.rounds <= 0) cl.facDip = null;
  // Promises: starts in the next league matches.
  for (const pr of st.promises) {
    if (pr.done || !x.played) continue;
    const p = c.world.players[pr.pid];
    if (!p || p.clubId !== c.userClubId) { pr.done = 'void'; continue; }
    if (p.injury || p.suspended) continue; // matches he could not play do not count
    pr.seen++; if (x.mins?.[p.id] && x.started?.has(p.id)) pr.got++;
    if (pr.got >= pr.need) { pr.done = 'kept'; mood(c, p, 6, 'Promise kept'); addNews(c, `Promise kept: ${p.name} has had his starts.`, 'good'); }
    else if (pr.seen >= pr.of || pr.got + (pr.of - pr.seen) < pr.need) { pr.done = 'broken'; mood(c, p, -15, 'Promise broken'); adjust(c, 'events', -2); addNews(c, `Promise broken: ${p.name} did not get his starts. He will not forget it.`, 'bad'); }
  }
  st.promises = st.promises.filter(p => !p.done || p.season >= c.season - 1).slice(-10);
  // The deadline: the assistant takes the cautious choice.
  if (st.pending && abs(c) >= st.pending.due) chooseEvent(c, EVENTS[st.pending.key]?.def || st.pending.options[0].k, true);
  aiClubEvents(c, rng);
  // st.off: no new user events (paired experiments that must not differ by random events).
  if (st.off || st.pending || c.sacked || c.round >= LEAGUE_ROUNDS - 1) return null;
  const lastAny = Math.max(-99, ...Object.values(st.last));
  if (abs(c) - lastAny < MIN_GAP || !rng.chance(CHANCE)) return null;
  const cand = Object.entries(EVENTS).filter(([k, E]) => abs(c) - (st.last[k] ?? -999) >= E.cool).map(([k, E]) => [k, E.when(c, x) || 0]).filter(([, w]) => w > 0);
  if (!cand.length) return null;
  let r = rng.next() * cand.reduce((t, [, w]) => t + w, 0), key = cand[0][0];
  for (const [k, w] of cand) { r -= w; if (r <= 0) { key = k; break; } }
  return raise(c, key, rng);
}

/** Create an event now (also used by tests). */
export function raise(c, key, rng = stream(c.seed, c.season, c.round, `raise:${key}`)) {
  const st = eventState(c), E = EVENTS[key];
  const ev = { id: ++st.seq, key, group: E.group, season: c.season, round: c.round, due: abs(c) + DEADLINE, ...E.make(c, rng) };
  st.last[key] = abs(c);
  if (E.imposed) ev.imposed = E.imposed(c, ev);
  st.pending = ev;
  addNews(c, `${ev.title}. ${ev.imposed || ''} Decide on the home screen.`.replace(/\s+/g, ' '), 'bad');
  return ev;
}

/** Takeovers and owner crises at AI clubs: news for the world, money in or out. */
function aiClubEvents(c, rng) {
  if (!rng.chance(0.04)) return;
  const cl = rng.pick(c.world.clubs.filter(x => x.id !== c.userClubId)), cash = Math.round(REV[cl.division] * 0.4 / 1e5) * 1e5;
  if (rng.chance(0.55)) { post(c.world, cl, 'owner', cash, 'Takeover: new owners invest'); addNews(c, `${cl.name} have been taken over; the new owners are investing ${fmtMoney(cash)}.`); }
  else { const take = Math.round(Math.min(Math.max(0, cl.balance) * 0.5, cash) / 1e5) * 1e5; if (take > 0) post(c.world, cl, 'otherOut', -take, 'Owner withdraws funds'); cl.budget = 0; addNews(c, `${cl.name}'s owners are taking money out of the club; the manager has no transfer budget.`); }
}

/** Events of a season, for the season review. */
export const seasonEvents = (c, season = c.season) => eventState(c).log.filter(e => e.season === season).reverse();
export const EVENT_COUNT = Object.keys(EVENTS).length;
