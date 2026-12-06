// Rubik's Cube solver — Kociemba two-phase, written fresh in this session.
//
// One program answers all 10 cubes of a set: it reads /input/<id>/cube.txt
// (a 54-letter facelet string, faces U,R,F,D,L,B) and writes
// /output/<id>/solution.txt with a short move string in the half-turn metric.
//
// Method: classic two-phase search. Phase 1 reaches the subgroup
// <U,D,R2,L2,F2,B2> using the corner-twist, edge-flip and UD-slice
// coordinates with pruning tables; phase 2 finishes inside the subgroup
// using corner/edge permutation plus slice-permutation coordinates.
// All move and pruning tables are computed at runtime from fixed code
// (deterministic, no clock, no randomness), so two runs on the same set
// write byte-identical files. Search is budgeted by NODE COUNT, never by
// wall time. Several phase-1 solutions are tried and the shortest total
// (phase 1 + phase 2, simplified) wins.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// The six face turns as cubie permutations / orientation changes. A face
// turn moves the cubies; applying it means: the cubie now at position `to`
// came from position `m.cp[to]` (corners) / `m.ep[to]` (edges), picking up
// the orientation change `m.co[to]` / `m.eo[to]` on the way.
const FACES = 'URFDLB';
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet positions (0-based into the 54-char string) of each corner and
// edge, in Kociemba's order. Corners URF UFL ULB UBR DFR DLF DBL DRB;
// edges UR UF UL UB DR DF DL DB FR FL BL BR.
const CF = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EF = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function blankCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function turnFace(c, f) {
  const m = BASIC[f];
  const ncp = new Array(8), nco = new Array(8);
  for (let i = 0; i < 8; i++) { ncp[i] = c.cp[m.cp[i]]; nco[i] = (c.co[m.cp[i]] + m.co[i]) % 3; }
  const nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 12; i++) { nep[i] = c.ep[m.ep[i]]; neo[i] = (c.eo[m.ep[i]] + m.eo[i]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}

// Move number m = face * 3 + power: power 0 quarter, 1 half, 2 counter.
function applyMove(c, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFace(c, f);
}

function applyMoves(c, moves) { for (const m of moves) applyMove(c, m); }

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = blankCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CF[i][(ori + 1) % 3]];
    const col2 = s[CF[i][(ori + 2) % 3]];
    const j = CC.findIndex((cc) => cc[0] === s[CF[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = EC.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EC.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) CNK[n][k] = (k > n) ? 0 : (k === 0 || k === n) ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const Cnk = (n, k) => (n < 0 || k < 0 || k > n) ? 0 : CNK[n][k];

function lehmer(arr) {
  let idx = 0;
  for (let i = 0; i < arr.length; i++) {
    let cnt = 0;
    for (let j = i + 1; j < arr.length; j++) if (arr[j] < arr[i]) cnt++;
    idx = idx * (arr.length - i) + cnt;
  }
  return idx;
}

function unlehmer(idx, n) {
  const items = [];
  for (let i = 0; i < n; i++) items.push(i);
  const out = new Array(n);
  let rem = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rem / f) | 0;
    rem -= q * f;
    out[i] = items.splice(q, 1)[0];
  }
  return out;
}

// Corner twist: base-3 digits of the first 7 corners' orientations.
function twistOf(c) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + c.co[i]; return t; }
// Edge flip: bits of the first 11 edges' orientations.
function flipOf(c) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + c.eo[i]; return f; }
// UD slice: combination index of the 4 slice edges' positions (colex order).
function sliceOf(c) {
  const p = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) p.push(i);
  return Cnk(p[0], 1) + Cnk(p[1], 2) + Cnk(p[2], 3) + Cnk(p[3], 4);
}
const SLICE_SOLVED = Cnk(8, 1) + Cnk(9, 2) + Cnk(10, 3) + Cnk(11, 4); // 494
function cpOf(c) { return lehmer(c.cp); }
function epOf(c) { return lehmer(c.ep.slice(0, 8)); }
function spOf(c) { return lehmer([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]); }

