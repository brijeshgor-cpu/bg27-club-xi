# Working rules for this repo

## Match engine work: avoid the calibration trap
- Don't spend hours tuning parameters to hit exact statistics. 2.71 vs 2.83 goals a match doesn't matter.
- Real-world benchmarks (`data/benchmarks.json`) are a sanity band: fix a gross miss (say 20%+, or the wrong order between divisions), otherwise move on.
- What matters, in order:
  1. Goals and chances come from believable football situations (traceable in `node tools/diag.mjs trace <seed>`).
  2. Managerial decisions (tactics, selection, fitness, subs, positions) visibly and plausibly change performances. Check with paired experiments in `tools/diag.mjs experiments`.
  3. No dominant tactic and no free lunch: every option has a trade-off.
- Each mechanism gets one tuning pass and one verification run. If it still isn't right, record it in `docs/ENGINE.md` and move on.
- Run the full test suite once per phase, not after every tweak.

## "Make it live" means GitHub
- Live = committed and pushed to `main` on GitHub (brijeshgor-cpu/bg27-club-xi), which deploys GitHub Pages: https://brijeshgor-cpu.github.io/bg27-club-xi/
- Always do that first. Publishing to the Claude artifact is secondary and never a substitute.
