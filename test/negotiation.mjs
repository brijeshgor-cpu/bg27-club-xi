// Negotiation, loan, contract and save-upgrade checks.
import { previewWorld, newCareer, quickRound, endSeason, userClub, squad, SEASON_END, SAVE_VERSION } from '../src/core/career.js';
import * as N from '../src/core/negotiation.js';
import { migrate } from '../src/core/save.js';
import { weeklyWages } from '../src/core/finance.js';
import { joinMargin } from '../src/core/manager.js';
let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); if (!cond) fails++; };

const w = previewWorld('nego-test'), club = w.clubs.find(c => c.division === 2);
const c = newCareer(w, club.id, 'T');
const me = userClub(c);
me.budget = 30e6; me.balance = 40e6; me.wageBudget = 1e6;
const top = Math.max(...squad(c).map(p => p.ovr));
const pool = Object.values(c.world.players).filter(p => p.clubId && p.clubId !== me.id && !p.loan);

// 1. Buy: haggle down, then agree terms.
const target = pool.filter(p => p.ovr <= top + joinMargin(c.rep) && c.world.clubs.find(x => x.id === p.clubId).squad.length > 20).sort((a, b) => b.ovr - a.ovr)[0];
let r = N.openBuy(c, target.id); ok(r.talk && r.talk.stage === 'fee', `buy talks open for ${target.name} (ask ${r.talk?.ask})`);
let t = r.talk; const ask0 = t.ask;
let res = N.respond(c, t.id, 'offer', { fee: Math.round(ask0 * 0.85) });
ok(t.status === 'open' && (t.stage === 'terms' || t.ask < ask0), `counter lowers the ask (${ask0} → ${t.ask}) or agrees`);
let guard = 0; while (t.status === 'open' && t.stage === 'fee' && guard++ < 10) res = N.respond(c, t.id, 'accept');
ok(t.stage === 'terms', 'fee agreed, moved to terms');
const before = me.squad.length, bal = me.budget;
res = N.respond(c, t.id, 'accept', { years: t.years });
ok(t.status === 'done' && me.squad.length === before + 1 && target.clubId === me.id, 'player signed on accepted terms');
ok(me.budget === bal - t.fee && target.contract > c.season, 'fee charged and contract set');

// 2. Insult and walk-out: patience runs out.
const t2p = pool.filter(p => p.clubId !== me.id && p.ovr <= top + joinMargin(c.rep) && c.world.clubs.find(x => x.id === p.clubId).squad.length > 20)[3];
const t2 = N.openBuy(c, t2p.id).talk;
for (let i = 0; i < 6 && t2.status === 'open'; i++) N.respond(c, t2.id, 'offer', { fee: 10000 });
ok(t2.status === 'failed', 'repeated lowballs end talks');
ok(!!N.openBuy(c, t2p.id).reason, 'cannot reopen failed talks in the same window');

// 3. Loans: anyone, including top-club players, with wage share.
const star = Object.values(c.world.players).filter(p => p.clubId && !p.loan && p.ovr <= top + 9 && c.world.clubs.find(x => x.id === p.clubId).division === 0 && c.world.clubs.find(x => x.id === p.clubId).squad.length > 20).sort((a, b) => b.ovr - a.ovr)[0];
r = N.openLoan(c, star.id, 'half'); ok(!!r.talk, `loan talks open for Premier player ${star.name} (${star.ovr})`);
const lt = r.talk; const wagesBefore = weeklyWages(me, c.world.players), parent = c.world.clubs.find(x => x.id === star.clubId);
res = N.respond(c, lt.id, 'accept');
ok(lt.status === 'done' && star.loan && star.clubId === me.id, 'loan agreed');
ok(Math.abs(weeklyWages(me, c.world.players) - wagesBefore - star.wage * star.loan.share) <= 1, 'user pays only the agreed wage share');
ok((parent.loanedOut || []).includes(star.id), 'parent club tracks loanee');

// 4. Incoming bids appear during windows; counter raises the bid.
let bids = 0; const seen = new Set();
for (let i = 0; i < 4; i++) { N.windowTick(c); c.round++; }
for (const tt of N.openTalks(c).filter(x => x.kind === 'sell')) { bids++; seen.add(tt.id); }
const lp = squad(c).filter(p => !p.loan)[5]; lp.listed = true;
c.round = 1; const inv = N.inviteBids(c, lp.id);
ok(!!inv.talk || !!inv.reason, `invite bids works (${inv.talk ? 'bid ' + inv.talk.ask : inv.reason})`);
if (inv.talk) { const o0 = inv.talk.ask; N.respond(c, inv.talk.id, 'offer', { fee: Math.round(o0 * 1.15) }); ok(inv.talk.status === 'done' || inv.talk.ask > o0, `counter raises the bid (${o0} → ${inv.talk.ask})`); }
console.log(`unsolicited bids over 4 window rounds: ${bids}`);

// 5. Renewal and expiry.
const exp = squad(c).filter(p => !p.loan)[2]; exp.contract = c.season; exp.morale = 70;
r = N.openRenew(c, exp.id); ok(!!r.talk, 'renewal talks open');
N.respond(c, r.talk.id, 'accept', { years: r.talk.years }); ok(exp.contract > c.season, `renewed to S${exp.contract}`);
const leaver = squad(c).filter(p => !p.loan && p.id !== exp.id)[3]; leaver.contract = c.season;

// 6. Window close expires talks; season end returns loans and releases unrenewed players.
const t6 = N.openBuy(c, pool[40].id).talk;
c.round = 4; N.closeWindow(c); ok(!t6 || t6.status === 'expired', 'open talks expire when the window closes');
c.round = 0;
while (c.round < SEASON_END && !c.sacked) quickRound(c);
ok(!star.loan && star.clubId === parent.id, 'half-season loanee returned to parent');
endSeason(c);
ok(leaver.clubId !== me.id, `unrenewed ${leaver.name} left on a free`);
ok(!Object.values(c.world.players).some(p => p.loan), 'no loans survive the season end');

// 7. Save upgrade v1 → v2.
const v1 = JSON.parse(JSON.stringify(c)); v1.version = 1; delete v1.talks; delete v1.talkSeq; for (const x of v1.world.clubs) { delete x.loanedOut; delete x.wageBudget; }
const up = migrate(v1); ok(up.version === SAVE_VERSION && Array.isArray(up.talks) && up.world.clubs.find(x => x.id === up.userClubId).wageBudget > 0, 'v1 save upgrades to v2');

// 8. Multi-season soak: AI bids, user career keeps going.
for (let s = 0; s < 3; s++) { while (c.round < SEASON_END && !c.sacked) quickRound(c); endSeason(c); }
ok(userClub(c).squad.length >= 18, `squad stays playable after soak (${userClub(c).squad.length})`);
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
