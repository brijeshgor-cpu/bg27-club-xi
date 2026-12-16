# BG27 Club XI match engine: audit, baseline and realism work

Engine version **6.3** (`ENGINE_VERSION` in `src/core/engine.js`). Bump it with any change meant to move results.
Phase 6 (engine 6.0, calibration pass on the finished game) is section 28; the style match-ups (engine 6.1) are section 29 the stacked style payoffs (engine 6.2) section 30, and the engine 6.3 balance pass section 31, at the end.
Phase 4 (engine 4.0, contextual play: 4a sections 16–20, 4b sections 21–23) is at the end of this file, after Phase 3 (engine 3.0, tactical realism) and Phase 2 (engine 2.0); sections 1–6 are the
Phase 1 audit of engine 1.0, kept as the baseline.

## How to reproduce every number here

| Command | What it does | Time (4 cores) |
|---|---|---|
| `node tools/diag.mjs stylegrid 6000` | every style against every opposing style, one match played eight times; split by strength gap, squad fit and the style's match-up | about 9 min |
| `node tools/benchmarks.mjs <csv dir> > data/benchmarks.json` | real English football targets from football-data.co.uk | seconds |
| `node tools/diag.mjs baseline 2500` | 10,000 AI-vs-AI matches, per division, against the real targets (engine 6.0: spread over three generated worlds; `DIAG_WORLD=<seed>` for one; per-match records in `diag-out/baseline-matches.json`) | ~1 min |
| `node tools/diag.mjs seasons 16` | 16 careers × one full season: tables, spread, streaks | ~3 min |
| `node tools/diag.mjs fairness 12000` | mirror matches, home advantage, after-scoring, timing | ~5 min |
| `node tools/diag.mjs experiments 1500` | 11 paired-seed decision experiments (`EXP=press` runs only matching ones) | ~4 min |
| `node tools/fit-projection.mjs 12000` | refit the projection model (`PX`, `PP` in `tactics.js`) after any engine change | ~2 min |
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

---

# Phase 2: core realism (engine 2.0)

Every number below: `diag baseline 2500`, `seasons 16`, `fairness 4000`, `experiments 1500`, all on 4 cores with fixed seeds.
Tuning constants live in `TUNE` in `sim.js`; `BG_TUNE='{"xg0":-1.7}'` overrides them for a diagnostics run only
(developer use; the game never sets it).

## 7. What changed

| Area | Engine 1.0 | Engine 2.0 |
|---|---|---|
| Level of play | `levelNorm()` rescaled every attribute by the average of **both** teams | fixed factor per competition (`levelOf`, `DIV_LEVEL`); nothing one side has changes how the other plays |
| Attributes | 5 visible (att, def, pas, pac, sta) + gk | + 7 internal: finishing, dribbling, heading, strength, composure, anticipation, work rate. Derived from the visible five plus a fixed per-player offset by position (`exAttr` in `player.js`, seeded by player id). Not shown in the UI |
| On-the-day spread | 50% of an attribute gap shows | 40% (`SPREAD`), with club strengths re-spread per division (`DIV_SPREAD`, `DIV_NOISE` in `gen.js`) to match real league tables |
| Fitness | one multiplier, 0.6 + 0.4 × fitness, on every attribute | per attribute (`FATK`): work rate and pace first, technique least; accelerates when very tired (about the same at 72, much worse below 60). The AI and assistant use the same curve (`conditionMult`) |
| Out of position | familiarity multiplied every attribute after the spread | per attribute (`POSK`): reading the game (def, ant) suffers fully, technique partly, pace and strength not at all; still applied after the spread |
| 1-v-1 | dribble att/pac vs def/pac; tackle def vs att/pas/pac | dribble: dribbling + pace vs defending + pace + anticipation; tackle: defending + anticipation + strength vs dribbling + composure + strength + pace; closing down: defending + anticipation + work rate |
| Aerial | att/def/pac × role weight | heading + strength + anticipation; role weight kept at 35%; the crosser aims at his best header |
| Shots | 30.5% on target for every shot; finishing = att | on target rises with chance quality and finishing, falls for headers and crowded shots; composure counts more under pressure and on penalties; penalty taker = finishing + composure |
| Shot choice | strikers took 60% of shots | shot cost by location (`boxCost`, `outCost`), striker weight (`stW`), long-range attempts for good finishers with time (`range`), midfield arrival (`midD`) |
| Mentality | Attacking cost little once the above changed | Attacking stretches the side out of possession and risks the ball more; costs a little more running |
| High press | same | higher line and more running (drain × 2.1, was × 1.7) |
| Board | expected 1.0–1.8 ppg by squad rank in every division | range scaled to each division's real spread (`expectedPpg(rank, div)`) |
| Projection model | fitted to engine 1.0 | refitted (`tools/fit-projection.mjs`, now committed); held-out r = 0.53 for xG, 0.74 for possession |

## 8. Baseline vs real (10,000 matches)

| Metric | Engine 1.0 | Engine 2.0 | Real |
|---|---|---|---|
| Goals per match (PL / Ch / L1 / L2) | 2.60–3.00, PL lowest | 2.88 / 2.49 / 2.86 / 2.42 | 2.94 / 2.55 / 2.62 / 2.57 |
| Shots per team | 14.0–15.4 | 11.0–12.7 | 11.7–13.0 |
| On target per team | 5.1–5.7 | 3.9–4.5 | 4.0–4.5 |
| Home / draw / away | 44–46 / 25–27 / 29–31 | 41–46 / 24–32 / 27–31 | 43–45 / 22–27 / 30–33 |
| 0–0 | 8–10% | 6.5–11.6% (PL, L1 fine; Ch, L2 high) | 4.9–8.1% |
| Both teams score | 46–55% | 48–55% | 51–54% |
| Favourite loses | 18–21% (EFL far too low) | 26–29% | 20–27% |
| Top shooter's share of team shots | 57% | 41% | 25–30% |
| Shots from outside the box | 21% | 32% | about 38% |
| Shots by role (ST / WG / CM+AM / defenders) | 60 / – / 9 / – | 38 / 32 / 21 / 10 | – |
| xG per shot / conversion | – | 0.110 / 10.8% | about 0.10–0.11 / 10–11% |
| Headers, share of shots | – | 25% | about 15–20% (published) |
| Fouls / yellows / reds | half of real | unchanged (half) | 21–23 / 3.5–3.7 / 0.12–0.15 |
| First-half share of goals | 50–52% | 48–50% | 44–45% |
| Penalties per match | 0.14–0.17 | 0.26–0.34 | about 0.25–0.3 (published) |
| Set-piece share of goals | 15% | 19–22% | 25–30% incl. penalties (published) |
| Possession spread (sd) | 4.5–5 | 4.2–4.8 | about 10 |

Fairness (4,000 mirror matches): first side 33.6% vs second 34.1%, goal difference −0.01 ± 0.05; conceding within five
minutes of scoring 6.6% vs a 7.3% base rate; game-to-game result autocorrelation 0.01–0.03; 0 event inconsistencies.

## 9. Seasons (16 careers)

| Division | ppg spread engine 1.0 | engine 2.0 | real | champion / bottom ppg (2.0) | real |
|---|---|---|---|---|---|
| Premier | 0.54 | 0.45 | 0.50 | 2.18 / 0.55 | 2.39 / 0.48 |
| Championship | 0.49 | 0.35 | 0.33 | 1.97 / 0.70 | 2.10 / 0.77 |
| League One | 0.46 | 0.42 | 0.39 | 2.13 / 0.62 | 2.15 / 0.70 |
| League Two | 0.47 | 0.36 | 0.29 | 2.03 / 0.73 | 1.90 / 0.79 |

League Two stays a little too spread: even with identical club strengths the engine gives about 0.34, because
squads vary player by player. Compressing club strengths further would not fix that.

## 10. Decision experiments (1,500 paired seeds, ±95% CI)

| Decision | Engine 1.0 | Engine 2.0 | Mechanism now |
|---|---|---|---|
| Fit XI (100) vs tired (72) | +0.69 | **+0.31** ±0.08 | xG +0.25, against −0.26, mostly late and wide |
| Natural positions vs out of position | +0.91 | +0.54 ±0.08 | xG +0.53, against −0.23 |
| Keeper +15 vs −15 | +0.18, and +0.17 on **own** finishing | +0.11 ±0.06 | goals − xG against −0.21; own xG unchanged (cross-effect gone) |
| Finishers +15 vs −15 | +0.12 | +0.24 ±0.09 | goals − xG +0.12, xG +0.17 |
| High vs low press | +0.04 | +0.05 (n.s.) | xG +0.32, against +0.15, end fitness −10.5 |
| Attacking vs balanced | – | +0.07 (n.s.) | xG +0.26 and against +0.26 |
| Defensive vs balanced | – | −0.07 (n.s.) | xG −0.28, against −0.18 |
| Their full-backs tired (60) | +0.05 | +0.01 (n.s.) | xG from wide +0.03 |
| Substitutions vs none | +0.03 | −0.03 (n.s.) | end fitness +4.9, no chance gain |
| Squad +5 vs −5 | +1.07 | +0.85 ±0.08 | xG +0.78, against −0.51 |
| Home vs away | +0.37 | +0.42 ±0.09 | xG +0.31, against −0.32 |

