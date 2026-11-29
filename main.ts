// Two-phase Rubik's Cube solver, written from scratch.
// Engine in both phases is IDA* guided by pattern databases.
//   Phase 1: IDA* (18 moves) to the subgroup G1 = <U,D,R2,L2,F2,B2>, i.e. corners oriented,
//            edges oriented, slice edges (FR,FL,BL,BR) in the middle layer.
//            Heuristic = max(corner-orientation PDB, edge-orientation PDB, slice PDB).
//   Phase 2: IDA* (10 G1 moves) inside G1 to solved.
//            Heuristic = max(corner-perm PDB, U/D-edge-perm PDB, slice-edge-perm PDB),
//            all computed with G1 moves only.
// Several phase-1 solutions are tried (increasing length) and the shortest total kept.
// Deterministic: fixed node budgets only, no clock, no randomness, no environment.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// ---------- cube definitions (move definitions per kit cube.mjs) ----------
const FACES = 'URFDLB';
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
function composeMove(A, B) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let t = 0; t < 8; t++) { cp[t] = A.cp[B.cp[t]]; co[t] = (A.co[B.cp[t]] + B.co[t]) % 3; }
  for (let t = 0; t < 12; t++) { ep[t] = A.ep[B.ep[t]]; eo[t] = (A.eo[B.ep[t]] + B.eo[t]) % 2; }
  return { cp, co, ep, eo };
}
const IDM = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
const MOVES = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) {
  let m = IDM;
  for (let k = 0; k <= p; k++) m = composeMove(m, BASIC[f]);
  MOVES.push(m);
}
const CP = MOVES.map((m) => m.cp), CO = MOVES.map((m) => m.co);
const EP = MOVES.map((m) => m.ep), EO = MOVES.map((m) => m.eo);
const INV = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) INV.push(f * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1));
const INVEP = EP.map((ep) => { const inv = new Array(12); for (let t = 0; t < 12; t++) inv[ep[t]] = t; return inv; });
const OPP = [3, 4, 5, 0, 1, 2];
function moveName(m) { return FACES[(m / 3) | 0] + (m % 3 === 0 ? '' : m % 3 === 1 ? '2' : "'"); }
// G1 moves: U,U2,U',D,D2,D',R2,L2,F2,B2
const G1 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---------- combinatorics ----------
const BINOM = [];
for (let n = 0; n <= 12; n++) { BINOM[n] = []; for (let k = 0; k <= 12; k++) BINOM[n][k] = (k === 0 || k === n) ? 1 : (n < k ? 0 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]); }
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function lehmerEncode(arr, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) c++; idx = idx * (n - i) + c; }
  return idx;
}
function lehmerDecode(idx, n, out) {
  out = out || new Array(n);
  const used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const d = (idx / f) | 0; idx %= f; let c = -1; for (let v = 0; v < n; v++) if (!used[v]) { c++; if (c === d) { out[i] = v; used[v] = true; break; } } }
  return out;
}
function combRank(sortedPos, k) { let r = 0; for (let i = 0; i < k; i++) r += BINOM[sortedPos[i]][i + 1]; return r; }
function combUnrank(rank, k, out) {
  out = out || new Array(k);
  let r = rank;
  for (let i = k - 1; i >= 0; i--) { let p = i; while (BINOM[p + 1][i + 1] <= r) p++; out[i] = p; r -= BINOM[p][i + 1]; }
  return out;
}
function edgeSetEncode(pos, tracked, k) {
  const ps = tracked.map((e) => pos[e]);
  const sorted = ps.slice().sort((a, b) => a - b);
  const comb = combRank(sorted, k);
  const permArr = sorted.map((s) => ps.indexOf(s));
  return comb * FACT[k] + lehmerEncode(permArr, k);
}
function edgeSetDecode(idx, tracked, k) {
  const perm = idx % FACT[k]; const comb = (idx / FACT[k]) | 0;
  const sortedPos = combUnrank(comb, k);
  const order = lehmerDecode(perm, k);
  const pos = new Array(12).fill(-1);
  for (let j = 0; j < k; j++) pos[tracked[order[j]]] = sortedPos[j];
  return pos;
}

