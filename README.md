# Rubik's Cube solver — IDA* + pattern databases (two-phase engine)

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Rahulboss7788/rubiks-cube-solver-01-run-20261129-bindu/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Rahulboss7788/rubiks-cube-solver-01-run-20261129-bindu/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for make.fun's `rubiks-cube-solver-01-run-20261129` bounty.
It reads each scrambled cube (`/input/<id>/cube.txt`, 54 facelets, Kociemba order)
and writes the shortest solution it can find (`/output/<id>/solution.txt`).

## How it works

Two-phase search, with iterative-deepening A* (IDA*) guided by pattern databases
in both phases — all tables are generated at startup by breadth-first search,
so the repository stays small and the program is fully deterministic
(fixed node budgets only; no clock, no randomness, no network).

- **Phase 1** — IDA* over all 18 moves to the subgroup G1 = `<U, D, R2, L2, F2, B2>`
  (corners oriented, edges oriented, slice edges in the middle layer).
  Heuristic = max of the corner-orientation PDB (3^7), edge-orientation PDB
  (2^11), slice-combination PDB (495), and two joint PDBs
  (slice × twist, slice × flip, ~1M states each).
- **Phase 2** — IDA* over the 10 G1 moves inside G1 to the solved cube.
  Heuristic = max of the corner-permutation PDB (8!, G1 moves only),
  the U/D-edge-permutation PDB (8!), and the slice-edge-permutation PDB (24).
- Several phase-1 solutions are tried (increasing length, up to 8 per length,
  ranked by `length + phase-2 heuristic`) and the shortest total is kept.
  A phase-2 search only accepts a length that improves the current best total.

Every cube gets the same fixed node budget (25,000,000 nodes), so the two
runs the grader performs produce byte-identical outputs.

## Layout

- `main.ts` — the whole solver (Node 22, no dependencies beyond built-ins).
- `LICENSE` — MIT.
- `.makefun/owner.json` — claim file naming the payout wallet.

## Local test

From the competition kit directory:

```
node cli/makefun.mjs grade-local --kit . --bot <this directory> --driver process
```
