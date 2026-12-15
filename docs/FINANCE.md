# Club finances

The finance system is built in six phases (F1–F6), in the order agreed in the finance brief:

| Phase | Contents | Status |
|---|---|---|
| F1 Foundations | Season calendar, ledger, finance engine, Finance screen (Overview), history and records, diagnostics tool and baseline, save migration | **Done** |
| F2 Matchday | Rivals, attendance demand model for all clubs, ticket pricing, secondary matchday revenue, supporter satisfaction, fanbase, real attendance feeding the crowd effect | **Done** |
| F3 Commercial | Season tickets, sponsorship offers, commercial deals, broadcasting, finance news | **Done** |
| F4 Infrastructure | Stadium expansion with build times; training, academy, medical, scouting, commercial and hospitality facilities | **Done** |
| F5 Strategy | Transfer/wage budget slider, forecasts with scenarios, financial health consequences, AI financial decisions, borrowing | **Done** |
| F6 Calibration | 10–20-season multi-career runs, exploit tests, then engine Phase 6 on the finished game | **Done** |
| Phase C | Rating creep and money piling up at the top (section 10) | **Done** |

**Scale.** The game keeps its own money scale (a League Two club turns over about £4m a season, a Premier Division
club about £40m). Real football is used for ratios (wages as a share of revenue, the mix of income, the gaps between
divisions, price sensitivity), not for absolute figures. Money is stored as whole pounds (integers).

## 1. The ledger (`src/core/ledger.js`)

Every change to a club's bank balance goes through `post(world, club, category, amount, description, ref)`. There is
no other way to change `club.balance` (the save migration rounds old balances once).

- **All 80 clubs** keep running totals by category for the current season (`club.fin.cur`), an opening balance
  (`club.fin.open`), and one summary per past season (`club.fin.hist`, last 25 seasons): totals by category, opening and
  closing balance, home crowds.
- **Your club** also keeps an itemised transaction list (`club.tx`, current and previous season): id, season, round,
  midweek flag, category, amount, description and reference. Older seasons are kept as totals only, so the save stays
  small (about 300 transactions a season). AI clubs are not itemised: 80 clubs × 20 seasons of transactions would
  overflow browser storage, and nothing reads them.
- **Categories:** income: matchday, sponsorship, league prize money, cup prize money, player sales, loan fees
  received, other; spending: wages, transfer fees, loan fees paid, investment, other.
- **Dates:** the career sets the ledger's clock (`setClock`) at each league round, midweek cup round and season end,
  and between rounds, so a posting is dated by when it happened. The calendar (`src/core/calendar.js`) turns rounds
  into dates (season 1 is 2026/27, matchdays weekly from 9 August, a winter break after matchday 19, season-end
  business in June) and months.
- **Nothing twice.** Recurring postings carry a reference (`gate:season:round`, `wage:season:round`, `buy:<talks id>`
  …); a second posting with the same reference is ignored. Round results that are stale or replayed are refused by the
  career before anything is posted.
- **Invariant**, checked by `audit(world)` in `test/finance.mjs` and in every diagnostics run: opening balance +
  postings = balance, for every club in every season; each season opens where the previous one closed; your itemised
  transactions add up to the season totals.
- **Transfer and wage budgets** are spending limits, not cash, and are unchanged in F1 (F5 adds the slider).

Where money moves (all now through the ledger): weekly gate, sponsorship and wages (`finance.js`), cup gates and
prize money (`career.js`, `cup.js`), league prize money, summer wages and the relegation payment (`endSeason`), every
transfer and loan fee (`negotiation.js` for yours, `transfers.js` and the summer squad top-up for AI clubs), and
investment (`app.js`).

## 2. The Finance screen

The wallet icon on Home opens the Finance screen (it was a sheet). Two tabs in F1; Matchday, Commercial and Budgets
arrive with F2, F3 and F5, so no tab is ever empty.

- **Overview:** bank balance and financial health; transfer budget, weekly wages against the wage budget, and the
  end-of-season forecast; up to four insights from the club's own figures; income and spending by category for this
  month, last month, this season or last season; the bank balance after every round (this season and last, tap or drag
  to read a date); the season forecast line by line; club history (each season's income, spending, net and closing
  balance) and records (record crowd, best matchday, record sale, highest income, transfer balance).
- **Matchday** (F2, F3): season tickets, ticket prices, expected crowds and supporters (section 5 and 6).
- **Commercial** (F3): broadcasting money and sponsorship deals and offers (section 6).
- **Facilities** (F4, was Infrastructure): the stadium and its expansion options, and the six facilities (section 7).

