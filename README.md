# BG27 Club XI — Phase 1

Pick your team. Set your tactics. Build your legacy.

This is a mobile-first football management game in plain HTML, CSS and JavaScript (ES modules, no build step and no backend).

## Run it

```bash
python3 -m http.server 8765   # any static server works; ES modules need http://, not file://
open http://localhost:8765
node test/calibrate.mjs 100000   # engine and world test suite (~4 min), writes test/results.txt
```

## What is in Phase 1

| Area | Status |
|---|---|
| Mobile-first UI (Home, Squad, Tactics, Transfers, League), dark mode, iPad/desktop two-column | Done |
| Seeded world: 4 divisions × 20 clubs, ~25 players each, fictional names and badges | Done |
| Squad selection, subs, captain, auto-pick, rotate tired, academy promotion | Done |
| Six formations; mentality, style, pressing and width; tactical assessment; scouting report | Done |
| Match engine (18 × 5-minute segments, event-driven, UI-independent) | Done |
| Live match: animated 2D pitch driven by engine events, pause, speed, subs, tactics | Done |
| Instant / Quick / Interactive modes on one engine | Done |
| Post-match: scorers, ratings, stats, Manager Review, fitness/morale, injuries, MOTM | Done |
| Fixtures, tables, top scorers, history, promotion/play-off/relegation zones and play-offs | Done |
| IndexedDB saves (3 slots, versioned, autosave, export/import), duplicate-simulation guard | Done |
| Pulled forward from Phase 2/3 (basic): transfers with AI clubs trading, training, finances, investments, board objectives and sacking, ageing, retirement, multi-season | Basic versions |
| Not yet: domestic cup, club events, manager reputation profile, job offers, extra game modes, contracts and wage negotiation | Phase 2–4 |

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
  review.js          Manager Review and outcome probabilities
  career.js          orchestration: rounds, play-offs, season rollover, board, news
  save.js            IndexedDB, then localStorage, then memory; versioned migrate()
src/ui/              rendering only (app.js, match.js, post.js, icons.js, badge.js)
test/calibrate.mjs   automated engine and world tests
```

### How the engine works
Each 5-minute segment does the following:

1. It computes attack, midfield, defence and goalkeeping ratings from the 11 on the pitch. Each player's role rating is scaled by positional familiarity and by fitness, morale and form. The number of players in each line also counts, so formation matters.
2. `tactics.matchup()` turns both sides' ratings and instructions into rates for five attack types: build-up, counter, high turnover, long ball and set piece. Each type has a frequency, a shot-conversion rate and a mean xG. Possession comes from midfield control, which pressing and passing quality shift.
3. Attacks, shots, xG, goals, saves, cards and injuries are drawn from those rates. The shooter and assister are weighted by role and attributes, and finishing depends on the shooter's attacking attribute against the goalkeeper.
4. Fatigue accrues by role, pressing, mentality and stamina. AI managers then react: chasing or protecting a lead, and substituting tired players only when the replacement is better right now.

Every statistic is summed from the event log, and the test suite checks this in all 100,000 matches. Your changes take effect from the next segment.

The 45/25/10/10/5/5 weighting in the brief is not implemented as a literal sum. Player quality, fitness, morale and form multiply together into each player's effective rating. Tactics act through the matchup rates, and home advantage is a flat multiplier. Treating them as separate additive terms would double-count, since form and morale correlate with quality.

## Conflicts and risks found in the brief

1. **Season length vs. interactive matches.** 38 interactive matches at 30–60 s each take 19–38 minutes before any menus. The 15–20 minute target holds with Quick mode (about 15 s a match), and Interactive is better kept for key games.
2. **Determinism vs. replaying.** Each match is seeded from (world seed, season, round, fixture), so the same decisions give the same match. A player can reload and replay a match with different tactics. This is a side effect of the reproducibility requirement. If that is unwanted, add a per-attempt salt.
3. **Mobile Safari storage.** Safari can evict IndexedDB for sites not visited for 7 days unless the site is added to the Home Screen. Export is provided for this reason. Inside a sandboxed preview frame, storage may be unavailable; the game then falls back to localStorage or memory and says so on the start screen.
4. **Reference screenshot uses a real club (Bristol City).** All clubs here are procedurally named and fictional.
5. **Phase order.** The five-tab navigation needs Transfers and League in Phase 1, so basic versions of some Phase 2 systems are included.
6. **"No dominant tactic" vs. "tactics matter".** These requirements pull against each other. The suite checks that the best combination wins at most about 0.3 points per game more than the average, and that it still has at least one unfavourable matchup.

## Test results (100,000 matches)

See `test/results.txt` for the full output. Summary:

| Metric | Target | Result |
|---|---|---|
| Goals per match | 2.5–3.0 | 2.82 |
| Home / draw / away | 42–48 / 22–28 / 26–34% | 43.4 / 24.1 / 32.5% |
| 0–0 draws | 5–9% | 7.8% |
| Shots per team | 10–15 | 11.5 |
| Event log consistency | 0 errors | 0 |

Every check in the suite passes. Known weaknesses:

- **Low pressing combined with Direct style is the strongest combination.** It averages about +0.2 points per game over the mean, but it is weaker against defensive sides. Monitor this as more features land.
- **3-5-2 and 5-3-2 trail the four-at-the-back formations.** With balanced instructions they average 1.31 points per game, against 1.49 for 4-4-2. The cause is fewer wide players in the line ratings. Needs a wing-back bonus.
- **Average squad quality drifts down slowly.** It falls by roughly 1–2 points per division over 10 seasons, while the hierarchy between divisions holds. Development rates or regen quality may need another pass.
- **Wealth concentrates in the Premier Division.** About 10–15 of 80 clubs carry some debt at any time; relegation wage cuts and debt-driven sales keep this in check.
- **Card rates are a little high.** About 3.1 yellows and 0.15 reds per match, against about 3.5 and 0.1 in real football.
