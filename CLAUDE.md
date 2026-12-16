# Working rules for this repo

## Match engine work: avoid the calibration trap
- Don't spend hours tuning parameters to hit exact statistics. 2.71 vs 2.83 goals a match doesn't matter.
- Real-world benchmarks (`data/benchmarks.json`) are a sanity band: fix a gross miss (say 20%+, or the wrong order between divisions), otherwise move on.
- What matters, in order:
  1. Goals and chances come from believable football situations (traceable in `node tools/diag.mjs trace <seed>`).
  2. Managerial decisions (tactics, selection, fitness, subs, positions) visibly and plausibly change performances. Check with paired experiments in `tools/diag.mjs experiments`.
  3. No dominant tactic and no free lunch: every option has a trade-off.
- Each mechanism gets one tuning pass and one verification run. If it still isn't right, record it in `docs/ENGINE.md` and move on.
- Run the full test suite once per phase, not after every tweak: `tools/suite.sh` (tests and the three calibration
  parts in parallel; `node test/calibrate.mjs <matches> <sections>` runs part of the calibration).

## "Make it live" means GitHub
- Live = committed and pushed to `main` on GitHub (brijeshgor-cpu/bg27-club-xi), which deploys GitHub Pages: https://brijeshgor-cpu.github.io/bg27-club-xi/
- Always do that first. Publishing to the Claude artifact is secondary and never a substitute.
- Before every push to `main` that changes the game, run `node tools/stamp.mjs` (patch bump; `minor` for a bigger
  release) and commit `version.json` and `src/version.js` with it. The main menu and Settings show this version and
  date, and compare it with the live `version.json` to tell the user whether their copy is up to date.

## Model use: Sonnet by default, Opus for hard work (standing permission)
The user's instruction, which applies to every development session:
> Use Sonnet for all routine development. Automatically delegate complex reasoning, architectural decisions,
> advanced simulations and difficult debugging tasks to an Opus subagent when necessary. Make this decision
> independently based on task complexity, without requiring my approval each time. Return to Sonnet for routine
> implementation and testing. Avoid unnecessarily invoking Opus for straightforward tasks.

Sessions run on Sonnet. The main agent hands a task to an Opus subagent (Agent tool, `model: "opus"`) on its own,
without asking, when any trigger below applies. The user will not judge difficulty themselves. When in doubt
between the two, a task that only needs carrying out goes to Sonnet; a task that needs deciding what is right goes to Opus.

Use Opus for:
1. **Designing or changing a match-engine mechanism** in `sim.js`, `engine.js` or `tactics.js` that moves results
   (new behaviour, a new effect, changing how an existing one works). Not for renames, comments or text.
2. **A failed or surprising experiment**: a decision with no effect, a free gain, a reversed sign, a check in
   `test/calibrate.mjs` or `tools/diag.mjs` outside its band, or results that contradict the intended trade-off.
3. **Balance rules**: playing styles, mentality/press/width, AI manager behaviour, board, finances, transfers.
4. **Architecture**: saves and sync, iOS/app packaging, accounts, anything touching more than three core modules.
5. **A bug not fixed after two attempts**, or one whose cause spans several systems.
6. **Phase plans and phase reports** for the engine roadmap.
7. **Advanced simulations**: designing a new experiment, season or calibration study, or interpreting results that
   are mixed or near the noise level. (Running an existing experiment and reporting its table stays on Sonnet.)

Stay on Sonnet for: UI, CSS, layout, help and docs text, routine features that copy an existing pattern, running
tests and experiments, fixing a failing test with a clear error, commits, pushes and artifact publishing.

How to hand over (the subagent starts with no memory of the conversation):
- Give it a self-contained brief: the goal, the files involved, what was tried and the numbers so far, the
  constraints (this file's rules: one tuning pass, paired experiments, no stat-chasing), and what to return.
- Prefer asking Opus for a design, diagnosis or code change plus its reasoning; Sonnet then runs the tests and
  experiments, which need no Opus.
- Tell the user in one line when Opus is used and why, e.g. "Opus: designing box defending (trigger 1)".
- If the session is already running on Opus, do the work directly; do not spawn a subagent.