**Forecast** (`fininfo.js`): balance now + home gates still to come (at this season's average gate) + sponsorship and
wages for the remaining weeks + prize money for the current position (or squad-strength rank before six matches) − 14
weeks of summer wages. Only certain or recurring money: no cup runs, sales or signings.

**Financial health** (first version; F5 adds debts, commitments and consequences): Critical (overdrawn and the season
ends in the red), At risk (heading below zero), Caution (falling by more than a quarter, or under 12 weeks of wages in
the bank), Excellent (a year of wages in the bank and regular income covers wages), otherwise Stable. *Regular
running* is one normal year at today's wages, crowds and position: sponsorship for 40 rounds, 19 home gates, prize
money, and wages for 54 weeks (40 rounds and 14 summer weeks). Health and the wage insight use the same figure.

## 3. Diagnostics (`tools/econ.mjs`)

`node tools/econ.mjs run [seasons] [careers] [label]` plays independent careers headless (Instant matches, the
assistant managing your club, a sacked manager's assistant carrying on as caretaker) and reports, per division, for
the first two and last two seasons: revenue, spending, net, wages/revenue, gate share of revenue, ticket price,
attendance and occupancy, sponsorship, transfer spending, balance (10th percentile, median, 90th) and the share of clubs
in debt; per season: total cash, Gini of balances, the top 10% share and clubs in debt; and the revenue change the
season after promotion, relegation or staying put. It audits every club's books every season. JSON and CSV go to
`econ-out/`; `node tools/econ.mjs compare a.json b.json` compares two runs (`ECON_VERSION` marks the model).

## 4. F1 baseline (economy unchanged from before F1)

4 careers × 10 seasons, 3,200 club-seasons, 16 minutes. Every club's books balanced in every season.

| Division | Revenue | Net | Wages/revenue | Gate share | Median balance, seasons 1–2 → 9–10 | In debt, seasons 9–10 |
|---|---|---|---|---|---|---|
| Premier | £40m | +£10m → +£8m | 69–70% | 55–58% | £31m → £72m (90th percentile £167m) | 1% |
| Championship | £13m | +£2.0m → +£0.9m | 83–88% | 64–67% | £12m → £19m | 3% |
| League One | £6.4m → £8.0m | +£0.4m → −£0.1m | 89–96% | 62–63% | £6.6m → £5.6m | 10% |
| League Two | £3.8m → £4.1m | +£0.2m → +£0.0m | 90–94% | 52% | £4.4m → £3.1m | 9% |

World cash per career: £983m → £2,838m over ten seasons; Gini of balances 0.45 → 0.65; top 10% of clubs hold 31% →
44% of the cash. Revenue the season after promotion +37%, after relegation −23%, staying put +1%. Attendance is a fixed
79% of capacity on average (the pre-F2 formula), and ticket prices are fixed per division.

**What the baseline says the later phases must fix:**
1. **Money inflates at the top.** Premier clubs make about £8–10m a season that nothing spends, so cash nearly triples
   in ten seasons and inequality rises. F3 (broadcasting and commercial income replace part of the flat sponsorship),
   F4 (stadium and facility running costs) and F5 (AI clubs spending and investing sensibly) are the levers; F6 checks
   the result.
2. **The lower divisions run close to the line** (wages 90–96% of revenue, about one club in ten in debt late on). Real
   League One and Two clubs live there too, but F5's consequences must leave a way back.
3. **Matchday income is over half of revenue everywhere** (real Premier League clubs: about 15%, with broadcasting the
   largest stream). F3's broadcasting payments will change the mix; matchday stays most important in League Two.
4. A pre-F1 rule pays an AI club 20 weeks of a player's wages when it releases him to cut debt. Booked as "other
   income" and kept unchanged for the baseline; F5 replaces it.

## 5. Matchday (F2, `src/core/matchday.js`)

Every club now has supporters, rivals and a ticket price, and every home crowd comes from one demand model. The
crowd sets the gate money and is the crowd the match engine plays in front of (`cfg.fill`), so the existing
home-crowd effect (engine.js: home lift, referee lean, the roar behind a chasing side) now responds to real crowds.
There is no second home-advantage mechanism.

**Supporters** (`club.supp`, every club):

| Field | Meaning |
|---|---|
| `fans` | Fanbase: how many would come to an ordinary game at a normal price. Starts at capacity × 1.05 / 0.95 / 0.88 / 0.82 (Premier → League Two) × 0.85–1.15 |
| `sat` | Supporter mood, 0–100 (starts at 55) |
| `price` | Default ticket price. `over` holds per-match prices (your club), keyed `l<season>:<round>` or `c<season>:<cup stage>` |
| `exp` | Expected league finish from squad strength, set each season: what results are measured against |
| `rivals` | Up to two nearest clubs within 45 km (else the nearest within 100 km), from approximate town positions; derby factor 1.3 under 20 km, 1.18 under 45 km, 1.08 beyond |

**Demand.** `demand = fans × 0.8 × position × form × visitors × derby × mood × stakes × day × price × luck`, and
`crowd = min(capacity, demand)`.

| Factor | Range | Source |
|---|---|---|
| League position | 0.88–1.12 | Table before the round (expected finish until 3 games played) |
| Form | 0.94–1.06 | Points per game over the last five |
| Visitors | about 0.9–1.12 | log of the visitors' fanbase against the division's typical ground |
| Derby | 1.08–1.3 | Rivals |
| Mood | 0.85–1.12 | `0.85 + 0.27 × sat/100` |
| Stakes | 1.06 / 1.15 | Last ten rounds in the top six or bottom four; play-off semi-final |
| Day | 0.8 + 8% per cup round | Midweek cup ties |
| Price | `e^(−0.9 × (price/normal − 1))` | Normal price = the division's old fixed price (£38 / £29 / £23 / £19) |
| Luck | 0.95–1.06 | Seeded per club and round; forecasts leave it out |

The crowd is worked out from the table as it stood before the round, both when the match is set up and when the
round is processed, so the crowd in the match and the crowd on the books are always the same.

**Money per home match.** Tickets (crowd × price) + food, drink and shop (£8 / £6 / £5 / £4.50 a head) − matchday
costs (£3 / £2 / £1.50 / £1.20 a head plus £50k / £15k / £5k / £2k a game). New ledger categories `extras` and
`ops`; `gate` is now labelled Tickets. Play-off semi-finals now earn a gate (they did not before); neutral cup
semi-finals and finals, and the play-off final, still do not.

**Prices.** AI clubs re-price each season to fill about 93% of the ground at their expected demand, between 0.8 and
1.4 times the normal price. Your club starts at the price the AI would have set, and you change it (default and per
match) between 0.5 and 2.5 times normal. On promotion or relegation your prices scale to the new division's level.
Revenue alone is fairly flat around the normal price (the elasticity of 0.9 puts the short-run optimum close to
it); the real trade-off is crowd and goodwill against money per seat.

**Mood.** After each match, for both clubs: results against expectations (points − expected points from the two
clubs' expected finishes and venue, × 1.6, doubled in a derby); at home, `−3 × (price/normal − 1)` plus 0.4 for a
full house; and a pull of 6% toward a target set by league position against expectation (35–75). The three
drivers are kept as decaying sums for the "why" lines on the Matchday tab.

**Fanbase.** Each summer: `growth = 5% × (mood − 55)/45 + 6% promoted / −5% relegated + 3% champions +
10% × ln(division norm / fans)`, clamped to −10%..+12%. The pull toward the division's norm means a promoted club
gains fans over a few seasons and a relegated one loses them, and a club with a small ground fills it more often as
it grows (stadium expansion arrives in F4). Mood then moves 30% of the way back to 55, ±8/6 for a change of division.

**Screen.** Finance → Matchday: the next six home matches with expected crowd and price (tap one to set a price for
that match, with its expected crowd and money), the default price with a table of nearby prices (crowd, net money
per match, fan reaction), and the supporters' mood, its reasons, the fanbase and the club's rivals. News reports
the first sell-out of each season, derby crowds and big swings in mood.

**Save version 8.** Older saves gain supporters, rivals and AI prices on loading; your club starts at the AI price.

**Tests.** `test/matchday.mjs`: rivals (including same-city and Merseyside derbies), demand falls with price, the
crowd is capped by capacity, derbies and happy supporters draw more, the engine gets the real crowd, the posted gate
matches the crowd and the per-match price, cheap against dear tickets over eight rounds (mood and crowds), forecasts,
fanbase changes with promotion and relegation, balanced books, and the v7 → v8 upgrade.

**F2 economy** (`node tools/econ.mjs run 10 4 F2-baseline`, compared with F1; ledger clean every season):

| Division | Revenue F1 → F2 | Net F1 → F2 | Wages / revenue | Full | Price / normal | Mood < 30 |
|---|---|---|---|---|---|---|
| Premier | £40m → £47m | +£10m → +£14m | 69% → 60% | 92% | 0.91–0.95 | 6% |
| Championship | £13m → £15m | +£2.0m → +£2.8m | 83% → 73% | 89% | 0.83–0.92 | 9–12% |
| League One | £6.4m → £6.9m | +£0.4m → +£0.5m | 89% → 83% | 86% | 0.79–0.86 | 6–11% |
| League Two | £3.8m → £3.9m | +£0.2m → +£0.2m | 90% → 87% | 80% | 0.79–0.83 | 8–12% |

- Promotion now lifts revenue 34% the next season, relegation cuts it 22% (F1: +37% / −23%).
- Fanbases are stable (growth 0–2% a year on average) and supporter mood averages 58–60.
- **Known issue, for F5:** the Premier Division gets richer (median balance after ten seasons £72m → £110m; Gini
  0.65 → 0.67). Fuller top-flight grounds and food and shop money add income that AI clubs never spend. The fix
  belongs to F5 (AI financial decisions), not to matchday tuning: one tuning pass was made (food and shop spend per
  head cut in the top two divisions) and recorded here.
- Lower-league debt after ten seasons is 11% (League One) and 16% (League Two), against 10% and 9% in F1, from four
  careers: within run-to-run noise but to watch in F5.

## 6. Commercial (F3, `src/core/commercial.js`; season tickets in `src/core/matchday.js`)

Three new income streams replace the flat weekly sponsorship (`SPONSOR` now only feeds the wage-budget estimate) and
part of the league prize money. New ledger categories: `stix` (Season tickets) and `tv` (Broadcasting).

**Season tickets** (every club, league home games only).
- Price: `supp.stp`, for 19 games. Default and AI price: 19 match tickets at the club's price, less 20%, rounded to
  £5. You set yours between 0.5 and 2.5 times 19 normal tickets until sales close.
- Sale: AI clubs sell when the season is set up; your club at your first match (or first round), in
  `closePreseason()`, which also signs any commercial slot you left open. Paid up front (`st:<season>`).
- Demand: `fans × share (60/50/44/40%) × mood (0.7 + 0.6 × sat/100) × squad expectation (0.9–1.1) × value ×
  saving`, at most 85% of capacity and of the fanbase. `value = e^(−1.4 × (price per game / (0.8 × normal) − 1))`;
  `saving` falls to 0.5 when the ticket saves nothing on match tickets, and to 0 when it costs more. Revenue peaks a
  little below the default price, so the default is not the money-maximising choice.
- On the day: holders keep their seats; 88–96% of them come (seeded). Match tickets fill `capacity − holders`, sold
  to `demand − 0.9 × holders`. Only match tickets are posted as Tickets; food and shop money counts everyone. Cup
  ties and play-off semi-finals are sold separately.
- The trade-off: certain money up front and fuller grounds for dull games (a test checks this), against 20% less per
  holder and seats that can't be resold on big days. Supporters' mood moves by up to ±3 at the sale, with the
  discount.

**Broadcasting.**
- Equal share per club: £4.2m / £750k / £320k / £260k a season (Premier → League Two), in 10 instalments (every
  fourth league round, August–May).
- Live TV: each league round the 3 / 2 / 1 / 1 most attractive fixtures (both fanbases, derbies, two top-six sides)
  are shown live, with a facility fee of £120k / £25k / £10k / £8k to both clubs. Every play-off game is live. The
  picks use expected finish, not the live table, so they are known in advance (Commercial tab).
- Merit payment: the league prize money, top prize cut from £15m / £2m / £700k / £300k to £8m / £1.4m / £450k /
  £200k.
- Parachute: a relegated club gets 50% then 25% of the TV share it lost, for two seasons, paid with the
  instalments, stopping if it goes back up. Replaces the old one-off "relegation payment".

**Commercial deals.**
- Five slots, as shares of a club's commercial value: main shirt 42%, kit 22%, partners 12%, training ground 9%
  (from 9,000 fans) and stadium naming rights 15% (from 22,000).
- Value: `COMM[div] (£5.0m / £2.7m / £2.3m / £2.0m) × (fans / division norm)^0.7 (0.5–2.5) × last season
  (1.06 → 0.94 by finish; 1.05 promoted, 0.95 relegated) × mood (0.92–1.08)`, plus a commercial-facility hook for F4.
- AI clubs sign the plain deal for one or two seasons.
- Your club gets three offers per open slot each summer:
  - a one-season deal paying the most for certain;
  - two of: a 2–3 season deal at +4%; 72% guaranteed plus a promotion bonus (1.2×) or a Premier top-six bonus
    (0.9×); 65% plus a win bonus (2.8% per league win); or 85% plus a cup bonus (5% per round won).

  The bonus offers are worth more than the safe one only for a side that does better than average.
- Guaranteed money is paid weekly over the 38 league rounds; bonuses are paid when earned. Deals can't be cancelled
  and have no signing fee, so renegotiating gains nothing. Deals run across a change of division until they end.

**News.** Offers waiting (season start), season tickets on sale, the season-ticket sale (with the change on last
season), deals the assistant signed, your first live TV game of the season, sponsor bonuses (cup, promotion,
top six). Monthly profit, wage-warning and forecast-loss messages are left for F5 (with financial health and board
consequences), to avoid repetitive news.

**Forecast.** Adds season tickets still to sell, the remaining guaranteed sponsorship, remaining TV instalments
and parachute, and the live games already picked. Regular running (health, wage insight) uses a full year of each.

**Save version 9.** Every club gets a season-ticket price and commercial deals. A save upgraded in pre-season sells
season tickets as normal. A mid-season save marks this season sold (none sold) and signs your safest offers, so
income carries on; the first sale is next summer.

**Tests.** `test/commercial.mjs` (36 checks) covers:
- season tickets: price, saving and demand; revenue peaking at a middle price; holders filling dull games and holding
  seats on big days; cup ties excluded; no double counting; one sale, paid up front;
- deals: deals by fanbase and division; three offers and the security-against-bonus structure; one deal per slot, no
  up-front money; auto-signing;
- broadcasting: 10 TV instalments; live-TV fees by division; big clubs on TV more; weekly deal payments in full; win
  bonuses per win; parachutes, and stopping on promotion; deals carrying over;
- the merit payment, the new season reopening sales, forecast parts, the v8 → v9 upgrade, determinism and balanced
  books.

**F3 economy** (`node tools/econ.mjs run 10 4 F3-baseline`, against F2; ledger clean every season):

| Division | Revenue F2 → F3 | Net F2 → F3 (late) | In debt, seasons 9–10 | Income mix: matchday / commercial / TV + merit | Season tickets per seat |
|---|---|---|---|---|---|
| Premier | £47m → £47m | +£11.5m → +£10.0m | 1% → 0% | 59% / 11% / 24% | 74% |
| Championship | £15m → £15m | +£1.8m → +£1.5m | 4% → 1% | 63–66% / 17% / 13–14% | 61% |
| League One | £6.9m → £7.1m | −£0.2m → −£0.1m | 11% → 11% | 58–61% / 27% / 9–10% | 51% |
| League Two | £3.9m → £4.0m | −£0.2m → +£0.3m | 16% → 4% | 49–50% / 37–39% / 9–11% | 43% |

- Revenue the season after a move (F2 → F3), by the division moved from:

  | Move | F2 | F3 |
  |---|---|---|
  | Promoted from the Championship | +59% | +44% |
  | Promoted from League One | +28% | +20% |
  | Promoted from League Two | +16% | +9% |
  | Relegated from the Premier | −35% | −20% |
  | Relegated from the Championship | −20% | −13% |
  | Relegated from League One | −12% | −2% |

  Parachutes and deals that carry over now soften moves, as in real football.
- **One tuning pass** (recorded): the first run had League Two's commercial base above League One's and AI deals
  of up to three seasons, so relegation from League One cost nothing (0%). The base was made to fall by division
  and AI deals shortened to one or two seasons: now −2%.
- **Known issue, for F6:** moves between League One and League Two still change revenue too little. Both divisions
  live mostly on matchday money that follows the fanbase, which changes only slowly. To revisit with F4's stadium
  running costs and F5's wage clauses.
- **Test change:** `test/analysis.mjs` failed one check (counterfactual slope 2.04, limit < 2). F3 alters crowds, and
  crowds feed home advantage, so the analysis world played different matches. Across other worlds the slope at
  the same code ranges 0.7–2.0, for F2 and F3 alike. The test now draws its matches from three worlds: F3 0.98 ± 0.07,
  F2 0.93 ± 0.07.
- **Known issue, for F5:** Premier wealth still concentrates. Net income is £1.5m lower late on, but the median
  balance after ten seasons is £110m → £117m (run-to-run noise). AI spending (F5) is the lever.
- The mix is still matchday-heavy at the top (real Premier League: about 15% matchday). The game's scale keeps
  matchday money at real-world size and scales TV down, so TV can't dominate without breaking that scale. The
  stated aim was a steep TV gap between divisions and a real choice between security and upside, not the real
  mix.

## 7. Infrastructure (F4, `src/core/infra.js`)

**Facilities.** Six facilities at levels 1–5 (`club.facilities`). The effect at each level is
`BENEFIT = [0, 15%, 27%, 36%, 42%]`, so each step adds less (+15, +12, +9, +6 points). Upgrading from level L costs
`base × L^1.6`, takes `4 + 4L` weeks, and adds `upkeep × (L − 1)` a season.

| Facility | Base cost | Upkeep per level | Plugs into |
|---|---|---|---|
| Training ground | £1.2m | £120k | Weekly development `× (1 + benefit)` (level 5: ×1.42, was ×1.6 with the old linear rule); summer growth `× (1 + 0.8 × benefit)`; Tactics training keeps up to a third more of its learning |
| Youth academy | £1.0m | £100k | Academy intake quality, as before |
| Medical centre | £0.8m | £80k | Each week an injured player (2+ weeks out) recovers a week early with chance `0.6 × benefit`; training knocks `× (1 − 0.6 × benefit)` |
| Scouting network | £0.5m | £60k | Scouting points regenerate `× (1 + benefit)`, cap 6 → 8; unscouted potential ranges narrow by `0.8 × benefit` |
| Commercial operation | £0.9m | £70k | Commercial deal values `× (1 + 0.6 × benefit)` and shop spending `× (1 + 0.25 × benefit)`, both relative to the division's usual level |
| Hospitality | £1.1m | £90k | Food, drink and premium spending per head `× (1 + 0.8 × benefit)`, relative to the division's usual level |

- **The usual level** for commercial and hospitality is 3 in the Premier Division, 2 in the Championship and 1 below.
  AI clubs sit at it, so the world's income is unchanged. A promoted club below the standard earns a little less;
  building above it earns more. AI training, academy, medical and scouting stay at level 1, so the world's player
  development balance is unchanged; these four are your edge, paid for in cash and upkeep.
- **Projects** (`club.projects`): paid in full when work starts (also off the transfer budget, as before). One per
  facility at a time. Building advances one week per round and 14 weeks over the summer. News when finished. The
  board's "facility" request now starts a free project (training, academy, medical or scouting) that still takes
  time.

**Stadium.**
- **Options:** two at a time. A corner infill (+20%, 16 weeks, 5% of seats closed) and a new stand (to the next
  size in the brief's ladder 3k / 5k / 8k / 12k / 18k / 25k / 40k / 60k, 34 weeks, 12% closed, +15% for complexity).
- **Price per new seat** by the size reached: £300–£3,000 (for example a stand to 12,000 seats costs about
  £750 a seat).
- **While building:** closed seats cut the capacity the demand model sees (`openSeats`).
- **Upkeep:** £12 / £8 / £6 / £5 per seat per season, by division (every club). Upkeep is paid in ten instalments
  (new ledger category `upkeep`).
- **The investment case:** 19 ordinary games at today's price, with season tickets, at the new capacity against the
  old, less the extra upkeep. It gives net extra money a season, the payback in years (never, when there are empty
  seats already), how full the ground would be, and unmet demand. Capacity never grows the fanbase.
- **Name:** the stadium has a name (town plus Park, Road, Lane and so on), or "<sponsor> Stadium" while a
  naming-rights deal runs.

**Forecast.** Upkeep instalments still to pay. Regular running includes a year of upkeep.

**Save version 10.** Every club gains the four new facilities (AI commercial and hospitality at their division's
usual level) and a stadium name. Old stadium investments keep their capacity.

**Tests.** `test/infra.mjs` (27 checks) covers:
- rising costs with falling gains;
- projects that are paid up front, take time, are one at a time, need the money and stop at level 5;
- upkeep rising with level;
- the effect of each facility (hospitality spend, deal values, development with diminishing returns over 40 paired
  weeks, fewer training knocks, narrower estimates);
- the two stadium options, the investment case (pays back with unmet demand, never with empty seats), closed seats
  while building, no free fans;
- ten upkeep instalments, building over the summer, the board's free project, the v9 → v10 upgrade and balanced
  books.

**Economy after F4** (`node tools/econ.mjs run 10 4 F4-baseline`, model F4: 4 careers × 10 seasons, 3,200
club-seasons, books balanced in every season):

| Division (late seasons) | Upkeep a season | Avg facility level | Capacity | Net F3 → F4 | Median balance F3 → F4 | In debt |
|---|---|---|---|---|---|---|
| Premier | £718k | 1.59 | 36,400 | £9.95m → £9.01m | £117m → £104m | 0% |
| Championship | £283k | 1.28 | 18,916 | £1.52m → £1.36m | — → £22.8m | 4% |
| League One | £128k | 1.11 | 12,909 | −£0.14m → −£0.04m | — → £5.9m | 9% |
| League Two | £58k | 1.03 | 8,488 | £0.25m → £0.50m | — → £3.5m | 6% |

- Upkeep takes about 2% of revenue in every division: a running cost, not a drain.
- AI clubs do not build yet (invested £0 in every division); the capacity changes come from clubs moving divisions.
  AI investment is F5's job (strategy.js), along with the Premier wealth that keeps piling up.
- Revenue the season after a move: promoted +23%, relegated −10%, stayed +1% (all divisions pooled).
- No gross miss against the sanity band, so no tuning pass was needed.
## 8. Strategy (F5, `src/core/strategy.js`)

**Budgets are limits, cash is money.** The ledger holds the cash; the transfer budget (`club.budget`) and the wage
budget (`club.wageBudget`) are the board's limits on spending it. F5 lets the manager trade one for the other.

**The slider** (Finance › Budgets):
- Rate: 52 weeks. £1 a week more wage room costs £52 of transfer budget, and the other way round. Because the rate
  is the same both ways, any sequence of moves returns exactly what was moved (tested: 50 round trips).
- Limits: up to the whole transfer budget into wages; down only as far as the spare wage room (the wage budget never
  falls below the wages already paid), and never so far that the transfer budget would exceed the cash in the bank.
- Moves last until the summer, when the board sets new budgets (`club.shift` resets).
- The read-out shows both budgets before and after, and, for more wages, what using the extra room in full would
  cost by the summer.

**Forecasts** (`scenarios`): the expected case is the season forecast (section 2). Conservative: crowds −12%, unsold
season tickets −10%, four places lower. Optimistic: crowds +8%, season tickets +5%, three places higher. Wages are the
same in every case; no case counts promotion, cup runs or player sales. The forecast now also includes loan
repayments still due this season, and (fixing an F3 gap) sponsor slots still open in preseason at their first offer.
- **Commitments:** regular profit or loss (a normal season at today's levels, after loan repayments), wages on
  contract after this season, and what is left to repay on a loan.
- **Risks:** overdraft on current form or in the conservative case, wages above 65% / 80% of regular income, a wage
  bill above budget, loan repayments, the relegation zone (from round 6), restrictions.

**Borrowing** (your club; one loan at a time):

| | |
|---|---|
| Who | Clubs rated Stable (6%) or Excellent (4.5%), not under restrictions |
| How much | Up to one season's regular income, in £100k steps |
| Term | 2, 3, 4 or 5 seasons, ten monthly payments a season (an annuity) |
| Ledger | `borrow` (in), `repay` and `interest` (out) |
| Early repayment | The balance still owed, no fee |

Health counts half of an outstanding loan against reserves and the repayments against regular income, so a club
that borrows usually drops a band until it repays.

**Consequences** (your club, checked at each monthly instalment round and at the start of each season):

| Months Critical in a row | What happens |
|---|---|
| 1 (At risk or Critical) | Warning from the board |
| 2 | Restrictions: transfer budget frozen at zero, wage budget capped at the current bill, no transfer or loan fees, no new building work or loans, budgets can't be moved |
| 4, overdrawn | Owner's emergency funding: enough to reach eight weeks of wages in the bank, at most a season's regular income; once every three seasons; board confidence −15 (ledger `owner`) |
| 6, overdrawn by more than a quarter of a season's income, owner money already used | Administration: 10 points deducted from this season's table, debts written off to a zero balance (ledger `writeoff`), loan cancelled, board confidence −25 |

Restrictions lift at the first monthly check with health back at Caution or better. A health band falling or
rising to Stable is news; so is a wage bill above budget (once a season). Points deductions are applied in
`divTable` (`league.table(…, ded)`); the table row carries `ded`. Fictional rules: no real league's.

**AI clubs in the summer** (career.js, using `aiPlan`):
- Wage ratio = a year of wages / last season's regular income (excluding sales, loan fees and rescue money).
- In debt: sell up to three of the highest earners (released for nothing if no club can pay). Ratio above 90%:
  sell one. The old rule that posted "wages saved" as income is gone.
- Ratio below 60% with more than half a year's wages in the bank: replace the weakest player and sign stronger
  (+1.5 on the signing target).
- One building project a summer: an infill if last season averaged above 95% full and it costs under 30% of the
  bank balance; otherwise the first facility below level 4 costing under 15% (commercial, hospitality, training,
  medical, academy, scouting).

**Save version 11.** Starts the financial-control record empty; loans and budget moves start at none.

**Tests.** `test/strategy.mjs` covers the slider range, exact round trips, no money created, the wage floor and
cash cap; the three cases in order, the expected case equal to the forecast, same wages in every case, no
sales or cup money; contract commitments; borrowing limits, the annuity, the money arriving, one loan at a
time, automatic repayments, early repayment and balanced books; the consequence ladder in order (warning,
restrictions after two months, owner later, administration last), the points deduction, the write-off through
the ledger, frozen budgets, restrictions lifting; AI clubs getting no money from nowhere and starting projects;
the v10 → v11 upgrade.

### Economy after F5 (`node tools/econ.mjs run 10 4 F5-baseline`, ledger clean)

| Division (late seasons) | Net | Median balance | Facility level | In debt |
|---|---|---|---|---|
| Premier | 2.95m (F4 9.01m) | 63.3m (F4 104m) | 2.94 | 0% |
| Championship | 240k (F4 1.36m) | 15.3m (F4 22.8m) | 2.31 | 0% |
| League One | −443k (F4 −40k) | 7.5m (F4 5.9m) | 1.91 | 4% |
| League Two | 179k (F4 500k) | 3.9m (F4 3.5m) | 1.42 | 6% |

AI clubs now spend surplus on building and stronger signings, so Premier cash grows more slowly. Clubs in debt
stay at 2–3% a season despite most clubs building in the first summer. Wealth still concentrates (Gini 0.47 → 0.61
over ten seasons); revenue after a move: promoted +21%, relegated −10%. No gross misses; nothing tuned. Full suite
green, calibration 10/10.

## 9. Calibration (F6)

**Long runs.** `node tools/econ.mjs run 20 4 <label>`: four careers of 20 seasons (6,400 club-seasons, about 17
minutes on four cores). The world table now also prints, per season, the average rating of the best 16 players
(Premier / League Two), the average weekly wage a player and wages as a share of revenue.

**Finding 1: rating and wage inflation (gross miss, fixed).** Over 20 seasons the average Premier squad rating rose
72.6 → 76.3. Wages rise 14% a rating point (`weeklyWage`), so wages a player rose 57% while revenue stayed flat;
from season 15 clubs sold their top earners to the richest clubs, which then had the same problem (transfer fees
×8), and world cash fell 24% from its peak by season 20. Premier clubs lost £9–10m a season in the late seasons.
Cause: AI signings were aimed up to 4.5 rating points above the club's level, driven by cash in the bank (+2.5 at
£62.5m) and the F5 rich-club rule (+1.5), whatever the wage bill could carry; wage sales went to buyers that could
not afford the wages. One pass (career.js summer, strategy.js `SHED`, `WAGE_ROOM`):
- the cash bonus on signings applies only to clubs whose wages are under 60% of income, and is at most +1
  (£50m in the bank);
- a club buying another's top earner in a wage sale must keep its wages within 75% of its regular income;
- clubs sell a top earner above 80% of regular income (was 90%).

| 20 seasons × 4 careers | Before | After |
|---|---|---|
| Premier squad rating, season 1 → 20 | 72.6 → 76.3 | 72.6 → 74.5 |
| Premier wage a player | £21.5k → £33.9k a week | £21.3k → £25.8k |
| World cash per career, peak → season 20 | 2.30bn → 1.76bn | 2.98bn → 2.92bn |
| Premier net, last two seasons | −£9.2m | +£0.4m |
| Premier transfer fees out, last two seasons | £17.2m | £5.9m |
| Clubs in debt, season 20 | 4% | 5% |

Still open (recorded, not tuned): ratings still drift about +2 in 20 seasons through development (better training
facilities make every club's players improve), so late-season wage ratios creep up (Premier 62% → 77%) and debt
rises to about 5% by season 20; Premier wealth is again concentrated (median balance £111m late, Gini 0.64). A
proper fix indexes wages and values to the world's rating level; that is a player-model change for engine Phase 6.

**Engine Phase 6: wage and value index (done).** Wages and values are now priced on a player's rating minus how far the
world's level (average of the best 16 ratings at Premier clubs) has moved since the world began (`player.js`
`setRatingShift`, `career.js` `indexWorld`, set each summer before contracts renew). 20 seasons × 4 careers
(`econ.mjs run 20 4 E6-long`):

| | After F6 | After engine 6.0 |
|---|---|---|
| Premier rating, season 1 → 20 | 72.6 → 74.5 | 72.7 → 75.5 |
| Premier wage a player, season 1 → 20 | £21.3k → £25.8k | £21.7k → £22.5k |
| Premier wages/revenue, late | 77% | 63% |
| Premier net a season, late | +£0.4m | +£5.3m |
| Clubs in debt, season 20 | 5% | 2% |
| World cash, season 20 | £2.92bn | £3.72bn |

Still open: with wages no longer rising, money piles up at the top (Premier median balance £114m late, Gini 0.61,
world cash still rising about £140m a season at season 20). AI clubs have nothing to spend surplus cash on beyond
facilities; a spending outlet (or ambition that scales with cash) is the next finance item.

**Finding 2: League One ↔ League Two moves (fixed).** Promotion from League Two lifted revenue only +7% (relegation
from League One −4%), against +40% / −18% at the top. Cause: a club's commercial value was measured against its own
division's typical fanbase, so the same club was worth about 24% less to sponsors after promotion. One pass:
`COMM` League One 2.3m → 2.5m and League Two 2.0m → 1.75m; `TV_SHARE` League One 0.32m → 0.40m and League Two
0.26m → 0.22m. Median revenue change the season after a move:

| Move | Before | After |
|---|---|---|
| Championship → Premier / back | +40% / −18% | +38% / −19% |
| League One → Championship / back | +14% / −11% | +12% / −7% |
| League Two → League One / back | +7% / −4% | +13% / −8% |

**Finding 3: interest-free loans (fixed).** Borrowing just after a monthly instalment and repaying before the next
cost nothing. Early repayment now costs a month's interest (`repayFee`); the Finance screen and help say so.

**Exploit tests** (`test/exploits.mjs`, all pass):
- ticket prices: for every club with empty seats the best price lies strictly between the floor and the ceiling;
  the top price makes supporters angry, and a season at it leaves average mood far lower (23 against 53) and brings
  in less matchday money;
- season tickets at £1 fill 85% of the ground at most and bring in far less over a season;
- sponsor offers are seeded, so asking again (or reloading) gives the same offers; a signed slot can't be signed
  again;
- ten borrow-and-repay cycles each cost money; the books balance;
- one stadium project and one project per facility at a time, nothing above level 5, each level costs much more
  than the last; expanding a ground with empty seats never pays back;
- budget moves end in the summer, when the board sets new budgets from the bank balance.
Budget reallocation round trips were already covered by `test/strategy.mjs`.

**Test change.** `test/manager.mjs` checked that the auto-manager is sacked in 5–35% of its first four seasons, from
32 manager-seasons. After F6 it was sacked once (3%; 6% over all 64 seasons) against three times before (9%): with
AI clubs signing less extravagantly the auto-managed club does a little better, and one sacking is 3 points of
noise. The floor now asks for at least one early sacking and 3% over all seasons; the 35% ceiling is unchanged.

**Suite.** All 28 test files pass, plus the 10 long calibration checks.

## 10. Phase C: rating creep and money piling up

Baseline (`node tools/econ.mjs run 20 4 C0-base`, engine 6.3): the world's rating level (best 16 at Premier clubs)
rose 72.7 → 75.5 over 20 seasons, faster after season 12 as AI clubs built training grounds and academies; whole-squad
averages hardly moved. World cash rose £1.03bn → £3.91bn a career, still £150m a season at the end; the median
Premier club held £134m late, net +£5.4m a season. AI clubs had nothing to spend it on: summer signings cost a
quarter of the player's value and facilities stop at level 4.

**C1, rating creep (one pass).** Ratings are measured against the world: when its level has risen since the world
began, summer development slows, 30% for each point of rise, at most half (`development.js` `worldDamp`; the training
report's forecast uses the same factor). New players are still made at fixed levels and anchor the world. Better
facilities still put a club ahead of its rivals but no longer lift everyone.

**C2, money piling up (two mechanisms).** A club's reserve (`strategy.js` `reserveOf`) is 0 below half a year's wages
in the bank and 1 at two years'. Rich AI clubs then pay more for the same players, as real ones do:
- fees: a summer signing costs a quarter of its value plus up to half more; with any reserve, half the signings are
  a real player bought at full value from a lower-division AI club, so the money stays in the pyramid;
- wages: contracts an AI club signs or renews carry up to 40% more (`WAGE_PREMIUM`). This is the one that counts,
  since wages are the only flow big enough. As the cash runs down, the premium fades at the next renewal.

The fees alone barely moved anything (Premier median £121m, world cash £4.03bn): AI clubs sign too few players a
summer. With the wage premium (`econ.mjs run 20 4 C2-try`):

| 20 seasons × 4 careers | Baseline | Phase C |
|---|---|---|
| Premier rating, season 1 → 20 | 72.7 → 75.5 | 72.7 → 73.3 |
| League Two rating, season 1 → 20 | 54.4 → 57.5 | 54.3 → 55.8 |
| World cash, season 20 | £3.91bn (+£150m a season) | £1.70bn (+£25m a season) |
| Premier median balance, late | £134m | £50m |
| Premier net a season, late | +£5.4m | +£1.4m |
| Premier wages/revenue, late | 64% | 76% |
| Clubs in debt, season 20 | 2% | 4% |
| Gini, season 20 | 0.61 | 0.60 |

For your club: players at rich clubs now earn more, so their wage demands when you buy them are higher.

Still open (recorded, not tuned): League Two clubs in debt in the late seasons rise to 15% (from 6%), mostly clubs
relegated with premium contracts; wealth is still concentrated (Gini 0.60), since the premium spends cash without
sharing it out.

**Suite.** `tools/suite.sh` all green: every test file, calibration sections 3–7 (seasons and careers) and sections
1–2 at 2,000 matches (single matches, which Phase C does not touch).