// ---------- coordinate encode/decode ----------
function cpEncode(cp) { return lehmerEncode(cp, 8); }
function cpDecode(idx) { return lehmerDecode(idx, 8); }
function coEncode(co) { let idx = 0; for (let i = 0; i < 7; i++) idx = idx * 3 + co[i]; return idx; }
function coDecode(idx) { const co = new Array(8); let s = 0; for (let i = 6; i >= 0; i--) { co[i] = idx % 3; idx = (idx / 3) | 0; s += co[i]; } co[7] = (3 - (s % 3)) % 3; return co; }
function eoEncode(eo) { let idx = 0; for (let i = 0; i < 11; i++) idx = idx * 2 + eo[i]; return idx; }
function eoDecode(idx) { const eo = new Array(12); let s = 0; for (let i = 10; i >= 0; i--) { eo[i] = idx % 2; idx = (idx / 2) | 0; s += eo[i]; } eo[11] = s % 2; return eo; }
// U/D-edge permutation: edges 0..7 among slots 0..7 (in G1 they never leave these slots)
function edgeUDEncode(pos) {
  const arr = new Array(8);
  for (let e = 0; e < 8; e++) arr[e] = pos[e];
  return lehmerEncode(arr, 8);
}
function edgeUDDecode(idx) {
  const arr = lehmerDecode(idx, 8);
  const pos = new Array(12).fill(-1);
  for (let e = 0; e < 8; e++) pos[e] = arr[e];
  return pos;
}
// slice-edge permutation: edges 8..11 among slots 8..11
function sliceEdgeEncode(pos) {
  const arr = new Array(4);
  for (let j = 0; j < 4; j++) arr[j] = pos[8 + j] - 8;
  return lehmerEncode(arr, 4);
}
function sliceEdgeDecode(idx) {
  const arr = lehmerDecode(idx, 4);
  const pos = new Array(12).fill(-1);
  for (let j = 0; j < 4; j++) pos[8 + j] = arr[j] + 8;
  return pos;
}

