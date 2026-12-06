# Rubik's Cube Solver — 6 December 2026

A Kociemba two-phase solver for the 3x3x3 cube, written from scratch in
plain JavaScript (Node 22, standard library only). One run answers all 10
cubes of a set: it reads each `cube.txt` facelet string, searches for a
short solution in the half-turn metric, and writes `solution.txt`.

## How it works

- **Phase 1** reaches the `<U,D,R2,L2,F2,B2>` subgroup using the
  corner-twist (2187), edge-flip (2048) and UD-slice (495) coordinates,
  with breadth-first pruning tables over the three coordinate pairs.
- **Phase 2** finishes inside the subgroup using corner permutation
  (40320), edge permutation of the eight non-slice edges (40320) and
  slice permutation (24), with pruning tables over the two
  permutation-plus-slice pairs.
- Every move and pruning table is computed at runtime from fixed code —
  nothing is shipped as a lookup file, so the repository stays small.
- The search tries many phase-1 solutions (at the minimal depth and one
  and two depths deeper) and keeps the shortest total, simplified across
  the phase boundary.
- **Deterministic:** the search is budgeted by node count, never by wall
  time. No clock reads, no randomness — two runs on the same set write
  byte-identical files.

## Bounty

[![Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/vansouthrace/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/vansouthrace/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

## Local check

```
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

On the kit's practice set this solves all 10 cubes (19–21 moves each) in
about 5 seconds, with identical output on a repeat run. Solutions are
checked by replaying them on the parsed cube before they are written, so
an entry is never left with a move string that does not solve its cube.

## License

MIT. See [LICENSE](LICENSE).
