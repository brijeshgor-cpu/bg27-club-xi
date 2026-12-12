# BG27 Club XI match engine: audit and baseline (Phase 1)

Engine version **1.0** (`ENGINE_VERSION` in `src/core/engine.js`). Bump it with any change meant to move results.

## How to reproduce every number here

| Command | What it does | Time (4 cores) |
|---|---|---|
| `node tools/benchmarks.mjs <csv dir> > data/benchmarks.json` | real English football targets from football-data.co.uk | seconds |
| `node tools/diag.mjs baseline 2500` | 10,000 AI-vs-AI matches, per division, against the real targets | ~1 min |
| `node tools/diag.mjs seasons 16` | 16 careers × one full season: tables, spread, streaks | ~3 min |
| `node tools/diag.mjs fairness 12000` | mirror matches, home advantage, after-scoring, timing | ~5 min |
| `node tools/diag.mjs experiments 1500` | 9 paired-seed decision experiments | ~3 min |
| `node tools/diag.mjs trace <seed>` | one match, every shot with the factors behind it | instant |

Outputs go to `diag-out/` (JSON and CSV, not committed). All runs use fixed seeds and are reproducible.
Developer only: nothing in `tools/` is reachable from the game.

Real targets: `data/benchmarks.json`, from 12,240 matches in the Premier League, Championship, League One and League Two:
2018/19 and 2021/22 to 2024/25. The two COVID-affected seasons are left out. The game's four divisions are compared
with these four.

## 1. How the engine works (what to keep)

| Question | Answer |
|---|---|
| How results are generated | **Ball by ball** (`sim.js`). Every touch is chosen from where the 22 players are, using expected value: carry, pass, through ball, cross, dribble, shot. Tackles, interceptions, fouls, offsides, set pieces, clearances and loose balls follow on. A goal is a shot that the dice turn into a goal. The score is the count of goal events. |
| Are scorelines decided first? | **No.** There is no target score, no script and no outcome-first step. `test/calibrate.mjs` and `tools/diag.mjs` check in every match that goals, shots and on-target counts equal the shot events: **0 inconsistencies in 10,000 matches**. |
| Phase-based possessions | **Yes.** Possession is gained, built up, progressed and ends in a chance, a loss or a restart. Positioning comes from formation slots, mentality, pressing, width and player runs (`target()`), with marking and pressers. |
| Player attributes | Five outfield attributes (att, def, pas, pac, sta) plus gk. Each touch reads the relevant one: passing for pass accuracy, defending for interceptions and tackles, pace for speed and through-ball races, att for finishing. |
| Team strength | **Not used in the simulation.** `teamRatings()` feeds only projections: the assistant, AI team selection and the "proj" figures. Nothing is double-counted there. |
| Tactics | They change behaviour, not dice. Shape height and width, how many players press, transition urgency, pass preferences by style, cross frequency by width, and runs. No tactic adds a scoring bonus. |
| Chance quality and finishing | **Separate.** xG comes from the shot location (distance and angle) and the defenders in the way. P(goal) = xG × (finisher ÷ keeper)^0.9, bounded to 0.6–1.5. Displayed xG is the reference-player value. |
| Fitness, morale, form | One multiplier, `conditionMult` (fitness 0.6–1.0, morale ±3–4%, form ±2%), applied once per attribute. Form on the day is N(0, 4.5%) per player from a separate random stream. |
| AI managers | `chooseSetup` picks a formation and tactics from projected xG against the opponent, plus a persistent club bias (attack, defend, press) and a preferred formation. `inMatchPolicy` changes tactics by score and minute and substitutes tired or booked players. It uses only the present state. |
| Randomness | Seeded PRNG per match (`rng.js`). Highlights, animation, speed and display never touch it: `test/engine-equiv.mjs`, `live.mjs` and `highlights.mjs` all show identical results. |
| Mid-match changes | They apply from the next five-minute phase. The engine is ahead of the display by at most one phase, so nothing the user decides can rewrite what has already been shown. |

## 2. Scripting and fairness checks (none found)

| Check | Result | Verdict |
|---|---|---|
| Identical clubs, neutral ground (12,000 matches) | first side 34.0% ±0.8, second 34.2% ±0.8, GD +0.01 ±0.03 | symmetric |
| Identical clubs, both with manual subs | 35.5% vs 35.9%, GD −0.01 ±0.03 | symmetric |
| Code search for user-specific logic in the simulation | none. The only difference between a user side and an AI side is the automation flags | no hidden advantage |
| Conceding within 5 minutes of scoring | 6.2% vs 7.7% for any 5-minute window | not inflated |
| Conceding within 5 minutes of an AI tactical change | 8.0% | about the base rate |
| Winning runs vs the same results shuffled (16 seasons) | 3.7–4.0 vs 3.4–3.7 | slightly longer, likely fixture strength and fitness |
| Game-to-game result autocorrelation | +0.008 to +0.017 (±0.02) | no momentum or rubber-banding detectable |
| Clear underdogs losing by 4+ (gap ≥ 6) | 7–17% | not protected |
| Display independence | 600/600 identical with highlights, speed and record on or off | yes |

## 3. Baseline against real football (10,000 matches)