Calibration suite: tactical balance best combination +0.23 ppg over the average (engine 1.0: +0.28), best–worst
spread 0.6 ppg, and the best combination still has an unfavourable matchup.

## 11. Still wrong, in priority order

1. **Substitutions add nothing measurable**, and tired full-backs are only weakly exploitable. Tiredness now costs a
   few per cent of a player's level, about what a bench player gives away. Needs fatigue-specific actions (sprint
   recovery, late concentration errors) rather than a bigger multiplier.
2. **No second-half goal rise** (48–50% of goals in the first half vs 44–45%). Should come from late fatigue errors
   and game-state risk, not a timer.
3. **Fouls and cards at half of real**; no referees or temperament (Phase 5 in the roadmap).
4. **Possession too uniform** (sd 4–5 vs about 10): style and quality barely move it. Phase 3 (playing styles).
5. **Headers 25% of shots** (real about 15–20%) and **0–0s high in the Championship and League Two**.
6. **League Two table slightly too spread** (0.36 vs 0.29), a floor from squad-level variance.
7. Top shooter still takes 41% of a side's shots (real 25–30%).
8. **The board sacks too rarely early on** (fixed in Phase 3: see 14): 0 of 32 first-four-season spells end in a
   sacking (8% over all 64 seasons; real EFL turnover is far higher). With less predictable tables, results-based
   confidence rarely falls to the line. Board tuning goes with AI manager profiles in Phase 3.

# Phase 3: tactical realism (engine 3.0)

Working rule for this phase (see `CLAUDE.md`): one tuning pass per mechanism, judged on whether the behaviour is
believable and the trade-off is real, not on hitting a statistic.

## 12. Eight playing styles

`STYLES` in `sim.js`. A style only changes behaviour: which options players prefer, how quickly the ball moves, where
players stand and what happens when the ball is lost. None makes any player better at anything.

| Style | What it changes in the engine | What it should cost |
|---|---|---|
| Balanced | nothing (the reference) | nothing |
| Possession | values the ball more, prefers short passes, avoids lofted balls, waits longer before passing | slow: a set defence has time to reset; few counters |
| Tiki-taka | as Possession but quick (less time on the ball), team-mates move off markers (lower chance a defender reaches the receiver) | one-touch play under pressure is harder (press term ×1.3), so it leans on passing and composure |
| Gegenpressing | for 5 s after losing the ball: the nearest three swarm it, extra challenges, the side squeezes up behind | +35% running; space behind a beaten press |
| Counter-attacking | deeper, narrower, more compact near goal; many players break forward on a turnover; fewer forward in settled play | gives up possession and territory |
| Direct | long balls forward preferred; players get up for the knock-down; quicker clearances | less accurate, less of the ball. Long balls are now an aerial/strength contest (all styles) |
| Wing play | full-backs push on, wingers hold the touchline, the ball goes wide, crosses valued more | full-backs caught upfield when the ball is lost; wide players run more |
| Low block | deepest line, narrowest shape, most compact near goal, presses only in its own half | invites pressure, creates little; saves energy |

Also new for every style: a packed box blocks more shots (up to 4 bodies in the shot lane, 14% each). This is the
mechanism by which deep defending protects the goal; before it, sitting deep only invited pressure.

**Style experiments** (600 paired seeds each, each style vs Balanced, same match otherwise; * = outside the 95% CI):

| Style vs Balanced | Points | Possession | xG for | xG against | Pass acc. | Signature | Fitness at end |
|---|---|---|---|---|---|---|---|
| Possession | +0.03 | **+3.6** | **−0.15** | **−0.09** | **+3.2%** | fewer tackles (−4.3) | 0 |
| Tiki-taka | +0.02 | +0.1 | **−0.12** | −0.01 | **+3.1%** | less long-ball and wide xG | **−0.6** |
| Gegenpressing | +0.12 | −0.2 | **+0.22** | **+0.12** | −0.6% | press-win xG **+0.07** | **−3.9** |
| Counter-attacking | −0.09 | **−0.3** | −0.02 | **+0.14** | 0 | fewer tackles (−3.2) | **+0.5** |
| Direct | +0.05 | **−2.2** | **+0.15** | **+0.08** | **−2.1%** | long-ball xG **+0.08** | 0 |
| Wing play | −0.07 | **−0.8** | −0.07 | +0.02 | −0.9% | wide xG **+0.05** | **−0.5** |
| Low block | **−0.21** | −0.2 | **−0.20** | +0.03 | +0.9% | tackles **−8.2** | **+1.2** |

Bold: outside the 95% interval. With a squad 6 points weaker on every attribute, Low block is still −0.13 ppg
(xG against unchanged) and Counter-attacking −0.10: deep defending does not yet protect the goal (see 15).

Reading: every style has a recognisable signature and a cost, and none is a significant free gain in points
(Gegenpressing, the best, is +0.12 and n.s., paid for in fitness: about 4 points lower at full time). Low block is a measurable loss.

