// Manager Review: feedback grounded in match-engine data, independent of the final result.
import { projectXg } from './tactics.js';

const f2 = v => v.toFixed(2);
export function managerReview(res, u) {
  const o = 1 - u, me = res.stats[u], opp = res.stats[o], out = [];
  const tU = res.startTactics[u], tO = res.startTactics[o];
  const [RU, RO] = [res.pre[u], res.pre[o]];
  // 1. Tactical setup vs a neutral baseline (projection, not outcome).
  const neutral = { ...tU, mentality: 'Balanced', style: 'Possession', press: 'Medium', width: 'Balanced' };
  const mine = projectXg(RU, tU, RO, tO), base = projectXg(RU, neutral, RO, tO);
  const theirsMine = projectXg(RO, tO, RU, tU), theirsBase = projectXg(RO, tO, RU, neutral);
  const dFor = mine.xg - base.xg, dAg = theirsMine.xg - theirsBase.xg, net = dFor - dAg;
  if (JSON.stringify(neutral) !== JSON.stringify(tU)) {
    const parts = [];
    if (tU.mentality !== 'Balanced') parts.push(`${tU.mentality.toLowerCase()} mentality`);
    if (tU.style !== 'Possession') parts.push(tU.style === 'Counter' ? 'counter-attacking style' : 'direct style');
    if (tU.press !== 'Medium') parts.push(`${tU.press.toLowerCase()} press`);
    if (tU.width !== 'Balanced') parts.push(`${tU.width.toLowerCase()} shape`);
    const label = parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0];
    out.push({ tone: net > 0.08 ? 'good' : net < -0.08 ? 'bad' : 'neutral', title: 'Tactical setup',
      text: `Before kick-off, your ${label || 'setup'} was projected to ${dFor >= 0 ? 'add' : 'cost'} ${f2(Math.abs(dFor))} xG in attack and ${dAg <= 0 ? 'save' : 'concede'} ${f2(Math.abs(dAg))} xG at the back, compared with a balanced possession approach. ${net > 0.08 ? 'A sound plan for this opponent.' : net < -0.08 ? 'This opponent was a poor match for it.' : 'Roughly neutral overall.'}` });
  }
  // 2. Signature attacking route.
  const bt = me.byType, tot = Math.max(0.01, me.xg);
  if (bt.counter.xg / tot > 0.32 && bt.counter.shots >= 3) out.push({ tone: 'good', title: 'Counter-attacks', text: `Counters produced ${bt.counter.shots} shots worth ${f2(bt.counter.xg)} xG (${Math.round(bt.counter.xg / tot * 100)}% of your total)${tO.mentality === 'Attacking' || tO.press === 'High' ? ', exploiting the space the opponent left behind' : ''}.` });
  else if (bt.press.shots >= 3) out.push({ tone: 'good', title: 'Pressing', text: `Winning the ball high led to ${bt.press.shots} shots (${f2(bt.press.xg)} xG).` });
  else if (tU.style === 'Counter' && bt.counter.shots <= 1) out.push({ tone: 'bad', title: 'Counter-attacks', text: `Your counter-attacking plan produced only ${bt.counter.shots} shot${bt.counter.shots === 1 ? '' : 's'} on the break${tO.mentality === 'Defensive' ? ': the opponent sat deep and gave you no space' : ''}.` });
  // 3. Fatigue.
  const last = res.log[res.log.length - 1];
  const pressCost = me.pressFatigue / 11;
  if (pressCost > 1.5) out.push({ tone: last.fit[u] < 62 ? 'bad' : 'neutral', title: 'Fatigue', text: `High pressing cost about ${pressCost.toFixed(1)} extra fitness points per player. Average on-pitch fitness at full time: ${last.fit[u].toFixed(0)} (opponent ${last.fit[o].toFixed(0)}).` });
  else if (last.fit[u] < 60) out.push({ tone: 'bad', title: 'Fatigue', text: `Your players finished at ${last.fit[u].toFixed(0)} average fitness, which weakened late performance. Consider rotation.` });
  // 4. Substitutions and in-match changes: compare segments before and after.
  for (const a of res.userActions.slice(0, 2)) {
    const before = res.log.slice(Math.max(0, a.seg - 4), a.seg), after = res.log.slice(a.seg, a.seg + 4);
    if (!before.length || !after.length) continue;
    const avg = (arr, fn) => arr.reduce((t, s) => t + fn(s), 0) / arr.length;
    const xb = avg(before, s => s.xg[u]), xa = avg(after, s => s.xg[u]);
    const ob = avg(before, s => s.xg[o]), oa = avg(after, s => s.xg[o]);
    if (a.type === 'sub') {
      const rb = before[before.length - 1].r[u], ra = after[0].r[u];
      const line = ['att', 'mid', 'def'].sort((x, y) => Math.abs(ra[y] - rb[y]) - Math.abs(ra[x] - rb[x]))[0];
      const ln = { att: 'attack', mid: 'midfield', def: 'defence' }[line];
      const moved = Math.abs(ra[line] - rb[line]) >= 1.5;
      out.push({ tone: !moved ? 'neutral' : ra[line] > rb[line] ? 'good' : 'bad', title: `Substitution ${a.min}'`, text: moved
        ? `${a.name} for ${a.name2} moved your ${ln} rating from ${rb[line].toFixed(0)} to ${ra[line].toFixed(0)}. Your xG per 5 minutes went from ${f2(xb)} to ${f2(xa)}${after.length < 3 ? ' (small sample)' : ''}.`
        : `${a.name} for ${a.name2} barely changed your team ratings, so the shift in xG per 5 minutes (${f2(xb)} to ${f2(xa)}) was mostly chance.` });
    } else {
      out.push({ tone: xa - oa > xb - ob ? 'good' : 'bad', title: `Tactical change ${a.min}'`, text: `After switching, the xG balance per 5 minutes went from ${f2(xb)} vs ${f2(ob)} to ${f2(xa)} vs ${f2(oa)}.` });
    }
  }
  // 5. Finishing vs chance quality.
  const gd = me.goals - me.xg;
  if (gd <= -0.9) out.push({ tone: 'neutral', title: 'Finishing', text: `You created good chances (${f2(me.xg)} xG) but scored ${me.goals}. The process was better than the scoreline.` });
  else if (gd >= 1) out.push({ tone: 'neutral', title: 'Finishing', text: `Clinical: ${me.goals} goals from ${f2(me.xg)} xG. Expect this to even out.` });
  // 6. Defence.
  if (opp.xg < 0.8) out.push({ tone: 'good', title: 'Defence', text: `You held the opponent to ${f2(opp.xg)} xG from ${opp.shots} shots${tU.mentality === 'Defensive' ? '; the defensive approach did its job' : ''}.` });
  else if (opp.xg > 2) out.push({ tone: 'bad', title: 'Defence', text: `The opponent created ${f2(opp.xg)} xG. ${tU.mentality === 'Attacking' ? 'Your attacking mentality left gaps.' : 'Your back line was overrun.'}` });
  return out.slice(0, 5);
}

/** Win/draw/loss probabilities from projected xG (Poisson). */
export function outcomeProbs(xa, xb) {
  const pmf = (l, k) => Math.exp(-l) * l ** k / [1, 1, 2, 6, 24, 120, 720, 5040, 40320][k];
  let w = 0, d = 0, l = 0;
  for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) { const p = pmf(xa, i) * pmf(xb, j); if (i > j) w += p; else if (i === j) d += p; else l += p; }
  return { w, d, l };
}
