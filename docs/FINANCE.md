# Club finances

The finance system is built in six phases (F1–F6), in the order agreed in the finance brief:

| Phase | Contents | Status |
|---|---|---|
| F1 Foundations | Season calendar, ledger, finance engine, Finance screen (Overview), history and records, diagnostics tool and baseline, save migration | **Done** |
| F2 Matchday | Rivals, attendance demand model for all clubs, ticket pricing, secondary matchday revenue, supporter satisfaction, fanbase, real attendance feeding the crowd effect | Next |
| F3 Commercial | Season tickets, sponsorship offers, commercial deals, broadcasting, finance news | |
| F4 Infrastructure | Stadium expansion with build times; training, academy, medical, scouting, commercial and hospitality facilities | |
| F5 Strategy | Transfer/wage budget slider, forecasts with scenarios, financial health consequences, AI financial decisions, borrowing | |
| F6 Calibration | 10–20-season multi-career runs, exploit tests, then engine Phase 6 on the finished game | |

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
- **Infrastructure:** capacity, average crowd, full houses, facility levels and the existing investments.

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
