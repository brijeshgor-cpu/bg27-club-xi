import { previewWorld, newCareer, quickRound, endSeason, divTable, userClub, SEASON_END, squad } from '../src/core/career.js';
const w = previewWorld('career-test');
const club = w.clubs.find(c => c.division === 1);
const c = newCareer(w, club.id, 'Tester');
const t0 = Date.now();
for (let s = 0; s < +(process.argv[2] || 3); s++) {
  while (c.round < SEASON_END && !c.sacked) quickRound(c);
  const sum = endSeason(c);
  if (!sum) break;
  const all = Object.values(c.world.players).filter(p => p.clubId);
  const avg = d => { const ps = c.world.clubs.filter(x => x.division === d).flatMap(x => x.squad.map(id => c.world.players[id])); return (ps.reduce((t, p) => t + p.ovr, 0) / ps.length).toFixed(1); };
  console.log(`S${sum.season} ${club.name} div${sum.division} pos ${sum.pos} pts ${sum.pts} met=${sum.met} conf=${c.board.confidence.toFixed(0)} bal=${(userClub(c).balance/1e6).toFixed(1)}m players=${all.length} avgOvr d0-3 ${[0,1,2,3].map(avg).join('/')} bal d0-3 ${[0,1,2,3].map(d=>(c.world.clubs.filter(x=>x.division===d).reduce((t,x)=>t+x.balance,0)/20e6).toFixed(1)).join('/')}m sacked=${c.sacked}`);
}
console.log('ms', Date.now() - t0, 'json KB', (JSON.stringify(c).length / 1024).toFixed(0));