// ---------- facelet parsing ----------
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
function parseFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const cols = [s[CORNER_FACELET[i][0]], s[CORNER_FACELET[i][1]], s[CORNER_FACELET[i][2]]].sort().join('');
    const c = CORNER_COLOR.findIndex((cc) => cc.split('').sort().join('') === cols);
    if (c < 0) throw new Error('bad corner at ' + i);
    cp[i] = c;
    co[i] = [0, 1, 2].find((n) => s[CORNER_FACELET[i][n]] === CORNER_COLOR[c][0]);
  }
  for (let i = 0; i < 12; i++) {
    const cols = [s[EDGE_FACELET[i][0]], s[EDGE_FACELET[i][1]]].sort().join('');
    const e = EDGE_COLOR.findIndex((ec) => ec.split('').sort().join('') === cols);
    if (e < 0) throw new Error('bad edge at ' + i);
    ep[i] = e;
    eo[i] = s[EDGE_FACELET[i][0]] === EDGE_COLOR[e][0] ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

// ---------- move tables ----------
const SLICE = [8, 9, 10, 11];
const SOLVED_POS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
let cpMove, coMove, eoMove, sliceMove, edgeUDMove, sliceEdgeMove;
function buildMoveTables() {
  cpMove = new Uint16Array(40320 * 18);
  for (let idx = 0; idx < 40320; idx++) {
    const d = cpDecode(idx);
    for (let m = 0; m < 18; m++) { const n = new Array(8); for (let t = 0; t < 8; t++) n[t] = d[CP[m][t]]; cpMove[idx * 18 + m] = lehmerEncode(n, 8); }
  }
  coMove = new Uint16Array(2187 * 18);
  for (let idx = 0; idx < 2187; idx++) {
    const d = coDecode(idx);
    for (let m = 0; m < 18; m++) { const n = new Array(8); for (let t = 0; t < 8; t++) n[t] = (d[CP[m][t]] + CO[m][t]) % 3; coMove[idx * 18 + m] = coEncode(n); }
  }
  eoMove = new Uint16Array(2048 * 18);
  for (let idx = 0; idx < 2048; idx++) {
    const d = eoDecode(idx);
    for (let m = 0; m < 18; m++) { const n = new Array(12); for (let t = 0; t < 12; t++) n[t] = (d[EP[m][t]] + EO[m][t]) % 2; eoMove[idx * 18 + m] = eoEncode(n); }
  }
  sliceMove = new Uint16Array(11880 * 18);
  for (let idx = 0; idx < 11880; idx++) {
    const pos = edgeSetDecode(idx, SLICE, 4);
    for (let m = 0; m < 18; m++) {
      const np = new Array(12).fill(-1);
      for (const e of SLICE) np[e] = INVEP[m][pos[e]];
      sliceMove[idx * 18 + m] = edgeSetEncode(np, SLICE, 4);
    }
  }
  edgeUDMove = new Uint16Array(40320 * 18);
  for (let idx = 0; idx < 40320; idx++) {
    const pos = edgeUDDecode(idx);
    for (let m = 0; m < 18; m++) {
      const np = new Array(12).fill(-1);
      for (let e = 0; e < 8; e++) np[e] = INVEP[m][pos[e]];
      edgeUDMove[idx * 18 + m] = edgeUDEncode(np);
    }
  }
  sliceEdgeMove = new Uint16Array(24 * 18);
  for (let idx = 0; idx < 24; idx++) {
    const pos = sliceEdgeDecode(idx);
    for (let m = 0; m < 18; m++) {
      const np = new Array(12).fill(-1);
      for (let j = 0; j < 4; j++) np[8 + j] = INVEP[m][pos[8 + j]];
      sliceEdgeMove[idx * 18 + m] = sliceEdgeEncode(np);
    }
  }
}

// ---------- PDBs (BFS) ----------
function buildPDB(moveFn, nStates, startIdx) {
  const dist = new Uint8Array(nStates).fill(255);
  const q = new Int32Array(nStates);
  dist[startIdx] = 0; q[0] = startIdx;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++]; const d = dist[s] + 1;
    for (let m = 0; m < 18; m++) { const ns = moveFn(s, m); if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; } }
  }
  return dist;
}
function buildPDBG1(moveFn, nStates, startIdx) {
  const dist = new Uint8Array(nStates).fill(255);
  const q = new Int32Array(nStates);
  dist[startIdx] = 0; q[0] = startIdx;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++]; const d = dist[s] + 1;
    for (const m of G1) { const ns = moveFn(s, m); if (dist[ns] === 255) { dist[ns] = d; q[tail++] = ns; } }
  }
  return dist;
}
let coPDB, eoPDB, cpPDB2, edgeUDPDB, sliceEdgePDB, sliceCombPDB, sliceCombMove, jointTSPDB, jointFSPDB, jointCPSEPDB, jointEUDSEPDB;
function buildPDBs() {
  coPDB = buildPDB((s, m) => coMove[s * 18 + m], 2187, 0);
  eoPDB = buildPDB((s, m) => eoMove[s * 18 + m], 2048, 0);
  sliceCombMove = new Uint16Array(495 * 18);
  for (let idx = 0; idx < 495; idx++) {
    const positions = combUnrank(idx, 4);
    for (let m = 0; m < 18; m++) {
      const np = positions.map((s) => INVEP[m][s]).sort((a, b) => a - b);
      sliceCombMove[idx * 18 + m] = combRank(np, 4);
    }
  }
  sliceCombPDB = buildPDB((s, m) => sliceCombMove[s * 18 + m], 495, 494);
  // Joint PDBs: (sliceComb, twist) and (sliceComb, flip) — stronger than the separate maxima.
  jointTSPDB = buildPDB((s, m) => {
    const sc = (s / 2187) | 0, tw = s % 2187;
    return sliceCombMove[sc * 18 + m] * 2187 + coMove[tw * 18 + m];
  }, 495 * 2187, 494 * 2187 + 0);
  jointFSPDB = buildPDB((s, m) => {
    const sc = (s / 2048) | 0, fl = s % 2048;
    return sliceCombMove[sc * 18 + m] * 2048 + eoMove[fl * 18 + m];
  }, 495 * 2048, 494 * 2048 + 0);
  cpPDB2 = buildPDBG1((s, m) => cpMove[s * 18 + m], 40320, 0);
  edgeUDPDB = buildPDBG1((s, m) => edgeUDMove[s * 18 + m], 40320, 0);
  sliceEdgePDB = buildPDBG1((s, m) => sliceEdgeMove[s * 18 + m], 24, 0);
  // Phase-2 joint PDBs: (corner perm, slice-edge perm) and (U/D-edge perm, slice-edge perm).
  jointCPSEPDB = buildPDBG1((s, m) => {
    const cp = (s / 24) | 0, se = s % 24;
    return cpMove[cp * 18 + m] * 24 + sliceEdgeMove[se * 18 + m];
  }, 40320 * 24, 0);
  jointEUDSEPDB = buildPDBG1((s, m) => {
    const eud = (s / 24) | 0, se = s % 24;
    return edgeUDMove[eud * 18 + m] * 24 + sliceEdgeMove[se * 18 + m];
  }, 40320 * 24, 0);
}
function arrMax(a) { let m = 0; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m; }
function arrUnvisited(a) { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] === 255) n++; return n; }

