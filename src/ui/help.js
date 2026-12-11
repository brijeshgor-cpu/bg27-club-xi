// Help text for every screen, plus the "How to play" overview on the main menu.
// Each topic: { title, intro, sections: [[heading, html]] }. Keep numbers in step with src/core.
const T = {
  overview: {
    title: 'How to play',
    intro: 'You are the manager. Pick the team, set the tactics, buy and sell players, and keep the board happy. Every career starts in League Two; win promotion, or earn a job at a bigger club, to climb to the Premier Division.',
    sections: [
      ['The football world', '<p>Four divisions of 20 clubs: Premier Division, Championship, League One and League Two. Club names use real towns with made-up second words. Every player, club and result is generated from your career\'s seed, so no two careers are the same.</p>'],
      ['A season', '<ul><li><b>38 league weeks.</b> Each week you play one match (league or cup), then training, transfers and the board update.</li><li><b>Promotion:</b> the top 2 go up, plus the winner of the play-offs (3rd to 6th). <b>Relegation:</b> the bottom 3 go down.</li><li><b>The cup:</b> all 80 clubs, knockout. Lower clubs start in a qualifying round.</li><li><b>Transfer windows:</b> weeks 1 to 4 and 19 to 22. Deadline day is the last week of each.</li><li><b>Summer:</b> players age and develop, contracts end, academy prospects arrive, and you get a season review.</li></ul>'],
      ['Your week', '<ol><li>Check the next opponent on Home and Tactics.</li><li>Pick your team in Squad; rest tired players.</li><li>Choose a formation and instructions in Tactics.</li><li>Play the match: Interactive (watch and change things live), Quick, or Instant.</li><li>Use the windows to strengthen the squad within your budget and wage limit.</li></ol>'],
      ['Matches', '<p>Each match is simulated event by event from both teams\' players and tactics. Better players, the right tactics for the opponent, fitness, morale and home advantage all raise your chances. Results never depend on the speed you watch at.</p>'],
      ['The board and your reputation', '<p>The board sets a season objective and its confidence in you moves with results, the league position, the objective, cup runs and debt. If it falls too low you get an ultimatum, then the sack. Your reputation (0 to 100) grows with objectives, promotions and trophies, and decides which clubs offer you jobs.</p>'],
      ['Money', '<p>Income comes from tickets, sponsors, prize money, the cup and player sales; wages are the big cost, including 14 summer weeks with no income. You can only spend your transfer budget, and wages must stay under the board\'s weekly limit.</p>'],
      ['Saving', '<p>Three save slots on this device. The game autosaves after every match. Export a career from the ☰ menu to keep a backup or move it to another device.</p>'],
      ['Help on every screen', '<p>Tap the <b>?</b> at the top of any screen for what each part of it means.</p>'],
    ],
  },
  start: { title: 'Main menu', sections: [
    ['Options', '<ul><li><b>Continue career</b> loads your most recently saved career.</li><li><b>New career</b> uses the first empty slot; if all three are full you choose one to replace (the old save is only overwritten once the new career starts).</li><li><b>Saved careers</b> lets you load, delete or import a career.</li><li><b>Settings</b>: theme, default match speed and Smart Pause.</li></ul>'],
  ] },
  newCareer: { title: 'New career', sections: [
    ['Choosing a club', '<p>Every career starts in League Two. Clubs are listed strongest first; the number is the average rating of each club\'s best 14 players. Favourites are expected to go up; underdogs give you more time but a harder job. The budget is what you can spend on transfer fees.</p>'],
    ['World seed', '<p>Under "Advanced", the seed decides the whole football world. The same seed always builds the same world; you never need to change it.</p>'],
  ] },
  home: { title: 'Home', sections: [
    ['Top', '<ul><li><b>Badge, division and position</b>, with the season number.</li><li><b>Form</b>: your last five results (W, D, L).</li><li><b>Next match</b>: opponent, venue and competition, then <b>Play</b>. Tap the opponent (<b>Scout them</b>) for a full report: form and results, how they play, where their chances come from, key players, strengths, weaknesses, how your tactics match up and their expected line-up.</li></ul>'],
    ['League, Objective, Board', '<ul><li><b>League</b>: your current position.</li><li><b>Objective</b>: what the board expects this season.</li><li><b>Board</b>: its confidence in you (0 to 100). Tap it to see what has moved it and to make requests (more budget, higher wage limit, facilities). Below the sacking line you get an ultimatum: a points target over the next few matches.</li></ul>'],
    ['Club cards', '<ul><li><b>Squad fitness</b>: average of available players. Below 80% you play noticeably worse; rest or rotate.</li><li><b>Morale</b>: average squad mood. Worth up to about 3% in matches.</li><li><b>Transfer budget</b> and whether the window is open.</li><li><b>Training</b>: tap to change the weekly focus and intensity.</li></ul>'],
    ['Wallet icon', '<p>Top right: club finances, the season ledger and investment in the stadium, training ground and academy.</p>'],
    ['News', '<p>Recent events: injuries, transfers elsewhere, board messages, job offers and more.</p>'],
  ] },
  squad: { title: 'Squad', sections: [
    ['Squad tab', '<ul><li><b>Starting XI</b>, <b>Substitutes</b> (up to 7) and <b>Reserves</b>. Tap a player for details and to move them.</li><li>The three small bars on each row are <b>fitness</b>, <b>form</b> and <b>morale</b>.</li><li><b>Pick strongest XI</b> (or the wand icon) fills the team with your best available players for the formation. <b>Rotate tired</b> swaps XI players below 80% fitness for fresh ones.</li><li><b>Unavailable</b> (when anyone is out): injured and suspended players, how many matches they miss and the exact match they are available again. A red card bans a player for 1 to 3 matches; 5 yellow cards bring a 2-match ban. League and cup matches both count.</li><li><b>Academy</b>: young prospects. They join the squad when needed or when you promote them.</li></ul>'],
    ['Development tab', '<ul><li><b>Avg OVR change</b>: squad rating change since the season started. <b>Need minutes</b>: players 23 or under, below their potential, who are not playing enough.</li><li>Each row shows the change since the season started and the expected summer change.</li><li>Training gives small gains during the season. The big jump comes in the summer and depends on age (biggest at 22 and under, almost none after 29), appearances (0 apps gives 55% of normal growth, 30+ gives 130%) and training facilities. Players over 30 decline every summer.</li></ul>'],
    ['Morale tab', '<p>Morale moves with results, playing time against what each player expects, transfer listing, contract worries and blocked moves, and drifts back toward normal. Players below 30 refuse new contracts.</p>'],
    ['Ratings', '<p><b>OVR</b> is a player\'s overall ability (out of 99). <b>Potential</b> is the highest they can reach. Players are rated for their natural position; out of position they play worse.</p>'],
  ] },
  tactics: { title: 'Tactics', sections: [
    ['Formation and pitch', '<p>Pick a formation, then tap any position on the pitch to choose who plays there. The numbers in that list are each player\'s rating in that role. A red ring means the player is tired.</p>'],
    ['Custom formation', '<p>Tap <b>+ Custom</b> to start from your current shape, then <b>drag</b> players to new spots. Each player stays inside his area (defence, midfield or attack), so a striker can never be dragged into defence. Where he stands sets his role: in midfield, wide and deep is a wing-back, wide and high a wide midfielder, central and deep a defensive midfielder, then central midfielder, then attacking midfielder; in attack, wide is a winger and central a striker. The shape is named for you (e.g. Custom 4-2-1-3). Roles change how the match plays; moving a player without changing his role is only cosmetic. Start again from the preset any time.</p>'],
    ['Player runs', '<p>Tap a player and choose a <b>Run</b>; a red arrow shows it on the pitch. Runs belong to the position, so a substitute in that spot makes the same run.</p><ul><li><b>Full-backs, wing-backs</b>: Overlap (more width and assists, more chances against, tires him) or Stay back (safer, less going forward).</li><li><b>Central and defensive midfielders</b>: Run beyond (breaks between the defenders: far more shots, less defending) or Hold position (more cover, fewer chances).</li><li><b>Attacking midfielders</b>: Run beyond or Drop deep.</li><li><b>Wingers, wide midfielders</b>: Cut inside (shoots more, less width) or Stay wide (more crosses and assists; helps most with Wide width). Wingers can also Run in behind.</li><li><b>Strikers</b>: Run in behind (his pace counts double against their defenders) or Drop deep (fewer shots, more assists and midfield control).</li></ul><p>Effects are modest and have a cost: in testing, overlapping full-backs raised team xG by about 6% but xG against by about 5%.</p>'],
    ['Instructions', '<ul><li><b>Mentality</b>: Attacking creates more chances but leaves space behind; Defensive concedes fewer but creates fewer.</li><li><b>Style</b>: Possession suits good passers; Direct bypasses a high press; Counter needs quick forwards and works best against attacking teams.</li><li><b>Press</b>: High wins the ball back higher up but tires players faster.</li><li><b>Width</b>: Wide uses the flanks; Narrow crowds the middle.</li></ul>'],
    ['Assessment', '<p>Ticks and crosses explain how your choices suit your players and the next opponent.</p>'],
    ['Matchup', '<p>Expected goals (xG) for both sides with these tactics, the win, draw and loss chances, and possession. Change a setting and watch the numbers move.</p>'],
    ['Scouting report', '<p>The next opponent: position, form, formation, likely tactics and key players.</p>'],
    ['Season shot book', '<p>Every shot your team has taken and conceded this season: a map (dots or heat), where chances come from, and which partnerships create them. xG is the chance a shot becomes a goal (0.10 = 10%).</p>'],
  ] },
  transfers: { title: 'Transfers', sections: [
    ['Top numbers', '<ul><li><b>Budget</b>: the most you can spend on fees. It is reset to 35% of the club balance each summer, and grows with sales.</li><li><b>Wages</b>: your weekly wage bill against the board\'s limit. A signing or renewal that goes over the limit is blocked. The limit is reset each summer to suit your division and income; raises the board grants carry over.</li><li><b>Window</b>: open in weeks 1 to 4 and 19 to 22.</li></ul>'],
    ['Tabs', '<ul><li><b>Market</b>: players at other clubs and free agents. Filter by position, age and price; the red figure is the asking price.</li><li><b>Shortlist</b>: players you have starred.</li><li><b>Talks</b>: negotiations in progress. Bid on a fee, then agree wages and contract length with the player. Push too hard and talks can collapse.</li><li><b>Squad</b>: your players. Renew contracts, list players for sale, invite bids or loan them out.</li></ul>'],
    ['Scouting', '<p>Unscouted players show a potential range (e.g. 64 to 76). A scouting report reveals the exact figure. You earn one report a week during windows and about one every three weeks otherwise (up to 6). Use them on players 23 or under, where potential matters most.</p>'],
    ['Who will join', '<p>Players will not move to a club far below their level. A better manager reputation widens who will talk to you.</p>'],
    ['Loans', '<p>Loan players in for half a season or the whole season, paying an agreed share of the wage. Loaning young players out gets them appearances, which help their summer growth.</p>'],
  ] },
  league: { title: 'League', sections: [
    ['Tabs', '<ul><li><b>Table</b>: pick a division at the top. Top 2 go up automatically, 3rd to 6th play the play-offs (except in the Premier Division), bottom 3 go down.</li><li><b>Fixtures</b>: results and upcoming matches by week.</li><li><b>Cup</b>: the knockout draw and results.</li><li><b>Scorers</b>: top scorers and assists.</li><li><b>History</b>: past seasons and your season reviews.</li></ul>'],
  ] },
  match: { title: 'Match', sections: [
    ['Live', '<ul><li><b>Momentum</b>: who is on top, minute by minute; markers show goals and cards.</li><li><b>Pitch</b>: an illustration of where play is, based on the match events (not real player tracking).</li><li><b>Assistant</b>: suggestions for substitutions and tactics. Advice only; you decide.</li></ul>'],
    ['Stats, Players, Events', '<ul><li><b>Stats</b>: expected goals over time, shot map, match statistics, your changes and where chances came from.</li><li><b>Players</b>: each player\'s overall rating (OVR), live match rating, fitness and contributions; tap a player for more.</li><li><b>Events</b>: the commentary, with filters.</li></ul>'],
    ['Controls', '<ul><li><b>Pause</b> and <b>speed</b>. The result does not depend on speed.</li><li><b>Subs</b>: your team on a pitch. Each player shows their overall rating (in the circle), their match rating so far (the tag) and fitness (the ring; red below 70). Tap a player, then pick a substitute: the bench is sorted by how well each one plays that position, with the big number their rating in that role. Up to 5 substitutions; tap Done when finished.</li><li><b>Tactics</b>: change instructions; the projection shows the expected effect.</li><li><b>Smart Pause</b> stops at goals, red cards, injuries and half-time (set it in Settings).</li></ul>'],
    ['xG', '<p>Expected goals: the chance each shot becomes a goal, added up. It shows who created the better chances, whatever the score.</p>'],
  ] },
  post: { title: 'Full time', sections: [
    ['Tabs', '<ul><li><b>Summary</b>: score, scorers, momentum and what happened elsewhere.</li><li><b>Ratings</b>: each player\'s rating out of 10.</li><li><b>Stats</b>: xG timeline, shot map, statistics and chance types.</li><li><b>Analysis</b>: how your changes went, the opponent\'s changes, chance creation, key moments, best spells and each half.</li></ul>'],
  ] },
  finance: { title: 'Finances', sections: [
    ['Balance, budget and wages', '<ul><li><b>Balance</b>: all the club\'s cash. Below zero the board loses confidence and your reputation drops each week.</li><li><b>Budget</b>: what you can spend on transfer fees, reset to 35% of the balance each summer. Sales add their full fee; cup prizes add half.</li><li><b>Wages/wk</b>: your bill against the board\'s limit. The limit is reset each summer from your division, income and wage bill, plus any raises the board has granted.</li></ul>'],
    ['Income and costs', '<ul><li><b>Gate</b>: home league games. Tickets cost £19 in League Two, £23 in League One, £29 in the Championship and £38 in the Premier Division; crowds grow when you are higher in the table.</li><li><b>Sponsor</b>: every week, from £39k in League Two to £110k in the Premier Division.</li><li><b>Prize money</b> at season end (top prize £300k in League Two, £15m in the Premier Division), and cup prizes for each round won.</li><li><b>Summer</b>: 14 weeks of wages with no income. Check the weekly running figure in the ledger so the summer does not put you in debt.</li></ul>'],
    ['Invest', '<ul><li><b>Stadium</b>: +15% capacity per level; worth it when crowds are near capacity.</li><li><b>Training</b>: faster development in training and over the summer.</li><li><b>Academy</b>: better prospects each summer.</li><li>Costs come out of both the balance and the transfer budget. Maximum level 5.</li></ul>'],
  ] },
  training: { title: 'Training', sections: [
    ['Focus', '<ul><li><b>Attack, Defence, Passing, Fitness</b>: each week players can gain +1 in that area. Young players, players who played that week and better facilities improve fastest. Players at their potential do not improve.</li><li><b>Recovery</b>: restores extra fitness, no development.</li><li><b>Bonding</b>: lifts morale, no development.</li></ul>'],
    ['Intensity', '<p>Low halves development and costs no fitness. High gives 1.6 times the development but costs more fitness and nearly doubles the injury risk.</p>'],
  ] },
  board: { title: 'The board', sections: [
    ['Confidence', '<p>The board\'s confidence in you, from 0 to 100. Results against expectations, league position, the season objective, cup runs and debt move it. The list shows what has moved it this season.</p>'],
    ['Ultimatum and the sack', '<p>If confidence drops near the sacking line you get an ultimatum: a points target over the next few matches. Meet it and confidence recovers; miss it and you are sacked. The line is lower when your reputation is higher.</p>'],
    ['Requests', '<p>Ask for a bigger transfer budget, a higher wage limit (+10%, which carries into later seasons) or a paid facility upgrade, each once a season. The board agrees more often when confidence, reputation and recent form are good. A yes costs a little confidence; a no costs a little and stops requests for 4 weeks. When confidence is below 40% you can ask for patience: it buys time but costs reputation.</p>'],
    ['Reputation and jobs', '<p>Your reputation (0 to 100) rises with objectives, promotions and trophies and falls with failures and sackings. Clubs that suit your reputation offer you jobs at the end of a season or after a sacking.</p>'],
  ] },
  review: { title: 'Season review', sections: [
    ['What it shows', '<p>Your finish and the board\'s verdict, reputation change, finances, player development over the summer, departures and contracts, other divisions, and the season ahead: objective, transfer budget and wage limit.</p>'],
  ] },
};

export const helpTopic = k => T[k] || T.overview;

export function helpSheet(k, back = false) {
  const t = helpTopic(k);
  return `<h3>${t.title}</h3>${t.intro ? `<p class="note" style="margin-top:0">${t.intro}</p>` : ''}
  <div class="help">${t.sections.map(([h, b], i) => `<details${i === 0 || t.sections.length <= 2 ? ' open' : ''}><summary>${h}</summary><div>${b}</div></details>`).join('')}</div>
  <div class="row" style="gap:16px;margin-top:6px">${back ? '<button class="linkbtn sm" data-act="helpBack">‹ Back</button>' : ''}${k !== 'overview' ? '<button class="linkbtn sm" data-act="help" data-t="overview">How the game works</button>' : ''}</div>`;
}