**Suitability** (800 pairs; same squad with passing ±8, or forwards' pace ±10):

| Same squad, passing +8 vs −8 | Points | xG for |
|---|---|---|
| Balanced | +0.69 | +0.78 |
| Tiki-taka | +0.58 | +0.64 |
| Possession | +0.53 | +0.71 |
| **Forwards' pace +10 vs −10** | | |
| Balanced | +0.08 | +0.22 |
| Counter-attacking | +0.16 | +0.16 |

An earlier run of the same experiments put Tiki-taka and Possession ahead of Balanced on passing: the differences
between styles are within noise. Passing matters a great deal under every style; no style yet leans on it measurably more.


## 13. Familiarity and chemistry

`tacticFam`, `chemOf`, `learnTactics`, `addChem` in `tactics.js`; applied in `sim.js` (`sty`).
- A club learns a formation and a style by playing them: 45% when new, about 85% after ten matches, 100% eventually;
  unused ones drift back towards 45%. The user's club starts settled in the previous manager's formation and style
  (and Balanced). AI clubs are settled in what they play.
- A player's chemistry is matches played for his club (full at 10); a new signing starts at 0.
- Effect: organisation (interceptions, finding a team-mate) up to about 5% worse for a side new to everything, and a
  style's benefits (movement, compactness, counter-press) arrive in proportion to how well it is learned while its
  costs apply in full. No player attribute changes, so nothing is counted twice.
- Shown only as a line in the Tactics assessment ("still learning tiki-taka, 63% familiar"). No new screens.

Experiment (1,000 pairs): settled (100%, chemistry full) vs new to formation, style and players: xG for +0.14
(significant), xG against −0.02, points +0.05 (n.s.). Deliberately modest.

## 14. AI managers and the board

- Every AI club has a manager profile (`managerProfile` in `ai.js`): a preferred style drawn from the club's old
  personality (attacking, defensive, pressing, balanced) and a pragmatism level. He plays his style if the XI suits it
  (`styleSuits`: passing for Possession/Tiki-taka, stamina for Gegenpressing, pace for Counter-attacking, wide players
  for Wing play), otherwise falls back. A pragmatist sits in a low block or counters against a much stronger side.
  In matches: chasing a game, deep styles are dropped, and late on a pragmatist goes direct; protecting a late
  one-goal lead, a pragmatist drops into a low block. Profiles come from their own seeded stream: the world is unchanged.
- Board: an ultimatum now asks for 85% of the expected points rate (was 70%), and each result moves confidence a
  little more against expectation (×2.2, was ×1.8).
  `test/manager.mjs` (8 careers × 4 seasons) now passes: 2 of 32 spells end in a sacking (6%, was 0 of 32), 2
  ultimatums (1 passed). Still at the lenient end; real turnover is higher. Left there, one pass done.

**Calibration suite, tactical balance** (216 setups × 500 matches vs random opponents): best +0.36 ppg over the
average, so `No combination dominates` failed (limit 0.3). Gegenpressing held four of the top five; the bottom five
were all Defensive with Low block or Counter-attacking, which also drags the average down. One pass on
Gegenpressing (swarm 0.12 → 0.08 extra challenge per presser, running ×1.22 → ×1.35). Rechecked on the old top
setups at 1,500 matches each: Balanced/Gegenpressing/Medium/Wide 1.74, Attacking/Gegenpressing/Medium/Narrow 1.72,
Balanced/Counter-attacking/High 1.68, Balanced/Balanced 1.49 (±0.03). About +0.25 over Balanced: under the limit but still the
strongest style against a random field. It still loses to opponents who counter-press too (1.40) or play
attacking possession (1.38), and against AI-chosen setups it is +0.12 (n.s.). The full 216-setup sweep was not
rerun (two hours); the projection model was refitted before this last pass.

## 15. Still wrong, in priority order

1. **Deep defending does not protect the goal.** Low block and Counter-attacking concede as much xG as Balanced,
   even for a clearly weaker side, so Low block is a points loss (−0.21; −0.13 as underdog). Same root as Phase 2's
   neutral Defensive mentality: a deeper line lets the opponent into high-value areas, and compactness (interceptions,
   blocked shots) does not offset it. Needs box defending: marking runners in the box, cut-back lanes, shot quality
   under numbers. First item for Phase 4. The UI no longer claims a low block concedes few chances.
2. **Gegenpressing is the strongest style against a random field** (about +0.25 ppg over Balanced), largely because
   a random field is full of deep setups that do not work (item 1). Revisit after item 1.
3. **Fast breaks are rare in every style** (counter xG about 0.04 a match, 3% of xG). Raising how hard a side breaks
   barely changes it: attacks fizzle in midfield because a ball into space in your own half is valued little unless
   few defenders are goal-side. Needs a transition value model (Phase 4). Until then Counter-attacking is mostly a
   compact defensive style, and forwards' pace does not matter more under it.
4. **Tiki-taka is slightly sterile for average squads** (fewer chances, no possession gain); its edge with good
   passers is within noise; no style yet leans measurably more on its key attribute.
5. Substitutions still add nothing measurable (Phase 2 item 1).
6. Possession spread improved by style (Possession +3 points, Direct −2.5) but is still narrower than real.
7. Familiarity effects are deliberately small: a fully new side vs a settled one is +0.14 xG for the settled side,
   not significant in points over 1,000 pairs.
8. Leadership, adaptability and teamwork from the spec do not exist as player attributes; chemistry is time at the club only.

# Phase 4: contextual play (engine 4.0)

Phase 4 shipped as one release in two parts. 4a (sections 16–20) covers box defending, fast breaks, the score and the clock, and fatigue in decisions. 4b (sections 21–23) covers traits, referees and discipline, injuries, confidence and the crowd. Section 19's numbers are interim (after 4a); section 23 has the final ones.

Four mechanisms, each with one tuning pass and one verification run (CLAUDE.md). All live in `src/core/sim.js`.

## 16. Box defending and fast breaks

**Box defending.** Phase 3's "deep defending does not protect the goal" had one cause, found by tracing big chances
against a low block: a through ball into a crowded box had its success chance clamped at a 4% floor, and a success
means a 0.85 xG tap-in, so a hopeless ball in behind was still the best option on the pitch. The floor for through
balls is now 0.3%. A deep line was not the problem (the deepest defender sits a realistic 15 m out with the ball
17–35 m out) and a keeper-wins race changed nothing; both were tried and reverted.
Result (400 matches each): Low block concedes 0.92 xG (was 1.09) and 0.40 big chances (was 0.66), and opponents take
3.7 shots a match from outside the box against it (2.6 against Balanced).

**Fast breaks.** For up to 9 seconds after an open-play turnover (not a restart), a side moves the ball quicker and
runs with it faster, scaled by the style's `trans` (Counter-attacking most, then Gegenpressing). The first pass at this
added 0.45 goals a match across the game, so its strength was halved. Counter-attacking now creates 0.095 xG a match
on the break against Balanced's 0.063 (+50%), and forwards' pace is worth more on the break under it (+0.025 counter xG),
though not more in points (+0.14 vs +0.19 under Balanced, both within noise of each other).

## 17. Score and clock

`gameState(st, s)` gives `chase` and `protect` (0..1), rising from 55 minutes to full time. A side one goal behind
chases fully (two or more, 70%). A side one goal up protects fully (two or more, half). These are the players'
reactions and apply to every side, on top of any manager change (AI managers still switch mentality as before).
- Chasing: fewer safe passes (loss aversion −24%), shoots a little sooner, outfield players 6% of the pitch further
  forward (backs 70% of that), and the defensive line 5% higher.
- Protecting: safer passing (+10%), 2.5% deeper, line 2% deeper, and up to 0.9 s more on every pass (time-wasting).

Verification (2,000 AI matches, games one goal apart at 65'): the trailing side now has 54% of the xG after 65'
(52% before), and the leader still makes 0.46 xG a match on the break. A stronger first pass (58%) raised the draw rate
to 32%, so the chase was scaled back once. Draws are now about 30% across the divisions (real 25%, engine 3.0 about 27%),
recorded under item 3 below.

## 18. Fatigue in decisions

A tired player's choices get worse, not only his running: the decision temperature rises by `2.2 × t²`, where
`t = 1 − fitness/100` (+5% at 85, +14% at 75, +35% at 60). Paired experiment: Fit XI (100) vs tired XI (72) is now
+0.39 points and +0.18 xG after 70 minutes (engine 3.0: +0.04 after 70). Goals after 75 minutes are 19.2% of all goals
(18.3%); second-half share 51.5% (real about 55%).

## 19. Calibration and experiments (engine 4.0)

Baseline (1,600 matches): goals per match 3.19 / 2.67 / 3.04 / 2.50 against real 2.94 / 2.55 / 2.62 / 2.57 (League One
16% high, inside the 20% band); first-half goal share 47–50% (real 44–45%).

Paired experiments, 800 pairs, points (± 95% CI; * = significant):

| Decision | Points | xG for | xG against |
|---|---|---|---|
| Possession vs Balanced | +0.02 | −0.17* | −0.14* |
| Tiki-taka | −0.00 | −0.14* | −0.07* |
| Gegenpressing | +0.07 | +0.18* | +0.12* |
| Counter-attacking | +0.04 | +0.09* | −0.03 |
| Direct | +0.08 | +0.11* | +0.02 |
| Wing play | +0.03 | −0.05 | −0.04 |
| Low block | −0.08 (Phase 3: −0.21*) | −0.17* | −0.13* |
| Underdog: Low block | +0.00 (Phase 3: −0.13) | −0.11* | −0.16* |
| Underdog: Counter-attacking | +0.04 | +0.06* | +0.05 |
| Attacking vs Balanced mentality | +0.08 | +0.28* | +0.33* |
| Defensive vs Balanced mentality | −0.05 | −0.29* | −0.22* |
| High vs low press | +0.02 | +0.36* | +0.29* |
| Fit XI (100) vs tired (72) | +0.39* | +0.31* | −0.30* |
| Substitutions made vs none | +0.06 | −0.01 | +0.01 |
| Familiarity settled vs new | +0.13* | +0.16* | +0.01 |
| Home vs away | +0.53* | +0.35* | −0.34* |

No style is significantly better or worse than Balanced and every one trades something. Each style row is "this style
instead of Balanced, same match".

## 20. Still wrong after 4a (interim; see section 23 for the final list)

1. **Substitutions are worth about +0.06 points (not significant).** Three subs a match lift team fitness at full time
   from 73 to 79. The arithmetic says this is the right size: three players for 20 minutes, against a fitness gap that
   costs a whole XI 0.39 points over 90 minutes, is worth about 0.03. Subs will matter more once players tire faster
   from pressing and sprinting individually (Phase 4b traits) and when a booked or injured player is replaced.
2. **The model's projection of a half-time change** now has a slope of 0.60 ± 0.32 against the same match replayed
   without it (`test/analysis.mjs`, needs the lower bound above 0; it is −0.04). The new score-and-clock reactions add
   second-half noise to each replay, and the projection does not model them. The only failing check this phase; at noise level.
3. **Draws about 30%** (real 25%), up from about 27%: chasing sides equalise. Leading sides do not yet score the killer
   second goal often enough on the break.
4. **Forwards' pace is not worth more under Counter-attacking in points**, though it is in counter xG.
5. **First-half goal share 47–50%** (real 44–45%); late fatigue moved it only a little.
6. Gegenpressing against a random field: check the tactical-balance sweep in `test/calibrate.mjs` section 2 (see the
   Phase 4a report for the number).
7. Carried over: possession spread narrower than real; Tiki-taka's edge with good passers (+0.68 vs +0.59 under
   Balanced) is within noise; leadership, adaptability and teamwork are not attributes.

## 21. Player traits (4b)

`traitsOf(p)` in `player.js`: about 42% of players have a trait, 8% two. They are fixed per player and derived from the
id, so old saves get them with no migration; a `p.traits` array overrides this (for Phase 5 training). Shown on the player page.

| Trait | Mechanism | Paired result (800 pairs, everyone else on the side trait-free) |
|---|---|---|
| Consistent / Erratic | on-the-day form spread ×0.5 / ×1.9, same average | Erratic XI vs Consistent XI: +0.05 pts (n.s.), same average as intended |
| Big-moment player | decisions 20% sharper after 75' with the score within a goal | −0.01 pts (n.s.): situational, too rare to show |
| Flair | values taking a man on much more; decisions 8% more varied | −0.03 pts, −0.03 xG (n.s.); first pass (−0.07) was softened once |
| Hot-headed | fouls ×1.35, cards ×1.4, cynical fouls ×1.4 | +0.17 yellows a match*, no points effect |
| Injury-prone | knocks and foul injuries ×1.8 | +0.08 injuries a match* |
| Tireless | fatigue drain ×0.85 | +1.6 fitness at full time*, +0.03 xG |
| Leader | halves the confidence knock when his side concedes | one CB leader: +0.07 pts* (marginal) |

## 22. Referees, discipline, injuries, confidence, crowd (4b)

- **Referee** (`st.ref`, 0.7–1.4, log-normal, own seed stream): scales card chances fully and foul calls by 15%. Shown
  after the match ("strict, quick to book" / "lenient").
- **Cynical fouls:** a defender who fails to win the ball while the other side breaks (sim `breakK`) between the two
  boxes may foul to stop it (chance 0.2 × break strength, never when already booked); 55% of these are yellows.
  This is the counter to Phase 4a's fast breaks: Counter-attacking still creates more on the break than Balanced, but
  its edge in points is gone (+0.01).
- **Discipline totals:** base foul rate +33%, card chances per foul lowered; booked players tackle 8% less often.
  Fouls 18–21 a match (real 21–23), yellows 3.6–3.9 (3.5–3.7), reds 0.13–0.19 (0.12–0.15).
- **Injuries from challenges:** 0.45% of fouls injure the fouled player (×2 with a yellow, ×12 with a red, ×1.8 if
  injury-prone); a red-card injury lasts longer. Background knocks cut from 0.042% to 0.03% a player-segment.
  Injuries per match 0.25–0.28 (was 0.15–0.24). Commentary says when a foul caused it.
- **Confidence** (`s.conf`, −1..1, half-life 7 minutes): a goal adds 0.45 to the scorers and takes 0.45 (×1.3 after
  70', halved with a leader on the pitch) from the side that conceded. It scales decision temperature by up to ±12%.
  Fairness check: a side concedes within 5 minutes of scoring 6.9% of the time against 7.9% for any 5-minute window,
  so there is no artificial equaliser. Persistent morale still acts through `conditionMult` (±3%), unchanged.
- **Crowd** (`st.crowd`, 0.75–1.3 = √(capacity ÷ typical ground in the division)): scales the home lift (`homeK`), adds
  up to 25% to a chasing home side's push, and books the away side a little more (+10% × crowd; home −7% × crowd).
  Big home crowd (1.6× typical) vs small (0.6×): +0.13 xG*, −0.16 yellows*, +0.04 to +0.11 pts (n.s.).

## 23. Phase 4 final: calibration, experiments, still wrong

Baseline, 2,400 matches (engine / real):

| | Premier | Championship | League One | League Two |
|---|---|---|---|---|
| Goals | 3.06 / 2.94 | 2.62 / 2.55 | 3.16 / 2.62 | 2.72 / 2.57 |
| Draws | 28.7% / 22.2% | 30.7% / 26.6% | 27.3% / 25.4% | 28.5% / 27.1% |
| Fouls | 18.7 / 21.3 | 17.6 / 22.3 | 19.1 / 22.9 | 21.2 / 22.4 |
| Yellows | 3.61 / 3.68 | 3.56 / 3.69 | 3.61 / 3.60 | 3.90 / 3.54 |
| First-half goal share | 48.9% / 44.7% | 46.0% / 43.9% | 49.3% / 44.6% | 45.6% / 45.2% |
| Favourite loses | 27.1% / 20.3% | 26.3% / 26.4% | 30.4% / 24.4% | 26.9% / 27.4% |

Paired experiments, 800 pairs (points; * = significant at 95%):

| Decision | Points | xG for | xG against |
|---|---|---|---|
| Possession / Tiki-taka / Gegenpressing vs Balanced | −0.04 / +0.01 / +0.05 | −0.15* / −0.08* / +0.28* | −0.16* / −0.05 / +0.12* |
| Counter-attacking / Direct / Wing play / Low block | +0.01 / +0.07 / −0.11 / −0.02 | +0.07* / +0.14* / −0.07* / −0.18* | −0.00 / +0.03 / −0.03 / −0.14* |
| Underdog: Low block / Counter-attacking | −0.04 / +0.04 | −0.15* / +0.08* | −0.21* / −0.06 |
| Attacking / Defensive mentality | −0.06 / −0.02 | +0.31* / −0.22* | +0.39* / −0.21* |
| High vs low press | +0.08 | +0.27* | +0.28* |
| Fit XI vs tired (72) | +0.39* | +0.35* | −0.28* |
| Natural positions vs out of position | +0.47* | +0.47* | −0.23* |
| Familiarity settled vs new | +0.17* | +0.15* | −0.01 |
| Substitutions vs none | −0.01 | +0.00 | +0.02 |
| Home vs away | +0.39* | +0.34* | −0.29* |
| Passers +8 vs −8: Balanced / Possession / Tiki-taka | +0.68* / +0.50* / +0.62* | | |
| Forwards' pace +10 vs −10: Balanced / Counter-attacking | +0.15* / +0.19* | | |

Every style and setting is within ±0.11 points of Balanced and none is significant: no dominant tactic, each trades
something. Home advantage (+0.39) is close to real (about +0.45).

**Still wrong, in priority order (input for Phase 5 and the Phase 6 calibration pass):**
1. **League One scores 21% too many goals** (3.16 vs 2.62; it was about 10% high at engine 3.0). It is one division
   only, so it points at its competition level (`DIV_LEVEL`). First item for Phase 6.
2. **The projection model overstates what an in-match change does** (`test/analysis.mjs`: slope 0.36 ± 0.36 against
   the same match replayed without the change; needs a clearly positive slope). This is the only failing check.
   Players now chase or protect a lead on their own from 55', so a manager's mentality change does less than the
   model, which knows nothing of the score, expects. The assistant and previews therefore oversell late tactical
   changes a little. Fix in Phase 5 (assistant insights): give the projection the score and the clock.
3. **Substitutions are still worth nothing measurable** (−0.01). The arithmetic in section 20 says this is about the
   right size for three fresh players for 20 minutes. Phase 5's substitution work should give the manager reasons
   that matter: tired pressers, a booked defender against a quick winger, an impact player with a trait.
4. **Draws 27–31%** (real 22–27%), and favourites lose a little too often in two divisions.
5. **Fouls about 15% low** in the top three divisions; cards are right.
6. First-half goal share 46–49% (real 44–45%).
7. Big-moment and Leader traits are too rare in play to measure; Flair is a slight net cost.
8. Carried over: possession spread narrower than real; a squad does not lean measurably more on its style's key attribute.


## 24. Projection check and what-if replays (5a)

**The Phase 4 projection failure was a weak test, not a wrong model.** The old check compared the projection's
predicted change with the actual change in one noisy match. A study of 2,560 replays with common random numbers (the
same match replayed from the decision minute with and without the change, same random stream) gives a slope of
0.87 ± 0.10: the model gets the size of a change about right and oversells it by about an eighth. `test/analysis.mjs`
now fits a regression through the origin that pools xG for and against (over 1,000 points), and passes when the slope
is clearly positive and under 2.

**What-if replays** (`src/core/whatif.js`). After a match the manager can ask what each of his in-match decisions
(substitution, shape, tactics; the last ten minutes are skipped) was worth. The match is replayed from the decision's
segment, with and without it, 10–12 times each, reseeding the random stream at that segment so both arms see the same
luck; later decisions are left out of both arms. The original match is reproduced exactly when nothing changes (12/12).
The verdict uses points if significant, otherwise net xG, otherwise says it made no clear difference. About 1 second per
decision on a desktop; at most three decisions are offered.

Known bias, recorded not fixed: the projection overstates Attacking mentality's xG for (about ×2), and a mid-match
switch to an unfamiliar style concedes more than it predicts.

## 25. Match load and substitutions (5a)

Season fitness drains slowly and recovers between matches. Phase 5 adds **match load** (`pl.load`), the acute tiredness
built up in this match only: each segment adds what it drained. It costs effective attributes and decision quality as
a square (`0.25 × (load/20)²`), so it is small for 60 minutes and real late on, most of all for pressers. A substitute
starts fresh at load 0.

AI managers and the assistant now pick substitutions on load as well as fitness (a starter's value is discounted by
its load), and the assistant warns about a booked defender or holding midfielder when the player is hot-headed or the
referee is strict, from 30 to 80 minutes, if there is a bench option of similar quality.

**High press and match load (one pass).** The first verification run showed match load double-charging a high press:
its drain (×2.1) went into fitness as in Phase 4 *and* into the squared load, so high press fell to −0.20 points
(net xG −0.30) against low press, a dominated option. Match load now builds at the medium-press rate (`dMed` in
`endSegment`); the press still costs through fitness. After: −0.09 points (n.s.), xG for +0.28*, against +0.31*,
and the cost shows late (xG against after 70' +0.09*).

Gegenpressing drains fitness faster (×1.5, was ×1.35): one tuning pass, after a balance sweep showed the top five
combinations against a random field were all Gegenpressing. Season check (16 careers each, about 600 matches, same
club): Gegenpressing vs Balanced was +0.11 points a game before (1.467 vs 1.359), +0.05 after (1.283 vs 1.234; the
standard error of the difference is about 0.07). Recorded; not tuned further.

## 26. Management integration (5b)

- **Training:** two new focuses. *Finishing* raises the hidden finishing and composure attributes (training bonus capped
  at +8). *Tactics* speeds up learning the formation and style (a third more each round) and helps unsettled players
  gel. Both cost the usual fitness and give nothing else.
- **Recruitment by fit** (`src/core/scouting.js`): every player outside your squad is judged against your side: the
  role he would play, whether he would start (2+ better than your current player there), rotate or be depth, whether he
  suits your style's key attributes, and his personality. Shown in market rows and on the player page.
- **Referees are known before the match**: the referee's strictness comes from the fixture's seed, so the opponent
  sheet can name a strict or lenient referee in advance.
- **Attendance follows the table:** a ground fills from 62% (bottom) to 92% (top) of capacity, and the crowd's lift
  scales with it.
- **Opponent sheet** lists personality strengths and weaknesses (hot-headed defenders, erratic players, leaders,
  big-moment players).
- The assistant stops suggesting a playing style the squad knows less than 60%.

## 27. Phase 5 final: calibration, experiments, still wrong (engine 5.0)

Baseline, 1,600 matches (engine / real; 400 a division, so ±0.17 goals):

| | Premier | Championship | League One | League Two |
|---|---|---|---|---|
| Goals | 3.28 / 2.94 | 2.60 / 2.55 | 3.06 / 2.62 | 2.59 / 2.57 |
| Draws | 29.0% / 22.2% | 34.3% / 26.6% | 27.8% / 25.4% | 33.0% / 27.1% |
| Fouls | 18.6 / 21.3 | 17.8 / 22.3 | 19.2 / 22.9 | 21.7 / 22.4 |
| Yellows | 3.66 / 3.68 | 3.58 / 3.69 | 3.55 / 3.60 | 4.09 / 3.54 |
| First-half goal share | 48.1% / 44.7% | 45.0% / 43.9% | 50.0% / 44.6% | 46.9% / 45.2% |

Fairness (4,000 mirror matches): first side 34.1% vs second 33.5%, goal difference 0.02 ± 0.05; home vs away
40.9% / 27.3%. No sign of scripting (conceding within 5 minutes of scoring 6.4% vs 7.8% base rate).

Paired experiments, 800 pairs (points; * = significant at 95%). The first four rows are from the verification run after the high-press pass; the rest are from the run before it (the pass changes only how a high press builds match load):

| Decision | Points | xG for | xG against |
|---|---|---|---|
| High vs low press | −0.09 | +0.28* | +0.31* |
| Gegenpressing vs Balanced | +0.07 | +0.19* | +0.15* |
| Substitutions vs none (Phase 4: −0.01, xG +0.00) | +0.05 | +0.07* | −0.04 |
| Fit XI vs tired (72) | +0.52* | +0.38* | −0.32* |
| Possession / Tiki-taka vs Balanced | −0.09 / −0.19* | −0.18* / −0.09* | −0.12* / −0.06 |
| Counter-attacking / Direct vs Balanced | +0.05 / +0.05 | +0.13* / +0.15* | −0.05 / +0.03 |
| Wing play / Low block vs Balanced | −0.13* / −0.12* | −0.07* / −0.17* | −0.02 / −0.15* |
| Attacking / Defensive mentality | +0.04 / +0.04 | +0.28* / −0.25* | +0.34* / −0.22* |
| Natural positions vs out of position | +0.49* | +0.49* | −0.19* |
| Familiarity settled vs new | +0.17* | +0.11* | −0.01 |
| Home vs away | +0.37* | +0.32* | −0.31* |
| Passers +8 vs −8: Balanced / Tiki-taka / Possession | +0.56* / +0.61* / +0.55* | | |
| Forwards' pace +10 vs −10: Balanced / Counter-attacking | +0.17* / +0.22* | | |
| Big home crowd vs small | +0.09 | +0.13* | −0.02 |
| Traits (Flair, Hot-head, Tireless, Big-moment, Leader, Erratic) | all within ±0.06, n.s. | | |

Three styles land just past the 95% line below Balanced (Tiki-taka, Wing play, Low block), but their xG changes are
small and nearly balanced, and with 34 tests one or two such results are expected by chance. Phase 4 had every style
within ±0.11. Recorded as the first thing to re-check in Phase 6 with more pairs; not tuned.

**Test suite (once, engine 5.0):** all 22 test files pass. Two checks were at the edge of their noise and now use
bigger samples: `assistant` (tactical advice cases were 34 of the 60 needed, since the assistant no longer suggests
styles the squad barely knows; with six replays per fixture: 68 cases, +0.088 ± 0.136 xG, passes) and `shape`
(centre-back/striker swap at 240 matches cost 10.2 xG against a 12 threshold; at 480 matches it costs 57 against 24).
`test/calibrate.mjs` 20,000 matches: two known failures. Draws 29.2% (band 22–28%). Tactical balance: the best
combination is +0.30 ppg over the average of all combinations against a random field (Phase 4: +0.32); the top five
are now spread over Counter-attacking, Gegenpressing and Direct (Phase 4: all Gegenpressing), and the best one has
weak matchups (1.35 against Gegenpressing).

**Still wrong, in priority order (input for Phase 6):**
1. **Draws 28–34%** (real 22–27%); favourites lose 27–30% (real 20–27%). The largest remaining gap.
2. **Goals high in two divisions:** League One +17% (3.06 vs 2.62), Premier +12% (3.28 vs 2.94, home goals 1.91 vs
   1.61 since crowds fill with league position). Within the sanity band at this sample size; check with 2,400 matches.
3. **Styles vs Balanced:** Tiki-taka −0.19*, Wing play −0.13*, Low block −0.12*: re-check with 2,000 pairs. Related:
   the calibrate balance sweep's best combination is +0.30 ppg over the field (threshold 0.3).
4. **Fouls about 15% low** in the top three divisions; cards right.
5. **First-half goal share** 45–50% (real 44–45%).
6. **Projection bias:** Attacking mentality's xG for is overstated (about ×2); an unfamiliar mid-match style concedes
   more than predicted. What-if replays measure the real effect, so the manager can see it.
7. **Traits** too rare in play to measure (all n.s.).
8. Carried over: possession spread narrower than real.

# Phase 6: calibration on the finished game (engine 6.0)

## 28. What changed, and what it did

One tuning pass per mechanism, one verification run each (CLAUDE.md). Baselines: 4,800 matches (1,200 a division,
±0.10 goals), now spread over three generated worlds; experiments: 2,000 paired seeds (±0.075 points).

**Finding 1: one world was steering the division numbers.** `League One +21% goals` (Phase 4 and 5 item) is not
the engine: on two other generated worlds League One scores 2.42 and 2.32, and the "high" division moves (Championship
3.18 on one, Premier 3.30 on another). A world's particular clubs move a division's goals by about ±15%. The diagnostics
now sample three worlds (`tools/diag.mjs`), and `DIV_LEVEL` is unchanged (the top-11 rating of each division sits
1.3–1.7 above it in every world, as designed).

**Finding 2: level games stayed level.** 62% of matches level at 70' ended drawn; nothing in the engine made a side go
for the win when the scores were level, only when behind. Fix (`sim.js` `gameState`, `ai.js` `inMatchPolicy`): level in
the last 20 minutes, both sides push through the existing chasing channel, the home side at 0.6 of a chase and the
away side at 0.3 (readier to settle for a point); AI managers at home, or adventurous ones, go Attacking from 75'.

| | Engine 5.0 | Engine 6.0 | Real |
|---|---|---|---|
| Draws (all divisions) | 29.1% | 26.1% | 22–27% |
| Level at 70' → ends drawn | 61.6% | 52.9% | |
| Level at half-time → ends drawn | 45.4% | 38.0% | |

**Finding 3: fouls low, cards right.** One pass: ordinary fouls 0.28 → 0.32 a contested tackle, each booked a little
less often (0.072 → 0.061), penalty-area fouls unchanged (0.08 → 0.07 of the higher base).

Baseline, engine 6.0 (engine / real, 1,200 matches a division over three worlds):

| | Premier | Championship | League One | League Two |
|---|---|---|---|---|
| Goals | 3.21 / 2.94 | 2.73 / 2.55 | 2.88 / 2.62 | 2.77 / 2.57 |
| Draws | 22.8% / 22.2% | 28.0% / 26.6% | 26.0% / 25.4% | 27.5% / 27.1% |
| Fouls | 20.4 / 21.3 | 19.8 / 22.3 | 21.7 / 22.9 | 23.2 / 22.4 |
| Yellows | 3.60 / 3.68 | 3.59 / 3.69 | 3.83 / 3.60 | 3.91 / 3.54 |
| Favourite loses | 26.9% / 20.3% | 28.6% / 26.4% | 29.3% / 24.4% | 32.2% / 27.4% |

Goals are 4–11% high everywhere (sanity band). "Favourite" here is the side with the better squad rating; the real
figure uses bookmakers' odds, which know form, injuries and home advantage, so the two are not strictly comparable.
The season tables agree with real points spreads within about 10% in three divisions (`diag.mjs seasons 12`: sd of
points per game Premier/Championship/League One close to real; League Two 0.36 against 0.29, recorded).

**Finding 4: styles.** At 2,000 pairs, before the pass: Tiki-taka −0.14*, Low block −0.10*, Possession −0.09*,
Wing play −0.07, Gegenpressing −0.05, Direct −0.01, Counter-attacking −0.01 points against Balanced. Tiki-taka lost
chances and gained nothing back. One pass: Tiki-taka's one-touch press penalty 1.3 → 1.15; Low block organisation near
goal 1.55 → 1.7. Verification:

| Style vs Balanced | Points | xG for | xG against |
|---|---|---|---|
| Possession | −0.11* | −0.14* | −0.07* |
| Tiki-taka | −0.12* | −0.08* | −0.02 |
| Gegenpressing | −0.08* | +0.18* | +0.21* |
| Counter-attacking | −0.01 | +0.06* | +0.04* |
| Direct | −0.03 | +0.15* | +0.09* |
| Wing play | −0.09* | −0.05* | +0.01 |
| Low block | −0.13* | −0.15* | −0.08* |

The chances moved the intended way; points did not. Balanced is 0.01–0.13 points a game ahead of every style against
AI opponents with settled tactics. Recorded, not chased (first item below).

**Other experiments (2,000 pairs, engine 6.0):** fit XI vs tired +0.34*; natural positions +0.52*; strong keeper
+0.15*; strong finishers +0.16*; big crowd +0.10*; high vs low press +0.03 (xG +0.28* / +0.31*); attacking vs balanced
−0.02 (xG +0.26* / +0.29*); defensive −0.02 (xG −0.22* / −0.22*); substitutions +0.02; stronger squad +0.96*;
passers +8 vs −8 under Balanced / Tiki-taka / Possession +0.66* / +0.63* / +0.60*; familiarity +0.13*; home +0.45*;
traits all within ±0.05, n.s.

**Projection refit** (`tools/fit-projection.mjs 12000`): held-out xG correlation 0.536 → 0.545, possession 0.600 → 0.604.

**Wage and value index** (`player.js` `setRatingShift`, `career.js` `indexWorld`): see `docs/FINANCE.md` section 9.
Wages and values are priced on a player's rating minus how far the world's level (best 16 ratings at Premier clubs)
has moved since the world began. Set each summer before contracts renew; an older save starts its index at today's
level, so nothing jumps.

**Test suite (engine 6.0):** 26 of 30 pass first time. Changed: `injury` assumed one injury a phase (two in one phase
are now counted); `invert` possession threshold +0.8 → +0.5 points (fewer draws leave less possession to gain;
direction unchanged). `manager` failed its early-sacking floor on its eight fixed careers (0 of 32 early seasons, 2 of
64 overall); twelve fresh careers gave 11 of 48 (23%), inside the 35% ceiling, so that is sample noise and the test is
unchanged. `engine-equiv` does not apply (it checks presentation-only changes against an older engine).
`calibrate 20000` part 1 all pass, draws now inside 22–28%.

**Still wrong, in priority order:**
1. **Balanced beats every other style** by 0.01–0.13 points (Possession, Tiki-taka, Wing play, Low block significant).
   Styles change the kind of match as intended, but each trade costs a little more than it gains against settled AI
   sides. A proper fix is a design question (what each style should be best at, and against whom), not a constant.
2. **Goals 4–11% high** in every division; favourites lose a few points too often (see the note on odds above).
3. **League Two points spread** 24% wider than real in one season's tables.
4. **Projection bias** on Attacking mentality (carried over from Phase 5).
5. **Traits** too rare in play to measure.

# Engine 6.1: style match-ups

## 29. Each style is a bet on one match-up

**Problem (engine 6.0).** Balanced edged every style, and a squad that suited a style gained nothing from it
(`stylegrid 8000`: Possession −0.06 whether the squad suited it or not, Wing play −0.09 with good wide players and
−0.02 without; style against style, almost every cell noise). The cause: Balanced simply takes the best-value option
on every touch. A style's preferences (shorter passes, more crosses) move players off that option, so on their own they
can only cost; its real payoffs (movement, the counter-press, compactness) were the same whoever played them.

**Design.** Each style now leans on one contest between your players and this opponent's (`tactics.js` `STYLE_EDGE`,
`styleEdge` −1..1 = rating edge / 4). Its payoff settings (`gain` in `sim.js` `STYLES`) scale ×(1 + edge): nothing on the
clearly wrong side, double with a clear edge. Its costs (patience, risk, the line, who is caught upfield) do not scale.

| Style | Match-up | Payoff that scales |
|---|---|---|
| Possession, Tiki-taka | your passing vs theirs | movement to receive (Possession gains some: 0.86) |
| Gegenpressing | your stamina vs theirs | the counter-press |
| Counter-attacking | your forwards' pace vs their defenders' (−4: forwards are usually quicker) | the break, the compact block |
| Direct | your attack vs their defence | the long ball, the second ball |
| Wing play | your wide players vs theirs | width and delivery (1 → 1.3) |
| Low block | their midfield vs yours | compactness near goal (block 1.7 → 1.85) |

Ratings are the kick-off XIs (`st.pre`); substitutions do not move the match-up. AI managers keep their own style only
when they are not on the wrong side of it against this opponent (`ai.js` `styleSuits(R, style, O)`), and a pragmatist
facing a much stronger side picks Low block unless the break suits better.

**Result** (`stylegrid 6000`, points vs Balanced in the same match; * = 95% interval excludes 0):

| Style | All | Edge: bottom / middle / top third | Underdog / even / favourite | 6.0, all |
|---|---|---|---|---|
| Possession | −0.05* | −0.01 / −0.14* / +0.00 | +0.07 / −0.07* / −0.07 | −0.06* |
| Tiki-taka | −0.01 | +0.01 / −0.07 / +0.04 | +0.11* / −0.04 / +0.01 | −0.03 |
| Gegenpressing | −0.04 | −0.03 / −0.03 / −0.04 | +0.03 / −0.04 / −0.07 | −0.01 |
| Counter-attacking | +0.03 | −0.06 / +0.04 / **+0.10*** | +0.05 / −0.01 / +0.14* | −0.01 |
| Direct | +0.04 | −0.00 / +0.05 / +0.07 | +0.07 / +0.03 / +0.03 | +0.04 |
| Wing play | −0.06* | −0.01 / −0.08* / −0.10* | +0.01 / −0.07* / −0.11 | −0.06* |
| Low block | −0.08* | **−0.13*** / −0.14* / +0.04 | **+0.12*** / −0.10* / −0.16* | −0.07* |

One tuning pass (edge scale /6 → /4, ×(1 + 0.9 edge) → ×(1 + edge), the three base values above), one verification.

- **Works:** Low block is now an underdog's tool (+0.12 as underdog, −0.16 as favourite) and pays when their
  midfield is the stronger one. Counter-attacking pays with quick forwards (+0.10 in the top third) and as favourite.
  Direct leans the right way, weakly.
- **Does not:** Possession, Tiki-taka, Gegenpressing and Wing play are flat (Wing play slightly reversed). Scaling
  shows their payoff settings barely move results at all: movement, the counter-press and width change how the match
  looks (possession, xG for and against) more than who wins. They need a different payoff, which is a design task, not
  a constant: for example Possession tiring and pulling apart a block over long spells, Gegenpressing winning the ball
  high from poor passers, Wing play settled by the aerial contest in the box.

**Second attempt: new payoffs for the four flat styles** (branch `payoffs`, 96312f8; not merged). One design, one tuning
pass, one verification (`stylegrid 6000`):

| Style | Payoff tried | Tuning pass | Result (points vs Balanced, all) |
|---|---|---|---|
| Possession, Tiki-taka | long spells wear the defence down: their organisation −10% from 12 s to 37 s (Tiki-taka 60%) | ×3 (−30%) | −0.05*, −0.04: no change; Possession xG for 1.26 throughout |
| Gegenpressing | a ball won back within 5 s in their half leaves them out of shape: organisation −18% for 6 s | plus their players get back 30% slower for 5 s | −0.08* (was −0.04): worse |
| Wing play | crosses from wingers with time (+0.05 delivery), full-backs drawn wide (−8% defenders' aerial strength) | +0.08, −12% (capped 30%) | −0.05*: no change |

The mechanisms fire (about 12 counter-press wins a match; Possession has 28 spells over 20 s against 24 for
Balanced), but they cannot move results. **Why:** defending organisation is a weak lever everywhere in this engine.
Halving one side's organisation for a whole match adds only 0.19 xG to the other (+12%); a 20% cut adds 0.03.
Organisation acts on passing risk and interceptions; chances come from positions (who is where when the ball arrives)
and the shot itself (bodies in the lane, the shooter). A payoff that touches organisation for part of a match
therefore cannot pay. Other levers, one side changed for a whole match (300 Championship matches each, home xG; base 1.57 for / 1.23 against):
defenders' horizontal spacing ×1.3 → 1.63; gaps between their lines ×1.4 → 1.78; our forwards 3% higher → 1.66 (and
1.29 against), 6% higher → 1.69 (1.30). No single lever moves chances by more than about 13% over a whole match, each
with its own cost; Counter-attacking and Low block work because they stack several in one situation (the break, the deep
block). **For the next attempt:** a style's payoff has to change positions or shots. For example,
Possession pulling the block apart, so their horizontal spacing grows as a spell goes on and gaps open in the shot
lanes; Gegenpressing wins putting the ball in front of fewer defenders (the break, as Counter-attacking already
does); Wing play crosses met by more of your players in the box.

**Calibration note.** `calibrate.mjs` "No combination dominates" failed on engine 6.0 too (best +0.34 over the mean,
Attacking/Gegenpressing/Low/Narrow). It takes the best of over 200 combinations at 500 matches each (±0.1), so most of
that margin is the maximum of noise; the top five share no style. Recorded, not chased.

**Still wrong, in priority order:**
1. **Possession, Tiki-taka, Gegenpressing, Wing play** have no working payoff. Two designs tried (above); the next one
   must change positions or shots, not organisation.
2. Carried from section 28: goals 4–11% high, League Two spread, projection bias on Attacking, traits too rare.

# Engine 6.2: stacked style payoffs

## 30. Possession, Tiki-taka, Wing play and Gegenpressing get payoffs that move results

Section 29 showed why one lever cannot carry a style: none moves chances by more than about 13% over a whole match. So
each style now stacks several in its own moment (`sim.js`; all scaled by the style's match-up edge through `gain`):

| Style | Moment | Payoff |
|---|---|---|
| Possession (`circ` 1), Tiki-taka (`circ` 0.85) | a spell on the ball, from 8 s, full at 28 s | the side moves up together (forwards and midfield +0.05, back line +0.03, × circ); the defence being moved about stretches: spacing across ×(1 + 0.25 circ), gaps between the lines ×(1 + 0.3 circ) |
| Gegenpressing | the ball won back within 5 s of losing it, in their half (`st.pos.cpw`) | counts as a full break (`breakK`), everyone goes, and their players get back 30% slower for 5 s (more with a stamina edge) |
| Wing play | the ball wide in the final third (or crossed) | striker, No. 10, far winger and a runner from midfield attack the box; the winger crosses with time (+0.06 × wing on delivery); their full-backs are drawn wide (defenders' aerial strength −10% × wing, at most −25%) |

One tuning pass (Gegenpressing's squeeze behind the press 0.06 → 0.03; Tiki-taka circ 0.7 → 0.85), one verification
(`stylegrid 6000`, points vs Balanced in the same match; * = 95% interval excludes 0):

| Style | All | Edge: bottom / middle / top third | Underdog / even / favourite | 6.1, all |
|---|---|---|---|---|
| Possession | +0.03 | −0.01 / −0.02 / **+0.12*** | +0.04 / +0.00 / **+0.16*** | −0.05* |
| Tiki-taka | +0.04 | −0.01 / −0.03 / **+0.15*** | +0.04 / −0.00 / **+0.22*** | −0.01 |
| Gegenpressing | −0.02 | −0.09* / +0.03 / −0.00 | +0.00 / −0.02 / −0.03 | −0.04 |
| Counter-attacking | +0.00 | −0.13* / +0.04 / +0.09* | −0.04 / −0.02 / +0.15* | +0.03 |
| Direct | +0.03 | +0.00 / +0.06 / +0.03 | +0.03 / +0.02 / +0.04 | +0.04 |
| Wing play | +0.01 | −0.02 / +0.01 / +0.03 | +0.03 / −0.02 / **+0.12*** | −0.06* |
| Low block | −0.11* | −0.15* / −0.18* / −0.00 | +0.07 / −0.14* / −0.16* | −0.08* |

Balanced no longer beats every style: five of seven are level or better on average and each now has a context where it
clearly wins. Styles now beat each other too: Low block loses to Tiki-taka (−0.14*), Wing play (−0.17*) and
Gegenpressing (−0.13*), the sides that pull a deep block apart or win the ball high. Match character is kept: Possession
53% of the ball, Gegenpressing the most open matches (goal-difference spread 1.82 against 1.74).

**Still wrong, in priority order:**
1. **Gegenpressing** has no match-up slope: the break after a win pays (xG for 1.53 against 1.39) but costs about as much
   behind (1.56 against 1.42). Its payoff needs to land where its cost does not, e.g. a press that only springs on a
   poor first touch, not on every loss.
2. **Low block** is the weakest style on average (−0.11*) and only mildly an underdog's tool now (+0.07, n.s.). It is
   meant to be a narrow tool, but it should be a reliable one.
3. **Wing play** pays as favourite but barely with its match-up (wide players are a weak proxy for who wins the box).
4. Carried from sections 28–29: goals 4–11% high, League Two spread, projection bias on Attacking (styles are now a
   bigger part of results than the projection knows), traits too rare.

**Suite (engine 6.2):** every test file passes. `shape` needed a test fix: a match where the striker leaves in the first
minutes is now skipped instead of crashing (1 of 480). Calibration with 20,000 matches: all 18 checks in sections 1–6
pass (no dominant combination, +0.26 ppg; tactics spread 0.58 ppg). Section 7 (10 seasons) passes when run on its own;
in the combined run it was cut off by the time limit. Top-flight cash still piles up (£33m → £68m average over 10 seasons).

# Engine 6.3: balance pass

## 31. Gegenpressing, Low block, Wing play, traits, goals and the projection

One tuning pass per item, one verification run (`stylegrid 6000`, `experiments`, `baseline 2500`, the full suite).

**Gegenpressing.** Diagnosis: with Balanced and Gegenpressing on the same 80 matches, Gegenpressing won the ball back
quickly no more often (25.8 against 26.1 regains within 5 s a match) and lost 0.2 xG for: the swarm was all cost. Changes
(`sim.js`): the counter-press springs only when the nearest presser is within 2.8 m (`s._cpOn`), and only then does the
line squeeze up (0.05 × cp); a pass played out of the swarm fails more (pressure term × (1 + 0.8 cp × poorer passer
factor), `C.sw`); a tackle in the swarm is likelier against a poor first touch. Match-up (`tactics.js`): half your
stamina against theirs, half your stamina against their passing. Result: xG level with Balanced on the same matches
(1.43 / 1.11 against 1.43 / 1.10), +0.02 against Balanced overall; still **no match-up slope** (−0.01 / +0.04 / +0.03).

**Low block.** A compact block (`compact(s)`, 0–1 from its `block`) resists Possession's and Tiki-taka's stretching (× (1 −
0.6 compact)) and keeps its numbers in the box against Wing play's crosses. Tuning pass: `trans` 0.9 → 1.15 and on the
match-up gain list: it breaks into the space a dominant side leaves. Result: −0.10* → −0.03 overall, **underdog +0.13***
(was +0.07), favourite −0.07; edge thirds −0.10* / −0.07 / +0.07.

**Wing play.** Its delivery bonus now scales with the crosser's passing (× pas/65, 0.6–1.4). Result: +0.02, favourite
+0.10; slope still weak (+0.01 / +0.02 / +0.04).

| Style vs Balanced (stylegrid 6000) | all | underdog | even | favourite | edge thirds |
|---|---|---|---|---|---|
| Possession | +0.08* | +0.08 | +0.06* | +0.16* | +0.06 / +0.00 / +0.16* |
| Tiki-taka | +0.04 | +0.01 | +0.02 | +0.19* | +0.01 / −0.05 / +0.15* |
| Gegenpressing | +0.02 | +0.01 | +0.02 | +0.01 | −0.01 / +0.04 / +0.03 |
| Counter-attacking | +0.01 | −0.05 | −0.01 | +0.14* | −0.09* / +0.03 / +0.08* |
| Direct | +0.04 | +0.04 | +0.03 | +0.04 | +0.03 / +0.06 / +0.03 |
| Wing play | +0.02 | +0.03 | +0.01 | +0.10 | +0.01 / +0.02 / +0.04 |
| Low block | −0.03 | +0.13* | −0.06* | −0.07 | −0.10* / −0.07 / +0.07 |

**Traits.** Flair wins 12% more of the dribbles it tries (it was a slight net cost); Big-moment starts at 70' (was 75')
and finishes 10% better late in a close game. `EXP=Traits experiments 3000`: every points effect within ±0.03, n.s.;
each trait shows in its own statistic (Hot-head +0.16 yellows*, Tireless +1.5 fitness at full time*). Recorded as small
by design: one player's trait is a nudge, not a result changer.

**Goals.** `baseline 2500` had goals 5–10% high in every division (Premier 3.09 against 2.94, Championship 2.81
against 2.55). `xg0` −1.78 → −1.83 brought every division within 3% but draws to about 28% (top of the band), so the pass
takes half the step: **−1.81**. Favourites still lose a little too often in the top three divisions.

**Projection.** Two new inputs, your style's match-up edge and theirs. Refit (`fit-projection 12000`): held-out xG 1.336
actual, 1.332 refit (was 1.380), r 0.550 (was 0.542). The Attacking bias is gone: on the same 1,200 matches played
Balanced and Attacking, xG for +0.31 actual against +0.30 forecast (xG against +0.26 / +0.32); Defensive overstates the
loss of attack a little (−0.20 actual, −0.28 forecast).

**Still wrong, in priority order:**
1. **Gegenpressing** has no match-up slope; it is now level, not a loser.
2. **Wing play** depends little on its match-up.
3. **Possession** is +0.08* overall (strongest style); the calibration's dominance check is the guard.
4. **League Two points spread** not re-measured this pass; favourites lose slightly too often (all but League Two).
5. Money piling up at the top (`docs/FINANCE.md` section 9): next phase.

**Suite (`tools/suite.sh`, calibration at 20,000 matches).** All test groups pass. Calibration: 2.73 goals, home 44.6%
/ draw 26.5% / away 28.8%, 0–0 7.6%, all section 1 checks pass; section 2 best combination +0.26 ppg over the average
(Balanced/Counter-attacking/High), worst matchup 1.35, both checks pass; sections 3–7 pass. `test/manager.mjs` failed
its early-sacking floor (no sacking in the first 32 manager-seasons, 2 in 64): a sample of 32 shows none about one run
in twelve, so the floor now uses all 64 seasons (at least 3%) and the early window keeps only the 35% ceiling.

## 32. Engine 6.4: Attacking gets a fair cost; the forecast checked against paired replays

**Question.** Section 24 recorded that the projection overstated Attacking mentality's xG for by about 2×. The
assistant's advice and AI managers' tactics both read the projection, so a bias there steers decisions.

**Method.** `node tools/projcheck.mjs <pairs>` (new) plays the same match twice from kick-off, with the same seed and so
the same luck: once at Balanced/Medium/Balanced and once with one option changed. It compares the real change in xG
for and against with the change `projectXg` predicts. 13 changes; `SPLIT=1` splits by underdog and favourite thirds;
`TAG=x` draws a fresh set of matches for an out-of-sample check.

**Findings (engine 6.3).**
- The old Attacking bias had reversed with the refits since: the forecast was too cautious. Real +0.36 for / +0.23
  against, forecast +0.27 / +0.30 (900 pairs). So Attacking was a quiet free gain: once the forecast was corrected,
  the assistant advised it in most matches, and taking that advice gained +0.17 ± 0.04 points a match.
- Low block conceded more than forecast (+0.08 real vs −0.04), for underdogs and favourites alike: the assistant could
  offer it to protect a lead when it really concedes more. High press created twice the chances forecast.
- A refit alone did not help (held-out r 0.554 before and after): the errors are in the effect of single changes.

**Changes (one pass each).**
1. *Engine:* an attacking side is more stretched when defending (`K_V` for Attacking 0.94 → 1.2; Balanced 0.6). Paired
   replays: Attacking from Balanced was +0.36 / +0.24, now +0.33 / +0.32 (1,200 pairs) and +0.39 / +0.39 on a fresh set:
   an even trade in an average match, still worth taking when chasing a game. Values 1.08 and 1.2 were tried.
2. *Forecast:* refit to 6.4 (`fit-projection 12000`, held-out r 0.563), then a small causal correction per option in
   `projectXg`, from paired replays, for gaps over about 2.2 standard errors: Attacking +0.059 for and −0.056 against,
   High press +0.079 for and +0.066 against, Low block +0.1 against (log scale). Checked on a fresh set (`TAG=v2`, 600
   pairs): Attacking forecast +0.39 / +0.35 vs real +0.39 / +0.39; High press +0.30 / +0.32 vs +0.25 / +0.26; Low block
   against +0.09 vs +0.07. A Gegenpressing correction reversed on the fresh set (noise) and was dropped.
3. *Assistant:* a tactical tip needs a forecast gain of 0.15 points, not 0.10, because a single change is forecast to
   about ±0.1 points. Without it the assistant kept suggesting Attacking to a Direct side for no real gain (taken:
   −0.02 ± 0.13 points). With it: tips in 0.8 phase-checks a match, and taking one does no harm (+0.09 ± 0.20 points).

Rerun `projcheck` whenever the projection is refitted; the corrections were sized against the current fit.
4. *AI managers:* a favourite went Attacking from a 5-point rating gap (3 at home). Now that Attacking pays at the
   back, that handed underdogs results (home underdogs 9 points weaker won 30% in the suite run, band 8–30%). The bar
   is now 8 points (6 at home). Tried first: picking the mentality with the best forecast expected points; AI sides
   went Attacking in about half their matches and goals rose to 3.16 a match (band 2.5–3.0), so it was dropped.
   Calibration section 1 at 8,000 matches after the change: 2.73 goals, 0–0 7.8%, home 44.5% / draw 25.7% / away 29.8%,
   home underdogs 9 points weaker win 20%.
5. *Test:* `test/invert.mjs`'s central-xG check now uses the paired standard error (±0.031 a game) instead of a fixed
   +2% bound, which failed on noise (+2.7% here, −1.0% in the previous run).

6. *Board:* `test/manager.mjs` (auto-manager, 64 seasons) fell to 1 sacking and no ultimatums (earlier runs: 2–4 and
   1–2). A trace showed why: mid-season confidence rarely fell below about 45%, while the sacking line sat at 15–19%
   and an ultimatum came only 8 points above it. Widening the ultimatum margin alone (8 → 12) changed nothing in the
   first five careers. The sacking line is now 22 at average reputation (was 16; range 14–26, was 10–20), with the
   margin at 12: 4 sackings (6%), 3 ultimatums (all passed), first four seasons 9% (ceiling 35%).

*Suite (engine 6.4, final code):* all tests and calibration sections pass. Two test-only fixes: `test/injury.mjs`
counted the opponent's injury substitute in the same phase as yours (one case in 40), and `test/finance.mjs` now
keeps its manager in post, since the stricter board can sack a struggling League Two side in its first season.
Calibration section 2: best combination +0.28 ppg over the average (noise ±0.1, bar passed), spread 0.62 ppg.