// ---------- search state ----------
function coordsOf(cube) {
  const pos = new Array(12).fill(-1);
  for (let i = 0; i < 12; i++) pos[cube.ep[i]] = i;
  return {
    cp: cpEncode(cube.cp), co: coEncode(cube.co), eo: eoEncode(cube.eo),
    sl: edgeSetEncode(pos, SLICE, 4),
  };
}
// Phase-2 start coords from cubie arrays (cube is in G1: co/eo zero, slice edges in middle layer).
function phase2Coords(cube) {
  const pos = new Array(12).fill(-1);
  for (let i = 0; i < 12; i++) pos[cube.ep[i]] = i;
  return { cp: cpEncode(cube.cp), eud: edgeUDEncode(pos), se: sliceEdgeEncode(pos) };
}
function applyMove1(st, m) {
  // Phase 1 moves (all 18): only coords valid under every move; cp is NOT tracked here
  // (phase 2's cp is recomputed from the cubie arrays after phase 1).
  st.co = coMove[st.co * 18 + m];
  st.eo = eoMove[st.eo * 18 + m];
  st.sl = sliceMove[st.sl * 18 + m];
}
function applyMove2(st, m) {
  // Phase 2 moves (G1 only): eud/se stay within their slot sets, so table updates are exact.
  st.cp = cpMove[st.cp * 18 + m];
  st.eud = edgeUDMove[st.eud * 18 + m];
  st.se = sliceEdgeMove[st.se * 18 + m];
}
// Apply a move to full cubie arrays (used only to replay short phase-1 solutions).
function applyCube(c, m) {
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let t = 0; t < 8; t++) { ncp[t] = c.cp[CP[m][t]]; nco[t] = (c.co[CP[m][t]] + CO[m][t]) % 3; }
  for (let t = 0; t < 12; t++) { nep[t] = c.ep[EP[m][t]]; neo[t] = (c.eo[EP[m][t]] + EO[m][t]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
  return c;
}
function h1(st) {
  const sc = (st.sl / 24) | 0;
  let h = coPDB[st.co];
  const a = eoPDB[st.eo]; if (a > h) h = a;
  const b = sliceCombPDB[sc]; if (b > h) h = b;
  const c = jointTSPDB[sc * 2187 + st.co]; if (c > h) h = c;
  const d = jointFSPDB[sc * 2048 + st.eo]; if (d > h) h = d;
  return h;
}
function h2(st) {
  let h = cpPDB2[st.cp];
  const a = edgeUDPDB[st.eud]; if (a > h) h = a;
  const b = sliceEdgePDB[st.se]; if (b > h) h = b;
  const c = jointCPSEPDB[st.cp * 24 + st.se]; if (c > h) h = c;
  const d = jointEUDSEPDB[st.eud * 24 + st.se]; if (d > h) h = d;
  return h;
}

// ---------- IDA* ----------
let NODES = 0, NODE_LIMIT = 0;
const FOUND = -1, ABORT = -2;
let curPath = [];
// Generic DFS: goal test fn, heuristic fn, move list, bound. Collects solutions into `sols` when collect=true.
function dfs(st, g, bound, lastFace, moves, hFn, goalFn, sols, maxSols) {
  if (++NODES > NODE_LIMIT) return ABORT;
  const h = hFn(st);
  const f = g + h;
  if (f > bound) return f;
  if (h === 0 && goalFn(st)) {
    if (sols) { sols.push(curPath.slice(0, g)); if (sols.length >= maxSols) return ABORT; return 0; }
    return FOUND;
  }
  let min = 1e9;
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === OPP[lastFace] && face < lastFace) continue;
    applyMove1(st, m);
    curPath[g] = m;
    const t = dfs(st, g + 1, bound, face, moves, hFn, goalFn, sols, maxSols);
    applyMove1(st, INV[m]);
    if (t === FOUND) return FOUND;
    if (t === ABORT) return ABORT;
    if (t === 0) { /* solution recorded, keep searching */ }
    else if (t < min) min = t;
  }
  return min;
}
const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
function inG1(st) { return st.co === 0 && st.eo === 0 && ((st.sl / 24) | 0) === 494; }
function solved2(st) { return st.cp === 0 && st.eud === 0 && st.se === 0; }
let phase2Path = [];
// Phase-2 DFS with move ordering: try G1 moves with lowest child heuristic first.
function dfs2(st, g, bound, lastFace) {
  if (++NODES > NODE_LIMIT) return ABORT;
  const h = h2(st);
  const f = g + h;
  if (f > bound) return f;
  if (h === 0 && solved2(st)) { phase2Path = curPath.slice(0, g); return FOUND; }
  const cands = [];
  for (const m of G1) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === OPP[lastFace] && face < lastFace) continue;
    applyMove2(st, m);
    cands.push([h2(st), m]);
    applyMove2(st, INV[m]);
  }
  cands.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  let min = 1e9;
  for (const [, m] of cands) {
    const face = (m / 3) | 0;
    applyMove2(st, m);
    curPath[g] = m;
    const t = dfs2(st, g + 1, bound, face);
    applyMove2(st, INV[m]);
    if (t === FOUND) return FOUND;
    if (t === ABORT) return ABORT;
    if (t < min) min = t;
  }
  return min;
}
function solvePhase2b(st0, nodeLimit, maxLen) {
  const savedLimit = NODE_LIMIT, savedNodes = NODES;
  NODE_LIMIT = savedNodes + nodeLimit;
  const st = { ...st0 };
  let bound = h2(st);
  curPath = new Array(30);
  phase2Path = [];
  while (true) {
    if (maxLen !== undefined && bound >= maxLen) { const n = NODES - savedNodes; NODE_LIMIT = savedLimit; return { moves: null, nodes: n }; }
    const t = dfs2(st, 0, bound, -1);
    if (t === FOUND) { const n = NODES - savedNodes; NODE_LIMIT = savedLimit; return { moves: phase2Path, nodes: n }; }
    if (t === ABORT || t >= 1e9) { const n = NODES - savedNodes; NODE_LIMIT = savedLimit; return { moves: null, nodes: n }; }
    bound = t;
  }
}

