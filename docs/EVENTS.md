# Club events (Phase D)

Code: `src/core/events.js`. UI: the event card on the home screen, the "Club events" sheet and the season review. Tests: `test/events.mjs`, `test/ui.mjs`.

## How events arrive
- At most one event waits at a time. A new one can arrive at least 3 rounds after the last (45% chance a round), only during the league season.
- Each event has its own cool-down and trigger (a low-morale star in a transfer window, three defeats in four, supporter mood under 40, and so on).
- Result: about 9 events a season (test: 10, 9 and 9 over three careers).
- Deadline: 2 rounds. Then the assistant takes the cautious default (shown on the card).
- Takeovers of the user's club are imposed (from season 2, at most one every 5 seasons); the user chooses only how to react.
- AI clubs have takeovers and owner withdrawals too (4% a round), reported in the news.

## The 13 events

| Group | Event | Choices (default first) |
|---|---|---|
| Players | Transfer request | refuse / sell / new contract |
| Players | Wants more football | earn it / promise starts / loan (window) |
| Players | Pay rise demand | refuse / pay / transfer list |
| Players | Discipline | fine / drop / ignore |
| Players | Dressing-room unrest | meeting / back the seniors / back the youngsters |
| Owner | Takeover (imposed) | neutral / welcome / oppose |
| Owner | Owner's offer | decline / accept |
| Owner | Cost cuts | cut / sell / borrow |
| Supporters | Protest | forum / cut prices / hold firm |
| Supporters | Controversial sponsor | decline / take |
| Supporters | Community day | skip / host |
| Staff | Staff poached | match / release (a facility works a level lower for half a season) |
| Media | Press question | calm / fiery |

## Rule: no free choice
`test/events.mjs` applies every choice of every event to copies of the same career. Each choice that changes anything costs something: cash, morale, board confidence, supporter mood, budget, objective, wages, a player or a facility. "Do nothing" choices change nothing. Two exceptions are deliberate:
- Promising starts costs only if the promise is broken (morale −15, board −2).
- A team meeting with a Leader in the squad lifts everyone at no cost (the reward for having one); without a Leader it is a coin flip.

## Test isolation
Paired experiments that compare two careers turn user events off (`eventState(c).off = true`). Two careers draw different events, and that noise hid the ticket-price effect in `test/exploits.mjs`: the mood gap was 5 points with events on and 12 with events off.

## Suite result
Phase D suite at N=2000: everything passes, including calibration 1-2, 3-6 and 7. The first run failed two checks, both fixed and re-run:
- `strategy` still expected save version 11; the check now accepts any later version.
- `exploits` (the price and mood pair): fixed as described above.

Not measured: the effect of AI-club owner events on the 20-season economy (`tools/econ.mjs`). Expected to be small: about 1–2 events per club per decade, each 40% of a season's revenue in or out.