| Metric | Engine (range over divisions) | Real (range over divisions) | Verdict |
|---|---|---|---|
| Goals per match | 2.60–3.00 | 2.55–2.94 | right level, **wrong order**: PL lowest in the engine, highest in reality |
| Home / draw / away | 44–46% / 25–27% / 29–31% | 43–45% / 22–27% / 30–33% | good |
| 0–0 | 8–10% | 5–8% | a bit high in the PL and Championship |
| Both teams score | 46–55% | 51–54% | low in the PL and Championship |
| Shots per team | 14.0–15.4 | 11.7–13.0 | **about 20% high** |
| On target per team | 5.1–5.7 | 4.0–4.5 | **about 30% high**. On-target probability ignores chance quality |
| Corners per match | 9.0–9.8 | 9.9–10.4 | slightly low |
| Fouls per match | 11.3–12.6 | 21.3–22.9 | **half** |
| Yellow cards per match | 1.5–1.6 | 3.5–3.7 | **less than half** |
| Red cards per match | 0.06–0.07 | 0.12–0.15 | **half** |
| First-half share of goals | 50–52% | 44–45% | **flat**: no second-half rise |
| Possession spread (sd) | 4.5–5 points | about 10 points (published data) | **too uniform** |
| Penalties per match | 0.14–0.17 | about 0.25–0.3 (published data) | low |
| Set-piece share of goals | 15% | 25–30% including penalties (published data) | low |
| Points-per-game spread in a league | PL 0.54, EFL 0.46–0.49 | PL 0.50, EFL 0.29–0.39 | **EFL far too predictable**. Bottom clubs average 0.42–0.49 ppg vs 0.70–0.79 |
| Top shooter's share of team shots | 57% | about 25–30% (typical) | **far too concentrated**. Strikers take 60% of shots, midfielders 9% |

## 4. Decision experiments (paired seeds, 1,500 pairs each, ±95% CI)

| Decision | Points change | Mechanism seen | Assessment |
|---|---|---|---|
| Fit XI (100) vs tired XI (72) | **+0.69** ±0.08 | xG +0.64, xG against −0.54 | **too strong**: one global fitness multiplier on every attribute |
| Natural positions vs rotated out of position | +0.91 ±0.07 | xG +0.81, pass accuracy +4.8 pts | right direction (an extreme test) |
| Keeper +15 vs −15 | +0.18 ±0.06 | goals − xG against −0.14 | right mechanism, **but also +0.17 on your own finishing** (see 5.1) |
| Finishers +15 vs −15 attack | +0.12 ±0.09 | goals − xG +0.15, xG +0.10 | right direction, modest |
| High vs low press | +0.04 (n.s.) | ball wins +9, xG +0.37 **and** against +0.37, fitness −6.9 | good: a trade-off, not a bonus |
| Their full-backs tired (60) | +0.05 (n.s.) | xG from wide +0.05 | **weak**: no explicit 1-v-1 battle |
| Substitutions vs none | +0.03 (n.s.) | end fitness +4.4 | **weak**: AI subs are cautious and late |
| Squad +5 vs −5 on every attribute | +1.07 ±0.08 | xG +0.80, against −0.95 | strong but plausible |
| Home vs away | +0.37 ±0.09 | xG +0.32, against −0.34 | close to the real home/away gap |

## 5. Problems found, by priority

1. **Cross-contamination by `levelNorm()`.** Each match rescales attributes and keepers by the average of *both*
   teams. Improving your keeper therefore lowers the opposition keeper's effective rating; the keeper experiment shows
   +0.17 on your own goals − xG. The same scaling also stretches lower-division gaps by up to 1.33×. That explains
   why EFL leagues are too predictable, and why goals don't rise with quality (the PL is the lowest-scoring division).
   This is a model choice, not scripting, but it breaks the principle that each factor has one clear effect.
2. **Shot distribution.** The striker takes most shots: top shooter 57% of team shots, midfielders 9%. Shots and shots
   on target are too high, and on-target probability (about 30.5%) ignores chance quality.
3. **Fitness is one global multiplier** (0.6 + 0.4 × fitness on every attribute). A 72-fitness XI loses 0.69 ppg.
   It doesn't act on specific actions such as recovery runs, pressing intensity or concentration.
4. **No second-half goal rise**: goals are flat across 15-minute periods. Real football scores about 55% after half-time.
   This should emerge from fatigue and game state (risk-taking when behind), not be forced.
5. **Discipline is under-produced**: fouls, yellows and reds at about half of real levels. There are no referees,
   no temperament and no aggression.
6. **Possession is too uniform** (sd 5 vs about 10): style and quality barely move it.
7. **Missing systems** in the spec: individual 1-v-1 battles as explicit contests, aerial and heading ability (currently
   att/def/pac), mental attributes and hidden characteristics, tactical familiarity and chemistry, distinct AI manager
   profiles, referees, contact-based injuries (they are currently rolled per five minutes from fitness and pressing),
   crowd and attendance (home advantage is a flat 1.6%), and saving a match in progress.
8. Penalties and set-piece goals are under-produced. Penalty shoot-outs in play-offs are a coin flip
   (`processRound`), not simulated.

## 6. Double-counting review

| Factor | Where it acts | Double-counted? |
|---|---|---|
| Player quality | per-touch attributes only | no (team ratings are projection-only) |
| Fitness | `conditionMult` on every attribute; AI subs read it | no, but too blunt (5.3) |
| Morale and form | both in `conditionMult`, both driven by results (morale ±4 per result, form from ratings) | **overlap**: both respond to the same results. Small (≤ 5% combined) and no streak effect detected |
| Home advantage | `HOME_K` 1.6% on home players' attributes and keeper only | no |
| Keeper | his rating, **and** through `levelNorm` the other keeper's | **yes** (5.1) |
| Defensive pressure | lowers xG, then raises block probability for the same blockers | consistent, not double: blocks only happen to shots that missed |