function cubeFromTwist(v) {
  const c = blankCube();
  let s = 0;
  for (let i = 0; i < 7; i++) { c.co[i] = v % 3; s += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
  return c;
}
function cubeFromFlip(v) {
  const c = blankCube();
  let s = 0;
  for (let i = 0; i < 11; i++) { c.eo[i] = v % 2; s += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = s % 2;
  return c;
}
function cubeFromSlice(v) {
  const c = blankCube();
  let rem = v;
  const p = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (Cnk(n + 1, k) <= rem) n++;
    p[k - 1] = n;
    rem -= Cnk(n, k);
  }
  const isSlicePos = new Array(12).fill(false);
  for (const q of p) isSlicePos[q] = true;
  let si = 0, ni = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = isSlicePos[i] ? 8 + (si++) : (ni++);
  return c;
}
function cubeFromCp(v) { const c = blankCube(); c.cp = unlehmer(v, 8); return c; }
function cubeFromEp8(v) {
  const c = blankCube();
  const p = unlehmer(v, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
function cubeFromSp(v) {
  const c = blankCube();
  const p = unlehmer(v, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}

// ---------------------------------------------------------------- move tables
// Phase-2 moves only: U U2 U' D D2 D' R2 L2 F2 B2 (move numbers).
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(495 * 18);
const cpMove = new Uint16Array(40320 * 10);
const epMove = new Uint16Array(40320 * 10);
const spMove = new Uint16Array(24 * 10);

for (let v = 0; v < 2187; v++) for (let m = 0; m < 18; m++) {
  const c = cubeFromTwist(v); applyMove(c, m); twistMove[v * 18 + m] = twistOf(c);
}
for (let v = 0; v < 2048; v++) for (let m = 0; m < 18; m++) {
  const c = cubeFromFlip(v); applyMove(c, m); flipMove[v * 18 + m] = flipOf(c);
}
for (let v = 0; v < 495; v++) for (let m = 0; m < 18; m++) {
  const c = cubeFromSlice(v); applyMove(c, m); sliceMove[v * 18 + m] = sliceOf(c);
}
for (let v = 0; v < 40320; v++) for (let j = 0; j < 10; j++) {
  const c = cubeFromCp(v); applyMove(c, P2[j]); cpMove[v * 10 + j] = cpOf(c);
}
for (let v = 0; v < 40320; v++) for (let j = 0; j < 10; j++) {
  const c = cubeFromEp8(v); applyMove(c, P2[j]); epMove[v * 10 + j] = epOf(c);
}
for (let v = 0; v < 24; v++) for (let j = 0; j < 10; j++) {
  const c = cubeFromSp(v); applyMove(c, P2[j]); spMove[v * 10 + j] = spOf(c);
}

// ---------------------------------------------------------------- pruning tables
// Breadth-first distances from the solved coordinate. `next(s, m)` gives the
// neighbour of state s under move m; entries stay -1 where unreached (none
// here — every table is fully connected).
function buildPrune(n, moveCount, next, solved) {
  const d = new Int8Array(n).fill(-1);
  const q = new Int32Array(n);
  let qh = 0, qt = 0;
  d[solved] = 0;
  q[qt++] = solved;
  while (qh < qt) {
    const s = q[qh++];
    const ds = d[s] + 1;
    for (let m = 0; m < moveCount; m++) {
      const t = next(s, m);
      if (d[t] < 0) { d[t] = ds; q[qt++] = t; }
    }
  }
  return d;
}

// (twist, flip) pairs: 2187 * 2048 states.
const tfPrune = buildPrune(2187 * 2048, 18, (s, m) => {
  const tw = (s / 2048) | 0;
  return twistMove[tw * 18 + m] * 2048 + flipMove[(s - tw * 2048) * 18 + m];
}, 0);
// (slice, twist) and (slice, flip) pairs.
const stPrune = buildPrune(495 * 2187, 18, (s, m) => {
  const sl = (s / 2187) | 0;
  return sliceMove[sl * 18 + m] * 2187 + twistMove[(s - sl * 2187) * 18 + m];
}, SLICE_SOLVED * 2187);
const sfPrune = buildPrune(495 * 2048, 18, (s, m) => {
  const sl = (s / 2048) | 0;
  return sliceMove[sl * 18 + m] * 2048 + flipMove[(s - sl * 2048) * 18 + m];
}, SLICE_SOLVED * 2048);
// Phase 2: (corner perm, slice perm) and (edge perm, slice perm), 10 moves.
const csPrune = buildPrune(40320 * 24, 10, (s, j) => {
  const cp = (s / 24) | 0;
  return cpMove[cp * 10 + j] * 24 + spMove[(s - cp * 24) * 10 + j];
}, 0);
const esPrune = buildPrune(40320 * 24, 10, (s, j) => {
  const ep = (s / 24) | 0;
  return epMove[ep * 10 + j] * 24 + spMove[(s - ep * 24) * 10 + j];
}, 0);

// ---------------------------------------------------------------- search
const FACE_AXIS = [0, 1, 2, 0, 1, 2]; // U D -> 0, R L -> 1, F B -> 2
const MOVE_FACE = [];
for (let m = 0; m < 18; m++) MOVE_FACE.push((m / 3) | 0);

// Shared, per-cube node budget (deterministic: counts only, never time).
function newBudget(limit) { return { nodes: 0, limit, over: false }; }

// Phase-1 IDA* depth-first search. Collects up to `maxSol` solutions of
// exactly `depth` moves into `sols` (arrays of move numbers).
function dfs1(tw, fl, sl, depth, prevFace, prevPrevFace, path, sols, maxSol, budget) {
  if (budget.over) return;
  if (++budget.nodes > budget.limit) { budget.over = true; return; }
  if (depth === 0) {
    if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) sols.push(path.slice());
    return;
  }
  const h = Math.max(tfPrune[tw * 2048 + fl], stPrune[sl * 2187 + tw], sfPrune[sl * 2048 + fl]);
  if (h > depth) return;
  for (let m = 0; m < 18; m++) {
    const f = MOVE_FACE[m];
    if (f === prevFace) continue;
    if (prevPrevFace >= 0 && FACE_AXIS[f] === FACE_AXIS[prevFace] && FACE_AXIS[f] === FACE_AXIS[prevPrevFace]) continue;
    path.push(m);
    dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth - 1, f, prevFace, path, sols, maxSol, budget);
    path.pop();
    if (budget.over || sols.length >= maxSol) return;
  }
}

// Phase-2 IDA* search for the shortest solution (first found at the
// smallest depth tried). Returns an array of move numbers, or null.
function solvePhase2(cp, ep, sp, maxDepth, budget) {
  const h0 = Math.max(csPrune[cp * 24 + sp], esPrune[ep * 24 + sp]);
  for (let depth = h0; depth <= maxDepth; depth++) {
    const sols = [];
    dfs2(cp, ep, sp, depth, -1, -1, [], sols, 1, budget);
    if (sols.length) return sols[0];
    if (budget.over) return null;
  }
  return null;
}

function dfs2(cp, ep, sp, depth, prevFace, prevPrevFace, path, sols, maxSol, budget) {
  if (budget.over) return;
  if (++budget.nodes > budget.limit) { budget.over = true; return; }
  if (depth === 0) {
    if (cp === 0 && ep === 0 && sp === 0) sols.push(path.slice());
    return;
  }
  const h = Math.max(csPrune[cp * 24 + sp], esPrune[ep * 24 + sp]);
  if (h > depth) return;
  for (let j = 0; j < 10; j++) {
    const m = P2[j];
    const f = MOVE_FACE[m];
    if (f === prevFace) continue;
    if (prevPrevFace >= 0 && FACE_AXIS[f] === FACE_AXIS[prevFace] && FACE_AXIS[f] === FACE_AXIS[prevPrevFace]) continue;
    path.push(m);
    dfs2(cpMove[cp * 10 + j], epMove[ep * 10 + j], spMove[sp * 10 + j], depth - 1, f, prevFace, path, sols, maxSol, budget);
    path.pop();
    if (budget.over || sols.length >= maxSol) return;
  }
}

// Merge consecutive moves on the same face (U then U' cancel, U then U is U2).
function simplify(moves) {
  const stack = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    const a = (m % 3) + 1;
    const top = stack[stack.length - 1];
    if (top && top[0] === f) {
      top[1] = (top[1] + a) % 4;
      if (top[1] === 0) stack.pop();
    } else stack.push([f, a]);
  }
  const out = [];
  for (const [f, a] of stack) out.push(f * 3 + (a - 1));
  return out;
}

function solveCube(cube, budget) {
  const tw0 = twistOf(cube), fl0 = flipOf(cube), sl0 = sliceOf(cube);
  const h1 = Math.max(tfPrune[tw0 * 2048 + fl0], stPrune[sl0 * 2187 + tw0], sfPrune[sl0 * 2048 + fl0]);
  let best = null; // best simplified move list found
  let bestTotal = Infinity;

  // Try phase-1 depths from the lower bound up; at each depth collect a
  // handful of phase-1 solutions and finish each in phase 2, keeping the
  // shortest total. Also try one and two depths deeper: a longer phase 1
  // can give a much shorter phase 2. The caps are generous because
  // enumerating phase-1 solutions is cheap; the shared node budget and the
  // phase-2 depth cap below are what bound the work.
  const candidates = [];
  let d1min = -1;
  for (let d = h1; d <= 13 && !budget.over; d++) {
    const sols = [];
    dfs1(tw0, fl0, sl0, d, -1, -1, [], sols, 20000, budget);
    if (sols.length) {
      d1min = d;
      for (const s of sols) candidates.push(s);
      break;
    }
  }
  if (d1min >= 0 && d1min + 1 <= 13 && !budget.over) {
    const sols = [];
    dfs1(tw0, fl0, sl0, d1min + 1, -1, -1, [], sols, 10000, budget);
    for (const s of sols) candidates.push(s);
  }
  if (d1min >= 0 && d1min + 2 <= 13 && !budget.over) {
    const sols = [];
    dfs1(tw0, fl0, sl0, d1min + 2, -1, -1, [], sols, 5000, budget);
    for (const s of sols) candidates.push(s);
  }

  for (const p1 of candidates) {
    if (budget.over) break;
    const mid = blankCube();
    mid.cp = cube.cp.slice(); mid.co = cube.co.slice(); mid.ep = cube.ep.slice(); mid.eo = cube.eo.slice();
    applyMoves(mid, p1);
    const d2max = Math.min(16, bestTotal === Infinity ? 16 : bestTotal - 1 - p1.length);
    if (d2max < 0) continue;
    const p2 = solvePhase2(cpOf(mid), epOf(mid), spOf(mid), d2max, budget);
    if (!p2) continue;
    const combined = simplify(p1.concat(p2));
    // Replay the whole solution on the cube: only accept it if it solves.
    const check = blankCube();
    check.cp = cube.cp.slice(); check.co = cube.co.slice(); check.ep = cube.ep.slice(); check.eo = cube.eo.slice();
    applyMoves(check, combined);
    if (!isSolved(check)) continue;
    if (combined.length < bestTotal) { bestTotal = combined.length; best = combined; }
  }

  if (!best && !budget.over) {
    // Emergency retry with a deeper phase 2, still on the same shared
    // node budget, so the run stays deterministic and bounded.
    for (let d = h1; d <= 14 && !budget.over; d++) {
      const sols = [];
      dfs1(tw0, fl0, sl0, d, -1, -1, [], sols, 1, budget);
      if (!sols.length) continue;
      const mid = blankCube();
      mid.cp = cube.cp.slice(); mid.co = cube.co.slice(); mid.ep = cube.ep.slice(); mid.eo = cube.eo.slice();
      applyMoves(mid, sols[0]);
      const p2 = solvePhase2(cpOf(mid), epOf(mid), spOf(mid), 18, budget);
      if (!p2) continue;
      const combined = simplify(sols[0].concat(p2));
      const check = blankCube();
      check.cp = cube.cp.slice(); check.co = cube.co.slice(); check.ep = cube.ep.slice(); check.eo = cube.eo.slice();
      applyMoves(check, combined);
      if (isSolved(check)) { best = combined; break; }
    }
  }
  return best || [];
}

// ---------------------------------------------------------------- driver
const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// One node budget shared by the whole set: search work is counted, never
// timed, so two runs write identical files, and the total work stays
// bounded whatever the set looks like. Each cube gets at most 12M nodes,
// and 1M nodes are always reserved for each cube still to come, so an
// early hard cube can never starve the rest of the set.
const GLOBAL_NODE_LIMIT = 50000000;
const sharedBudget = newBudget(GLOBAL_NODE_LIMIT);

const ids = readdirSync(IN).sort();
for (let i = 0; i < ids.length; i++) {
  const id = ids[i];
  const cubesLeft = ids.length - 1 - i;
  const remaining = GLOBAL_NODE_LIMIT - sharedBudget.nodes;
  const allowance = Math.min(12000000, Math.max(1000000, remaining - 1000000 * cubesLeft));
  sharedBudget.limit = sharedBudget.nodes + allowance;
  sharedBudget.over = false;
  const text = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim();
  const cube = parseFacelets(text);
  const moves = cube ? solveCube(cube, sharedBudget) : [];
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'solution.txt'), moves.length ? moves.map(moveName).join(' ') + '\n' : '\n');
}