// ---------- per-cube solve ----------
function solveCube(cube, nodeBudget) {
  const st0 = coordsOf(cube);
  NODES = 0; NODE_LIMIT = nodeBudget;
  const stats = { p1Nodes: 0, p2Nodes: 0, p1Sols: 0 };
  let best = null; // {moves, total}
  const h1v = h1(st0);
  // Phase-1 lengths ascending from the heuristic lower bound; plain DFS (no move ordering:
  // ordering costs more per node than it saves when collecting several solutions).
  const K = 6144;
  for (let L1 = h1v; L1 <= 12; L1++) {
    if (best && L1 >= best.total) break;
    if (NODES > NODE_LIMIT * 0.8) break;
    const sols = [];
    curPath = new Array(30);
    const st = { ...st0 };
    const t = dfs(st, 0, L1, -1, ALL_MOVES, h1, inG1, sols, K);
    stats.p1Nodes = NODES;
    if (t === ABORT && sols.length === 0 && NODES > NODE_LIMIT) break;
    stats.p1Sols += sols.length;
    // Rank phase-1 solutions by lower bound on total (L1 + h2) so the most promising
    // get a full phase-2 search first.
    const ranked = [];
    for (const p1 of sols) {
      const cube1 = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
      for (const m of p1) applyCube(cube1, m);
      if (cube1.co.some((x) => x !== 0) || cube1.eo.some((x) => x !== 0)) continue;
      const st2 = phase2Coords(cube1);
      ranked.push({ p1, st2, lb: L1 + h2(st2) });
    }
    ranked.sort((a, b) => a.lb - b.lb);
    for (const { p1, st2, lb } of ranked) {
      if (best && lb >= best.total) break;
      // Only accept a phase-2 length that improves the current best total.
      const maxLen = best ? best.total - L1 : undefined;
      const r2 = solvePhase2b(st2, Math.min(1500000, NODE_LIMIT - NODES), maxLen);
      stats.p2Nodes += r2.nodes;
      if (r2.moves) {
        const total = L1 + r2.moves.length;
        if (!best || total < best.total) best = { moves: p1.concat(r2.moves), total };
      }
      if (NODES > NODE_LIMIT) break;
    }
    if (t === ABORT && NODES > NODE_LIMIT) break;
  }
  stats.nodes = NODES;
  return { best, stats };
}

// ---------- main (entry) ----------
// Reads /input/<id>/cube.txt for i001..i010, writes /output/<id>/solution.txt.
// Directories come from MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR (defaults /input, /output).
// Deterministic: every cube gets the same fixed node budget; no clock, no randomness,
// no environment reads besides the two directory variables.
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODE_BUDGET = 25000000;

buildMoveTables();
buildPDBs();

const ids = readdirSync(I).sort();
for (const id of ids) {
  let moves = null;
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = parseFacelets(facelets);
    const r = solveCube(cube, NODE_BUDGET);
    if (r.best) moves = r.best.moves;
  } catch (e) {
    moves = null;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ? moves.map(moveName).join(' ') : '') + '\n');
}
