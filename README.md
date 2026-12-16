# BG27 Club XI

Pick your team. Set your tactics. Build your legacy.

This is a mobile-first football management game in plain HTML, CSS and JavaScript (ES modules, no build step and no backend).

## Run it

```bash
python3 -m http.server 8765   # any static server works; ES modules need http://, not file://
open http://localhost:8765
tools/suite.sh                     # full suite in parallel (about 1 hour on 4 cores), logs in suite-out/
node test/calibrate.mjs 20000 1-6   # match checks (calibration, tactics, fatigue, subs, attributes, determinism)
node test/calibrate.mjs 0 7        # ten-season world run on its own (about 8 min)
node test/calibrate.mjs 100000     # everything; only a full run writes test/results.txt
```

## What is in the game

| Area | Status |
|---|---|
| Mobile-first UI (Home, Squad, Tactics, Transfers, League, Finances), dark mode, iPad/desktop two-column, help on every screen | Done |
| Seeded world: 4 divisions × 20 clubs, fictional clubs in real towns; every career starts in League Two | Done |
| Squad: selection, subs, captain, auto-pick, rotation, availability with return dates, academy | Done |
| Tactics: six formations plus custom, mentality, eight playing styles with match-ups, pressing, width, player runs, inverted full-backs, scouting report | Done |
| Match engine: ball-by-ball, calibrated against 12,240 real matches (engine 6.4; `docs/ENGINE.md`) | Done |
| Live match centre: commentary, animated highlights, momentum, assistant and Smart Pause, in-match subs, roles and tactics | Done |
| Post-match: ratings, Manager Review, what-if replays of your decisions, shot book and analysis | Done |
| League, play-offs, promotion and relegation; National Cup | Done |
| Transfers, loans, contracts and wage negotiation; recruitment by fit | Done |
| Training, development, ageing, retirement | Done |
| Finances: ledger, matchday and ticketing, commercial and TV, stadium and facilities, budgets, forecasts and borrowing (`docs/FINANCE.md`) | Done |
| Manager reputation, board (confidence, reviews, ultimatums, requests), sacking and job offers | Done |
| Version and update date on the main menu and in Settings, with a live up-to-date check (`tools/stamp.mjs`) | Done |
| IndexedDB saves (3 slots, versioned with upgrades, autosave, export/import) | Done |
| Club events: transfer requests, pay demands, discipline, dressing-room splits, takeovers, owner offers and demands, protests, sponsors, staff poaching, press conferences (`docs/EVENTS.md`) | Done |
| Open balance items (style edge cases, League Two debt late in long careers) | See `docs/ENGINE.md` section 31 and `docs/FINANCE.md` section 10 |

## Architecture

```
src/core/            pure game logic, runs in Node and the browser
  rng.js             seeded RNG (mulberry32) and named streams
  player.js          positions, weighted overall, familiarity, formations
  tactics.js         tactical engine: line ratings, matchup model, xG projection, assessment
  engine.js          match engine (createMatch / step / finish), commentary text
  ai.js              AI managers: line-ups, tactics, in-match subs and changes
  gen.js, names.js   procedural world generation
  league.js          fixtures (double round robin), tables, zones
  development.js     training, ageing, retirement, academy intake
  finance.js         income and expenditure, investments
  transfers.js       asking prices, potential ranges, AI transfers
  negotiation.js     fee haggling, personal terms, loans, incoming bids, renewals, expiries
  cup.js             National Cup: entry rules, random draws, prize money, results
  reports.js         finance ledger, morale drivers, training report, development review
  season.js          season review: awards, cup and play-off runs, board verdict, next season
  shotbook.js        season shot book: every shot of your matches and who set up whom (about 20 KB a season)
  analysis.js        heat grid, chance-creation network, tactical phases, change impact, attacking zones, key moments, halves
  assistant.js       live player stats, rule-based assistant advice, Smart Pause triggers
  momentum.js        live momentum (weighted xG, territory, shots, possession, corners), markers, summary
  manager.js         manager reputation, board patience, job offers
  board.js           confidence drivers, mid-season reviews, ultimatums, requests to the board
  review.js          Manager Review and outcome probabilities
  career.js          orchestration: rounds, play-offs, season rollover, board, news
  calendar.js        season calendar: dates for league, cup and summer
  ledger.js          the finance ledger, the single source of truth for every club's cash
  matchday.js        supporters, rivals, ticket prices and the attendance demand model
  commercial.js      broadcasting money and commercial deals
  infra.js           the stadium and six club facilities
  strategy.js        budget moves, three-scenario forecasts, borrowing
  events.js          club events: triggers, choices with costs, promises, takeovers, AI club owners
  fininfo.js         Finance screen read-outs: forecast, health, insights, history
  highlights.js      which moments get an animated highlight, and the story each tells
  scouting.js        recruitment by suitability: where a player fits and whether he suits your style
  whatif.js          the rest of a match replayed with and without each of your decisions
  save.js            IndexedDB, then localStorage, then memory; versioned migrate()
src/ui/              rendering only (app.js, match.js, post.js, analysis.js, finance.js, help.js, icons.js, badge.js, logo.js, util.js)
test/calibrate.mjs   automated engine and world tests
test/negotiation.mjs transfer, loan, contract and save-upgrade tests
test/cup.mjs         cup entry, bracket, determinism and save-upgrade tests
test/reports.mjs     ledger reconciliation, morale drivers, development projection
test/season.mjs      season review agrees with table, ledger, cup bracket and board
test/manager.mjs     long auto-managed careers: sacking rate, ultimatums, job moves, requests
test/events.mjs      club events: 8–10 a season, every choice has a cost, deadlines, promises, saves
test/ui.mjs          the app in a browser: modules load, a career starts, an event is answered
test/live.mjs        live match: events agree with results, momentum built from events, changes only affect the future
test/highlights.mjs  highlights: every goal gets one, counts per mode, well-formed scenes, results unchanged
test/injury.mjs      injuries: open spot until you choose, assistant fills it at the next phase
test/shape.mjs       in-match swaps, moved positions and runs: only the future changes, keeper stays, roles matter
test/fairness.mjs    identical sides treated identically, no hidden user path, no conceding-after-scoring effect
test/invert.mjs      inverted full-backs: inside with the ball, more possession and passes, more space conceded out wide
test/shotbook.mjs    season shot book, heatmap mass and chance network agree with the engine
test/analysis.mjs    phases and zones add up to the match; the model's expectation predicts what a change does
test/assistant.mjs   live player stats match the engine, advice never changes the match and helps when followed
test/engine-equiv.mjs results identical to an older engine copy (node test/engine-equiv.mjs <old src/core> [N])
test/save.mjs        real v1–v4 saves (test/fixtures) upgrade, play on, round-trip, stay deterministic
test/availability.mjs return dates for injured and suspended players are right
test/tactics-custom.mjs custom formations and player runs (no run = no change; runs move play the right way)
test/finance.mjs     the ledger: every club's books balance, nothing posted twice, saves keep the books
test/matchday.mjs    rivals, the demand model, ticket prices, gate money, supporter mood
test/commercial.mjs  season tickets, broadcasting, sponsorship deals
test/infra.mjs       facility costs and benefits, building projects, the stadium
test/strategy.mjs    budget moves never create money, forecasts, borrowing and repayment
test/exploits.mjs    finance exploits stay closed
test/career.mjs, test/quick.mjs, test/fixed.mjs, test/breakdown.mjs  print season and match statistics (no pass/fail)
tools/diag.mjs       engine diagnostics: baseline, seasons, fairness, experiments, trace, stylegrid
tools/econ.mjs       long multi-career economy runs
```

### How the engine works
Matches are simulated ball by ball (`src/core/sim.js`); `engine.js` runs it in 5-minute phases and keeps the API, statistics, fatigue, AI managers, substitutions and ratings.

1. **Positions.** Every player has a pitch position. Each side moves into a shape set by its formation, mentality (line height), width, pressing and the player's run, shifting with the ball. Out of possession the nearest players press the ball (one or two depending on pressing and where the ball is) and defenders mark the dangerous attackers goal-side (a No.10 is only picked up about 25 m out, so he can find pockets between the lines). Both sides decide where to go from the same picture, then move at a speed from pace, condition and the situation (sides that have just lost the ball recover at different rates by mentality).
2. **Decisions.** The player on the ball weighs every option: a pass to each team-mate (to feet or into space for a runner), a carry or dribble, a cross, a clearance or a shot. Each has a success chance (passing range and quality, opponents in the lane, the receiver's marker, pressure on the passer, offside) and a value (how dangerous the ball will be, minus what a loss would cost there). He picks with a soft-max that is sharper for better and calmer players; style shifts the values (Possession avoids loose balls, Direct and Counter go forward early).
3. **Outcomes.** Tackles, interceptions, fouls, cards, penalties, headers, saves, blocks, corners, throw-ins and goal kicks follow from attributes and positions. Shot xG comes from distance and angle, defenders in the way and how close the nearest one is; finishing against the keeper turns it into goals.
4. **Level.** Each match is played at the level of its competition: every attribute is scaled by a fixed factor for the division (`levelOf` in `sim.js`), never by the players on the pitch, so nothing one side has changes how the other side plays. On the day, 40% of an attribute gap shows. Fitness acts per attribute (legs and pressing first, technique last) and accelerates below about 65; morale and form scale the whole player. Seven internal attributes (finishing, dribbling, heading, strength, composure, anticipation, work rate) come from the visible five plus a fixed per-player offset, and drive finishing, 1-v-1 duels, aerial contests, pressing and decisions under pressure. They are not shown in the game.
5. **Ratings** come only from each player's actions (no random term). Measured over 400 matches: mean 6.6, standard deviation 0.8, range about 4 to 10.
6. **Projections** (`tactics.projectXg`, used by previews, the assistant, AI managers and Manager Review) are a model fitted to 12,000 simulated matches with random tactics (`node tools/fit-projection.mjs`): Poisson regression per attack type on rating ratios, pace, passing, both sides' tactics and their main interactions. It must be refitted whenever the engine changes.

Calibration (5,000 matches, engine 2.0): 2.7 goals a match (0–0 9%), 12 shots a team with 35% on target, 1.7 yellow cards; home win/draw/away about 44/27/29. Real English league football: 2.67 goals, 12.4 shots, 4.3 on target, 3.6 yellows (`data/benchmarks.json`). No tactical setting is better than about +0.2 points a game against a balanced side.

The live match centre runs a match clock (1 second per match minute at 1×, about 1½ minutes plus highlights) over the engine's event log. The engine records every touch; for significant attacking moments the centre swaps the commentary for a short animated highlight (build-up, chance, shot, outcome; about 5 seconds) drawn from the recorded positions of the 3–6 players involved. The match clock stops during a highlight, the score changes only after the shot, and highlight settings never affect the result. Changes take effect from the next phase, which the engine simulates only when it starts.

## Conflicts and risks found in the brief

1. **Season length vs. interactive matches.** 38 interactive matches at 30–60 s each take 19–38 minutes before any menus. The 15–20 minute target holds with Quick mode (about 15 s a match), and Interactive is better kept for key games.
2. **Determinism vs. replaying.** Each match is seeded from (world seed, season, round, fixture), so the same decisions give the same match. A player can reload and replay a match with different tactics. This is a side effect of the reproducibility requirement. If that is unwanted, add a per-attempt salt.
3. **Mobile Safari storage.** Safari can evict IndexedDB for sites not visited for 7 days unless the site is added to the Home Screen. Export is provided for this reason. Inside a sandboxed preview frame, storage may be unavailable; the game then falls back to localStorage or memory and says so on the start screen.
4. **Reference screenshot uses a real club (Bristol City).** All clubs here are procedurally named and fictional.
5. **Phase order.** The five-tab navigation needs Transfers and League in Phase 1, so basic versions of some Phase 2 systems are included.
6. **"No dominant tactic" vs. "tactics matter".** These requirements pull against each other. The suite checks that the best combination wins at most about 0.3 points per game more than the average, and that it still has at least one unfavourable matchup.

## Test results (ball-by-ball engine)

See `test/results.txt` for the full output of `node test/calibrate.mjs 5000` (5,000 calibration matches plus about 60,000 tactical, formation and fatigue matches and 10 simulated seasons). `node test/formations.mjs` runs a quicker formation-only check. Summary:

| Metric | Target | Result |
|---|---|---|
| Goals per match | 2.5–3.0 | 2.83 |
| Home / draw / away | 42–48 / 22–28 / 26–34% | 44.7 / 26.4 / 28.9% |
| 0–0 draws | 5–9% | 7.6% |
| Shots per team | 10–15 | 14.4 (36.9% on target) |
| Red cards per match | about 0.1 | 0.071 |
| Event log consistency | 0 errors | 0 |
| Best tactic over the average | under 0.3 ppg | +0.28 (and it has unfavourable matchups) |
| Formation spread | small | 1.29–1.45 ppg |
| Fresh XI vs XI at 74 fitness | fresh clearly better | 1.49 vs 0.81 ppg |

Every check in the suite passes. Known weaknesses:

- **Attacking, high-pressing sides lead the tactical table.** The best combinations average about +0.2–0.28 points per game over the mean, and each loses that edge against some opposition set-ups (Direct and Defensive ones). A high press now tires players markedly faster.
- **3-5-2 is the strongest formation by a small margin** (1.45 ppg against 1.29–1.37 for the rest), helped by two strikers and two midfielders in the half-spaces.
- **Strikers take about two thirds of all shots,** a little above real football.
- **Tactical advice from the assistant has a small effect.** Over 190 advised matches it was worth +0.21 ± 0.11 points a match. One change moves a match by a few hundredths of xG, so its value shows only in aggregate.
- **Average squad quality drifts down slowly.** It falls by about 1 point per division over 10 seasons, down from about 3 before milestone 2.1. The hierarchy between divisions holds.
- **Wealth concentrates in the Premier Division.** About 10 of 80 clubs carry some debt at any time.

## Changelog

- **Engine 6.4: fairer Attacking, honest forecast (results change).** An attacking side is now more stretched when it has to defend, so Attacking mentality is an even trade in an ordinary match (more chances at both ends) rather than a quiet free gain; it still pays when chasing a game. The forecast used by previews, the assistant and AI managers was refitted and checked against paired replays of the same match: Attacking, High press and Low block are now sized right (Low block concedes more than the old forecast thought). The assistant only suggests a tactical change when the expected gain is clear. AI favourites attack only with a clear edge, and boards are less patient: the sacking line is higher and ultimatums come sooner. Match screens show fitness in green, orange and red and match ratings in five colour bands. Details in `docs/ENGINE.md` section 32.
- **Club events (Phase D).** About nine times a season something at the club needs a decision: a transfer request, a player wanting more football or a pay rise, a night out in the papers, a dressing-room split, a takeover (imposed; you choose how to react), an owner offering money or demanding cuts, a supporters' protest, a betting sponsor, a rival after your staff, a press-conference flashpoint. Each appears on the home screen with two or three choices; every choice that changes something has a cost. Unanswered, your assistant takes the cautious choice after two matches. Promises of starts are tracked. AI clubs have takeovers and owner crises too. Season reviews list your decisions. Saves upgrade to v12. Details in `docs/EVENTS.md`.
- **Hotfix.** An unescaped apostrophe in the tactics help (engine 6.3) stopped the app from loading; a browser test (`test/ui.mjs`) now runs in the suite.
- **Phase C: economy balance.** Player ratings no longer creep up over long careers (development slows as the world's level rises); rich AI clubs pay more in wages and fees and buy from lower-division clubs, so money no longer piles up at the top (Premier median cash £134m → £50m after 20 seasons). Details in `docs/FINANCE.md` section 10.
- **Engine 6.3: balance pass (results change).** Gegenpressing springs only when it can win the ball and forces rushed passes; Low block is a real underdog's tool, breaking quickly into the space left; Wing play is only as good as the delivery; Flair and Big-moment traits help a little more; goals about 3% lower; the forecast now knows the style match-ups. Details in `docs/ENGINE.md` section 31.
- **Engine 6.2: stacked style payoffs.** Details in `docs/ENGINE.md` section 30.
  - Possession and Tiki-taka pull a defence apart over long spells; Wing play fills the box for crosses; Gegenpressing turns a quick win-back into a full break.
  - Five of seven styles now level with or better than Balanced on average, each with a clear best case (Tiki-taka +0.22 points a match as favourite); Low block loses to the sides that pull it apart.
  - Still open: Gegenpressing gains as much as it gives away; Low block is the weakest style.
- **Engine 6.1: style match-ups.** Details in `docs/ENGINE.md` section 29.
  - Each style is a bet on one contest with this opponent (passing, stamina, pace, attack vs defence, wide players, midfield); its payoff grows with your edge there, its costs do not.
  - Low block is now an underdog's tool; Counter-attacking pays with quick forwards. Possession, Tiki-taka, Gegenpressing and Wing play still need a real payoff (recorded).
  - AI managers only keep their style when the match-up does not go against them.
- **Engine 6.0: calibration on the finished game.** Details in `docs/ENGINE.md` section 28.
  - Level late on, both sides now go for the winner (the home side more); AI home managers go attacking from 75'. Draws 29% → 26% (real 22–27%).
  - More fouls (now within about 10% of real), cards unchanged. Tiki-taka and Low block tuned once; Balanced still edges every style (recorded).
  - Wages and transfer values follow the world's rating level, so a long career no longer inflates them (Premier wage a player +4% over 20 seasons, was +21%).
  - Projection model refit; diagnostics now average over three generated worlds (one world had made League One look 21% high).
- **Finances, phase F6: calibration.** Details in `docs/FINANCE.md` section 9.
  - 20-season, four-career economy runs found player ratings (and so wages, which rise 14% a rating point) creeping up until clubs lost money in their late seasons. AI clubs now sign players their wage bill can carry: the cash bonus on signings applies only while wages are well inside income, wage sales need a buyer with room for the wages, and clubs sell above 80% of income (was 90%).
  - League One and League Two are further apart (commercial value and TV money), so promotion and relegation between them matter: +13% / −8% revenue the season after (was +7% / −4%).
  - Repaying a loan early now costs a month's interest, so borrowing and repaying between instalments isn't free.
  - New exploit test (`test/exploits.mjs`): ticket-price extremes, cheap season tickets, rerolling sponsor offers, a slot signed twice, borrow-and-repay loops, stadium and facility spam, budget moves across the summer.
- **Finances, phase F5: strategy (save version 11; old saves upgrade).** Details in `docs/FINANCE.md` section 8.
  - Budgets tab: a slider moves money between the transfer budget and the wage budget (£52 of transfer budget for £1 a week of wages, the same rate both ways, so no money is created), with committed wages, room left and the effect on the season.
  - Three-case season forecast (conservative, expected, optimistic), commitments beyond this season, and plain-English risks.
  - Optional loans for clubs rated Stable or Excellent: up to a season's regular income, 4.5–6%, two to five seasons, monthly repayments, early repayment at no cost (F6: now a month's interest).
  - Running out of money has consequences that build up month by month: a warning, then restrictions (no fees, wages capped, no building), then emergency owner money, then administration with a 10-point deduction. Everything lifts once the finances recover.
  - AI clubs manage money in the summer: they sell high earners when wages outrun income, strengthen when they can afford it, and invest in facilities and bigger grounds. The old "wages saved" income for clubs in debt is gone.
- **Finances, phase F4: infrastructure (save version 10; old saves upgrade).** Details in `docs/FINANCE.md` section 7.
  - Stadium expansion: a corner infill or a new stand, each with its cost, build time, seats closed while building, expected occupancy and payback. Bigger grounds cost upkeep and don't create fans.
  - Six facilities at levels 1–5 with build times and yearly upkeep: training ground, youth academy, medical centre (faster recovery, fewer training knocks), scouting network (more reports, sharper estimates), commercial operation (bigger deals) and hospitality (more spending per head). Each level costs more and adds less.
  - The Facilities tab replaces Infrastructure; every club now pays stadium upkeep.
- **Finances, phase F3: commercial (save version 9; old saves upgrade).** Details in `docs/FINANCE.md` section 6.
  - Season tickets: set the price in the summer on the Matchday tab, with expected sales, renewals, revenue and the discount on match tickets. They are paid up front and reserve a seat at every home league game; match tickets sell in the seats left.
  - Broadcasting: each division's TV deal in ten monthly payments, a fee for each live TV game (the biggest fixtures each round), the merit payment for league position and two seasons of parachute payments after relegation.
  - Sponsorship and commercial deals replace the flat weekly sponsorship: shirt sponsor, kit supplier, partners, training ground and stadium naming rights (the last two open up as the fanbase grows). Choose between three offers per slot: security, a longer deal, or less guaranteed money with promotion, win or cup bonuses. Deals can't be cancelled.
  - New Commercial tab; the Infrastructure tab is renamed Facilities. Finance news for season-ticket sales, sponsor offers and bonuses, and live TV games.
- **Finances, phase F2: matchday (save version 8; old saves upgrade).** Details in `docs/FINANCE.md` section 5.
  - Ticket prices: set a default price and a price for any single home match on the new Finance → Matchday tab, with the expected crowd and money at each price.
  - Crowds come from a demand model for every club: fanbase, league position, form, the visitors, derbies, what is at stake, supporter mood and price, capped by capacity. The real crowd now drives the home-crowd effect in matches.
  - Matchday money adds food, drink and shop income and the cost of staging each game. Play-off semi-finals now earn a gate.
  - Supporters: a mood score that follows results against expectations (derbies count double), ticket prices and league position; a fanbase that grows or shrinks each summer.
  - Rivals from real geography (same-city derbies, Merseyside, London, the Midlands); derby crowds are bigger.

- **Finances, phase F1: foundations (save version 7; old saves upgrade).** Details in `docs/FINANCE.md`.
  - A new Finance screen (wallet icon on Home): bank balance and financial health, transfer and wage budgets, an end-of-season forecast, insights from your club's figures, income and spending by category for this or last month or season, a chart of the bank balance after every round, club history and records.
  - Every pound in or out of every club now goes through one ledger: your club's transactions are itemised and dated, every club's books balance every season, and nothing can be counted twice.
  - Developer tool `tools/econ.mjs`: simulates many careers over many seasons and reports the economy by division (revenue, wages, attendance, balances, debt, wealth distribution, promotion and relegation effects), with JSON and CSV export.
  - The economy itself is unchanged in this phase; the baseline it measured shapes the next phases.

- **Match engine, Phase 5: management integration (engine 5.0; results change).** Details in `docs/ENGINE.md` sections 24–27.
  - What if? After a match, ask what each of your substitutions and tactical changes was worth: the match is replayed from that minute with and without it, with the same luck, and the card says whether it gained or cost you.
  - Match load: players tire within a match, most of all pressers late on, so a fresh substitute for a tired starter now pays off measurably. AI managers and the assistant pick substitutions on it.
  - The assistant warns when a booked defender is at risk (hot-headed player or strict referee) and no longer suggests a style your squad hardly knows.
  - Training: new Finishing focus (finishing and composure) and Tactics focus (learn the formation and style faster, help new signings settle).
  - Transfers: every player is judged against your side: would he start, rotate or be depth, does he suit your style, what is his personality. Shown in the market and on the player page.
  - Pre-match: the opponent sheet names the referee's strictness and the opponent's personality strengths and weaknesses.
  - Crowds fill with league position (62% at the bottom to 92% at the top), and the home lift follows.
  - Gegenpressing tires players faster.
  - The projection model was refitted; its in-match test now uses a stronger method and passes.

- **Match engine, Phase 4: contextual play (engine 4.0; results change).** Details in `docs/ENGINE.md` sections 16–23.
  - Box defending: a hopeless ball in behind (keeper and defenders there first) is no longer worth trying for a tap-in, so a deep, compact side now concedes fewer big chances and makes the opponent shoot from distance.
  - Fast breaks: after winning the ball in open play a side moves it quicker and carries it at speed for a few seconds, most of all Counter-attacking and Gegenpressing sides. Counter-attacking now creates more chances on the break than Balanced.
  - Score and clock: from about 55 minutes a side behind takes more risks and gets bodies forward; a side a goal up sits deeper, keeps the ball more safely and slows the game. This is the players' own reaction, on top of anything the manager changes.
  - Tired players make worse decisions, not only slower runs, so late-game fitness and fresh legs count for more.
  - Player personalities: about four players in ten have a trait (Consistent, Erratic, Big-moment player, Flair, Hot-headed, Injury-prone, Tireless, Leader), shown on the player page. Traits change how a player plays or how reliable he is, not how good he is.
  - Referees: each has his own standard for fouls and cards (shown after the match). Fouls and cards now match real levels (about 20 fouls and 3.6 yellows a match).
  - Cynical fouls: a player beaten on the break may take a booking to stop it, so counter-attacks are often halted.
  - Injuries: most are knocks, but some now come from fouls, and a reckless (red-card) tackle can cause a long one. Commentary says which.
  - Confidence: a goal lifts the scorers and knocks the side that conceded for a few minutes; a leader on the pitch halves the knock.
  - Crowd: the home lift scales with the size of the ground for its division; a big crowd drives a chasing home side on and leans on the referee a little.
  - The projection model used by previews, the assistant and AI managers was refitted.

- **Match engine, Phase 3: tactical realism (engine 3.0; results change).** Details in `docs/ENGINE.md` sections 12–15.
  - Eight playing styles: Balanced, Possession, Tiki-taka, Gegenpressing, Counter-attacking, Direct, Wing play, Low block. Each changes only how players behave (passing choices, tempo, positions, what happens when the ball is lost), never how good they are, so whether a style works depends on your players and the opponent. Each has a cost.
  - Tactical familiarity and chemistry: a squad learns a formation and style over about ten matches, and new signings take time to settle. Small effects on organisation; shown in the Tactics assessment, no new screens.
  - AI managers have a philosophy (a preferred style) and a pragmatism level, and adapt it to their squad and to mismatches; in matches they chase games and protect leads in character.
  - Packed boxes block more shots; long balls are contested in the air.
  - The board sets tougher ultimatums and reacts a little more to results against expectation.
- **Match engine realism, Phase 2 (engine 2.0; results change).** Calibrated against 12,240 real English league matches; details and every number in `docs/ENGINE.md`.
  - Competition level replaces the per-match normalisation, so improving your keeper no longer weakens the other keeper, and goals and tempo now follow the division.
  - Seven hidden attributes (finishing, dribbling, heading, strength, composure, anticipation, work rate) drive finishing, headers, dribbles, tackles, pressing and passing under pressure. Penalty takers are chosen on finishing and composure.
  - Fitness now acts per attribute and accelerates when players are very tired: an XI at 72 fitness costs about 0.3 points a match instead of 0.7.
  - Shots, shots on target and goals match real levels in every division; shots are spread across the team (top shooter 41% of a side's shots, was 57%), about a third come from outside the box, and on-target chance depends on chance quality and the finisher.
  - Division balance: league tables spread much more like the real ones (points-per-game spread PL 0.45, EFL 0.35–0.42; was 0.46–0.54), and favourites lose about as often as in real football (26–29%). The board's expectations follow each division's spread.
  - Playing out of position costs reading of the game most and pace not at all. Attacking mentality and a high press now open the game at both ends (neither is a free gain), and the best tactical combination is less dominant than before. The projection model used by previews, the assistant and AI managers was refitted.
  - Developer tools: `tools/fit-projection.mjs`; `tools/diag.mjs` gains mentality experiments and an `EXP=` filter; tuning constants can be overridden with `BG_TUNE` for diagnostics only.

- **Match engine audit and diagnostics (engine 1.0, no change to results).** `docs/ENGINE.md` documents how the engine works, the scripting and fairness checks (none found), a 10,000-match baseline against 12,240 real English league matches (`data/benchmarks.json`, from football-data.co.uk), full-season tests and paired decision experiments, plus a ranked list of problems. Developer tools: `node tools/diag.mjs baseline|seasons|fairness|experiments|trace` and `node tools/benchmarks.mjs`. New test: `node test/fairness.mjs`.

- **Their shape.** The live tab has a new card showing the opposition's formation and players, drawn the way you attack, as far as the match has been shown (nothing from later in the phase leaks). A sent-off or injured player who is not replaced leaves a red gap with a pointer ("No full-back (Shaw was sent off): attack down your right"), and tiring and booked defenders are listed. The gaps are real in the engine: over 500 matches, removing their left-back from 30' roughly doubled the attacking side's xG down its right (0.18 → 0.36), removing a central midfielder raised central xG by about a quarter. Display only; results unchanged.

- **Inverted full-backs.** Full-backs have a new run, Invert (before or during a match). In possession he moves inside into midfield, behind the ball; when the ball is lost he is caught inside, gets back more slowly and cannot pick up a runner for the first few seconds. Over 600 matches with both full-backs inverted: possession 49.9% → 51.6%, passes +10% and pass accuracy +1.9 points, central xG against −2%, but the opposition get into the wide areas behind him more often and their xG from the flanks rises about 9%. No change to matches where nobody inverts. New test: `node test/invert.mjs`.

- **More kinds of highlight, set pieces and context.** Highlights now show how a chance came about: a cut-back from the byline, a one-two, a rebound after a save or block, a header from a cross, a high press winning the ball back, and a defender's misplaced pass, each with its own caption and arrows. Set pieces: corners show near- or far-post delivery on a curved path; a direct free kick shows the wall and a curled shot; a crossed free kick shows the delivery; a penalty shows the run-up and the keeper's dive. Short corners are not shown because the engine never plays them. The clock and highlight header follow the moment on screen, and after each highlight one line of context is added where it matters (an equaliser, a turnaround, a second goal or hat-trick, a keeper's third save, the woodwork again). The pitch is redrawn only while something moves; on a throttled phone profile frames stay at 60 fps (drawing about 0.3 ms a frame). Results are unchanged.

- **You choose who replaces an injured player.** When one of your players is injured in an Interactive match, the match stops and Substitutions opens on his empty spot, with your assistant's pick marked Suggested. You play with ten until someone comes on; if you close the sheet without choosing, the assistant brings on the suggested player at the start of the next phase. Keepers, and players hurt in the last five minutes (when no change could still take effect), are replaced straight away, as before. Quick and Instant matches, and the computer's side, are unchanged. New test: `node test/injury.mjs`.

- **Whose player is whose, and in-match player roles.** Commentary and highlight captions now colour names by team: yours in red with a red bar, the opposition's in bold dark with a dark bar. A goal's outcome box is red only for your goals. The in-match Tactics sheet adds your players on a pitch: tap a player to set his run (the same runs as before the match), swap two players' positions, or drag a player within his area to change his role. These changes last for this match only and, like everything else, apply from the next five-minute phase. New test: `node test/shape.mjs`.

- **Live match centre and key highlights.** The 22-player 2D view is gone. The live tab now opens on a commentary feed (newest first, quiet spells summarised at most once a phase), with momentum, compact stats and the assistant below. For big moments (clear chances, through balls, counters, big saves, woodwork, dangerous set pieces, penalties and goals) the feed gives way to an animated highlight of the 3–6 players involved: build-up, chance, shot, then the outcome (GOAL, SAVED, BLOCKED, WIDE, OVER, OFF THE POST, OFF THE CROSSBAR). The outcome is not revealed before the shot, the match clock stops while it plays, and Skip highlight jumps to the outcome. Settings (before or during a match): Highlights Extended / Key (default) / Goals only / Off (commentary only), and Highlight speed Normal / Fast. Key shows about 8–9 highlights a match, of which about a third are goals. Match speed now changes only the clock: about 1½ minutes a match at 1× plus highlights. The engine now tells a shot off the crossbar from one off the post (results unchanged), and the assistant adds observations: a tiring full-back, a tired midfield, possession without chances, space behind your defence and a working counter-attack. New test: `node test/highlights.mjs`.

- **Ball-by-ball match engine and a real 2D view.** Every match (yours and the AI's) is now played touch by touch: players hold positions in the shape your tactics set, press, mark, pass, carry, dribble, cross, tackle and shoot, each decision weighed from attributes, position and pressure. The live pitch replays exactly what the engine did: the ball travels between named players, attacks slow down, quiet midfield spells speed up, and every shot shows its path and outcome (goal, saved, wide, over, off the post, blocked). A match lasts about 4½ minutes at 1×. Match ratings now come only from actions (passes, dribbles, tackles, interceptions, headers, shots, mistakes) and spread realistically from about 4 to 10. Live stats add passes, pass accuracy and tackles; the player panel shows passes, dribbles, tackles, interceptions, blocks and aerials. Attack channels follow the flank the move actually used. Fitness counts the same as ability on the pitch, a high press costs more stamina, and a No.10 finds pockets between the lines, which keeps formations and tactics balanced. The projection model used by previews, the assistant and AI managers was refitted to the new engine. Existing saves continue, but matches play differently.
- **Fix: the goalkeeper no longer overlaps the defenders** on the substitutions pitch.
- **Opposition scouting report.** Tap the opponent on the Next Match card ("Scout them ›") or "Full scouting report" in Tactics: league position, form and last five results, home/away record, earlier meetings, how they set up and where their chances come from, key players (best, top scorer, assists, in form), strengths and weaknesses against your side, and the line-up they would pick against your current tactics.
- **Custom formation.** Tap + Custom in Tactics and drag players within their area (Defence, Midfield, Attack); they cannot leave it. The role follows where a player stands (e.g. a central midfielder pushed forward becomes an AM) and the shape is named automatically (e.g. Custom 4-2-1-3). Saved with the career.
- **Player runs.** Tap a player to set his run: full-backs overlap or stay back; DM/CM run beyond or hold; AM runs beyond or drops deep; wingers cut inside, stay wide or run in behind; strikers run in behind or drop deep. Runs change the engine (measured over 500 matches: full-back overlap +6% xG for, +5% against; CM running beyond lifts his share of shots from 8% to 14%; striker dropping deep −4% xG, +50% assists). Arrows show runs on the pitch. Matches without runs play exactly as before.
- **Substitutions on a pitch.** In-match substitutions show your team in formation: each player's overall rating, live match rating and a fitness ring. Tap a player, then pick from a bench sorted by rating in that role (natural, can play, out of position). Make several changes, then tap Done. The Players tab now shows OVR for everyone.
- **Clear unavailability.** Squad lists injured and suspended players at the top, with the reason (red card or 5 yellows), how many matches they miss and the exact match they are available again. The player panel and full-time screen say the same.
- **Fix: injuries and suspensions no longer count down twice in cup weeks** your club is not playing in the cup; each now counts the club's own matches.
- **Help everywhere.** A ? button at the top of every screen (Home, Squad, Tactics, Transfers, League, the match, full time, season review, new career) and on the Finances, Training and Board panels explains each part. The main menu has a How to play overview. Opening help during a match pauses it.
- **Fix: the wage limit now resets every summer** for your new division, income and wage bill; raises granted by the board carry over. The season review shows the old and new limit.
- **New main menu and crest.** The start screen shows the BG27 Club XI crest (inline SVG that follows light and dark themes) and four large options: Continue career (latest save), New career (first free slot, or pick one to replace), Saved careers (load, delete, import) and Settings (theme, default match speed, Smart Pause). The world seed is no longer shown in the in-game menu.
- **Club names use real towns.** Each division takes towns from its real 2025–26 English counterpart with an invented second word (e.g. Barnet Athletic); real club names are avoided. Lower divisions draw a seeded 20 of 24 towns. Existing saves keep their names.
- **Every new career starts in League Two.** The new-career screen lists only League Two clubs; climb through promotion or job offers. Existing saves are unaffected.

- **New career screen:** the world seed is now behind an "Advanced: world seed" link. A random seed is still generated, and you can still type or reroll one to share a world. The seed for an existing career is shown in the menu.

- **Live match visualisation, Phase 4: the visuals the data supports**
  - Shot heatmap: a Shots / Heatmap switch on every shot map (live, post-match and season). Heat is xG blurred around where shots were taken; each shot spreads exactly its own xG, with goals marked on top.
  - Chance-creation network: lines from the player who made the key pass to the shooter, thicker for more xG and solid where a goal came from it. Tap a player for the chances they made and took. Shown on the live Players tab and the post-match Analysis tab, for either side.
  - Season shot book (Tactics tab): every shot for and against in your league and cup matches, as a season heatmap or shot map, with xG per match, xG per shot, attacking zones, top creator-to-shooter partnerships, and how many chances came without a key pass. This season and last season are kept, and the book starts again when you change clubs. It adds about 20 KB a season to the save; older saves start with an empty book, so no migration is needed.
  - Not built, on purpose: player movement heatmaps and full passing networks. The engine does not simulate positions or ordinary passes, so the network places players at their formation positions and says so.

- **Live match visualisation, Phase 3: tactical analysis**
  - Tactical phases: the match is split at every change you make. Each phase shows its setup, xG, shots, possession and goals. Each change shows xG for and against per 90 minutes before and after, the model's expected effect at the moment you made it, and what makes the comparison unfair (the score changed, the opponent changed too, a red card, too few minutes). Shown live on the Stats tab and in the new post-match Analysis tab. The assistant also reports on your last change once it has 10 minutes of evidence.
  - Shot map: every shot where the engine placed it, sized by xG and marked goal, saved, off target or blocked. Tap a shot for the minute, player, xG and outcome. Shown live and post-match.
  - Attacking zones: left, centre and right channels for each side, with the share of attacks and the shots, xG and goals from each.
  - Post-match Analysis tab: tactical phases, the opponent's changes, key moments (goals, red cards, big chances missed or saved), each side's best ten-minute spell, and a half-by-half comparison.
  - Engine: substitution and tactic events record the model's projected xG per 90 before and after, and the result records attack channels. Match results are unchanged.
  - What the tests found: inside one match, a before/after comparison barely tracks the real effect of a change (correlation 0.01), because the scoreline and the opponent's reactions move it. So the screens describe spells ("Better spell since") and do not claim cause. Against the same match replayed without the change, the model's expectation is well calibrated (slope 1.12 ± 0.25).
  - Not built: heatmaps and passing networks. The engine does not simulate player positions or passes, so drawing them would mean inventing data.

- **Live match visualisation, Phase 2**
  - Assistant manager (rule-based, advice only). Tactical tips run the engine's own projection over the minutes left and show the expected-points change. Substitution tips use the same effectiveness measure as the AI managers. Other cards cover the cost of a high press, a lead the xG doesn't support, spells under pressure, opponent tactical changes and red cards. "Review" opens Tactics or Substitutions with the suggestion selected; nothing changes until you confirm. In tests, following tactical advice gained about +0.8 points a match where it fired, and following substitution advice +0.05 xG difference.
  - Smart Pause (in the Speed sheet): Off, Key moments (goals, red cards, your injuries, half-time) or Plus advice (also strong assistant advice). The goal or card animation plays, then the match pauses with a banner.
  - Players tab: both line-ups with live rating, fitness, goals, assists, shots, saves and cards; substitutes and players sent off are listed separately. Tap a player for a panel with their match so far and a Substitute shortcut.
  - Stats tab: a cumulative xG timeline with goals marked. It also appears on the post-match Stats tab.
  - Events tab: filters (All, Goals and cards, Chances, Changes), half-time divider, and xG on every shot.
  - Live player stats are rebuilt only from events already shown, and they match the engine's tallies exactly at full time (test/assistant.mjs). Shot events now record the key pass and sub events the role taken; match results are unchanged.

- **Live match visualisation, Phase 1**
  - Redesigned live screen: sticky header (competition, live clock, score, scorers, red cards), tabs Live / Stats / Events, and a fixed bar with Tactics, Substitutions, Pause and Speed (1× Interactive, 2× Quick, 4× Fast, Instant result).
  - Momentum graph: two-minute bars, yours in red above the axis and the opponent's in charcoal below. It weighs chance quality 35%, territory 25%, shots 20%, possession 15% and corners 5% over a rolling 5-minute window, with a one-line summary. Tappable markers for goals, red cards, substitutions, tactical changes and half-time. A goal counts only as the chance it was, so scoring gives no extra boost. The full-match graph also appears on the post-match Summary.
  - Animated pitch driven by the engine's own events: build-up, shots from the recorded spot, corners, cards and substitutions, with the players involved named and a description line. Shading shows which channel each side has attacked recently.
  - Live stats: possession, xG, shots, on target, big chances (xG ≥ 0.30) and team fitness. More are on the Stats tab, including attack routes.
  - Engine events now carry an id, an attacking lane, the ball carrier and corner events. Lanes and carriers come from a separate seeded stream, so match results are identical to before (2,000 of 2,000 matches in `test/engine-equiv.mjs`), whatever speed you watch at.
  - Limits: the engine has no positional data, so the pitch is illustrative rather than tracked. There is no final-third possession split (segment possession is used instead), no stoppage time, and no tackle or interception events.

- **3.1 Reputation and job market**
  - Manager reputation from 0 to 100, in tiers from Unknown to World class. It starts by division (League Two 18, Premier 58), rises with objectives, promotions and trophies (worth more in higher divisions, harder at the top), and falls with misses, relegation and sackings.
  - Reputation sets the sacking line (about 20% for unknowns, 11% for elite managers) and how far above your best player you can sign (3 to 9 OVR, previously a fixed 5).
  - A sacking no longer ends the career. Clubs that sacked their manager (or lost one) make offers, and at least two always come. Successful managers get offers from bigger clubs at season end, which lapse once the season starts.
  - Changing clubs keeps your record, trophies and reputation. Open talks end, academy prospects stay behind, and the new board sets an objective adjusted to where the club is mid-season.
- **3.2 Board 2.0**
  - Board sheet (tap Board on Home): confidence, the ultimatum line, what moved confidence this season and last, the latest review, reputation, and the clubs you have managed.
  - Board reviews after matchdays 13 and 26.
  - A warning, then an ultimatum (a points target over 6 league matches) before any mid-season sacking. Meet it and confidence is restored; a second collapse means the sack.
  - Requests: more transfer money, a higher wage limit, a funded facility upgrade, or patience (+8 confidence, −3 reputation). Each can be asked once a season; the board shows whether it is Likely, Possible or Unlikely, and a refusal closes the door for 4 rounds.
  - Rebalanced: objectives now leave a few places of slack (met about half the time by a side playing to its level, previously about 1 in 5); position and results move confidence less each week; confidence partly resets at the start of each season. Auto-managed careers are now sacked in about 13% of their first four seasons (previously over 50%).
  - Save format v6 (reputation is estimated from history for older saves; sacked careers get offers on upgrade).

- **2.5 Season review and save tests**
  - Season review screen when the season ends: final position and record, board verdict (grade A+ to F, confidence before and after, reasons), full final table, play-off and National Cup runs, awards (player of the season, top scorer, assists, appearances, young player), summer development, the season's profit or loss, departures, every division's champions and movers, and the season ahead (objective, budgets, expiring contracts, academy intake).
  - Past reviews (last 12 seasons) open from League › History.
  - Board confidence now also rewards a cup run: quarter-final +2, semi-final +4, final +6, winners +10.
  - Save format v5. Real saves made by the v1, v2, v3 and v4 game code are kept in test/fixtures and checked to upgrade, play into the next season, export/import and replay identically.

- **2.4 Club reports**
  - Finance summary: a season ledger (matchday, sponsorship, league and cup prize money, sales, loan fees, wages, transfer fees, investment) compared with last season, plus the weekly running profit and what it means for the rest of the season. Tested to match the balance to the pound.
  - Training report: last week's attribute gains and training injuries, and each player's gains this season.
  - Development review (Squad › Development): OVR change since the season started. Also a summer projection that uses the same formula as end-of-season ageing (age, potential, appearances, facilities); in tests it is within 0.3–0.4 OVR of what actually happens. Young players short of minutes are flagged, and last summer's changes are listed.
  - Morale drivers (Squad › Morale and the player screen):
    - Results and playing time judged against each player's expected role, i.e. whether he makes your best XI for the current formation on ability. A dropped key player loses morale quickly.
    - Transfer listing, contract uncertainty and blocking a move to a bigger club also lower morale.
    - Moods settle back toward normal, and each player shows his recent reasons.
  - Save format v4.
- **2.3 National Cup**
  - Knockout for all 80 clubs. League Two and the bottom 12 of League One (32 clubs) play a qualifying round. The 16 winners join the Premier Division, Championship and top 8 of League One in a 64-club first round. Then R2, R3, quarter-finals, semi-finals and a final; the semi-finals and final are at a neutral venue.
  - Single matches, penalties if level, random draws. Ties are midweek, before matchdays 4, 8, 13, 18, 24, 30 and 38, so they cost fitness.
  - Prize money per round (£25k qualifying to £2.5m for the winner, £1.2m for the runner-up). Home clubs keep the gate.
  - Board confidence rewards giant-killings and punishes losing to lower-division sides. Cup wins count as trophies, and the cup run is recorded in season history.
  - League › Cup tab shows every round's draw and results. The post-match screen shows whether you went through.
  - Save format v3. Saves upgraded mid-season join the cup from the next season.
- **2.2 Contracts, negotiation and loans**
  - Back-and-forth transfer talks. The selling club has a hidden minimum and limited patience. Counters close part of the gap each round; lowball offers cost extra patience. Once the fee is agreed, you agree wage and contract length with the player.
  - Loans of any player, including from Premier Division clubs, if he will drop down (ability up to 9 above your best player). Key players cost more and need full wages; others can be shared. Choose until January or for the season.
  - AI clubs bid for your players during windows, more often for listed players and on deadline day. You can accept, counter or reject. You can also invite bids or loan a player out.
  - Contracts: renew from the player screen. Unrenewed players leave on a free at season end. Wages change only when a contract is signed.
  - The board sets a weekly wage budget. Loanees cost only their agreed share.
  - Deadline days are on matchdays 5 and 23; open talks lapse when the window closes.
  - Save format v2. v1 saves and exports upgrade automatically.
- **2.1 Engine and balance**
  - Wing-back (WB) and wide-midfielder (WM) roles. Before this, 4-3-3 and 4-5-1, and 3-5-2 and 5-3-2, rated identically because they used the same roles.
  - AI picks its formation by projected xG balance instead of raw line ratings.
  - Changing formation re-seats the same XI in its best-fitting slots.
  - Red cards cut to about 0.1 per match. Direct play is less effective against a low block.
  - AI squad renewal scales with club wealth, which reduces the quality drift.
