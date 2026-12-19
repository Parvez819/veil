// Makes the built-in Sudoku puzzle bank, graded by how they can be solved.
//   gcc -O3 -o /tmp/gen tools/gen-puzzles.c && /tmp/gen 40 > /tmp/bank.txt
// Output: one "<level> <81 digits, 0 = blank>" line per puzzle.
// Grading:
//   easy    38-42 clues, solvable with singles only
//   medium  32-35 clues, solvable with singles only
//   hard    28-31 clues, needs more than singles, solvable with pairs and locked candidates
//   expert  25-27 clues, needs more than singles
//   master  23-24 clues (minimal), needs more than pairs and locked candidates
//   extreme <=22 clues (minimal), needs more than pairs and locked candidates
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>

static uint64_t rs = 0x9E3779B97F4A7C15ull;
static uint32_t rnd(void) { rs ^= rs << 13; rs ^= rs >> 7; rs ^= rs << 17; return (uint32_t)(rs >> 11); }
static int unitc[27][9], peers[81][20];

static void setup(void) {
  for (int i = 0; i < 9; i++)
    for (int j = 0; j < 9; j++) {
      unitc[i][j] = i * 9 + j;
      unitc[9 + i][j] = j * 9 + i;
      unitc[18 + i][j] = ((i / 3) * 3 + j / 3) * 9 + (i % 3) * 3 + j % 3;
    }
  for (int c = 0; c < 81; c++) {
    int n = 0, r = c / 9, k = c % 9, b = (r / 3) * 3 + k / 3;
    for (int o = 0; o < 81; o++) {
      if (o == c) continue;
      int r2 = o / 9, k2 = o % 9, b2 = (r2 / 3) * 3 + k2 / 3;
      if (r2 == r || k2 == k || b2 == b) peers[c][n++] = o;
    }
  }
}
static int bits(int m) { return __builtin_popcount(m); }

// Count solutions up to limit, with random value order when fill != NULL (for making full grids).
static int cnt_rec(int *g, int limit, int randomize) {
  int best = -1, bm = 0, bc = 10;
  for (int c = 0; c < 81; c++) {
    if (g[c]) continue;
    int used = 0;
    for (int p = 0; p < 20; p++) used |= 1 << g[peers[c][p]];
    int m = (~used) & 0x3FE, n = bits(m);
    if (n < bc) { bc = n; best = c; bm = m; if (n <= 1) break; }
  }
  if (best < 0) return 1;
  if (bc == 0) return 0;
  int vals[9], nv = 0;
  for (int d = 1; d <= 9; d++) if (bm & (1 << d)) vals[nv++] = d;
  if (randomize) for (int i = nv - 1; i > 0; i--) { int j = rnd() % (i + 1), t = vals[i]; vals[i] = vals[j]; vals[j] = t; }
  int total = 0;
  for (int i = 0; i < nv; i++) {
    g[best] = vals[i];
    total += cnt_rec(g, limit - total, randomize);
    if (total >= limit) { if (randomize) return total; g[best] = 0; return total; }
  }
  g[best] = 0;
  return total;
}
static int count(const int *p, int limit) { int g[81]; memcpy(g, p, sizeof g); return cnt_rec(g, limit, 0); }

// Candidate-based logical solver. level 0: singles only. level 1: + locked candidates, naked and hidden pairs.
static void place(int *g, int *cand, int c, int d) {
  g[c] = d; cand[c] = 0;
  for (int p = 0; p < 20; p++) cand[peers[c][p]] &= ~(1 << d);
}
static int logic(const int *p, int level) {
  int g[81], cand[81];
  memcpy(g, p, sizeof g);
  for (int c = 0; c < 81; c++) cand[c] = g[c] ? 0 : 0x3FE;
  for (int c = 0; c < 81; c++) if (g[c]) for (int q = 0; q < 20; q++) cand[peers[c][q]] &= ~(1 << g[c]);
  for (;;) {
    int prog = 0, empty = 0;
    for (int c = 0; c < 81; c++) {
      if (g[c]) continue;
      empty++;
      if (!cand[c]) return -1;
      if (bits(cand[c]) == 1) { place(g, cand, c, __builtin_ctz(cand[c])); prog = 1; }
    }
    if (!empty) return 1;
    if (prog) continue;
    for (int u = 0; u < 27 && !prog; u++)
      for (int d = 1; d <= 9 && !prog; d++) {
        int where = -1, n = 0, have = 0;
        for (int j = 0; j < 9; j++) { int c = unitc[u][j]; if (g[c] == d) have = 1; if (cand[c] & (1 << d)) { n++; where = c; } }
        if (!have && n == 1) { place(g, cand, where, d); prog = 1; }
      }
    if (prog) continue;
    if (level < 1) return 0;
    // locked candidates: a digit confined to one line inside a box (or to one box inside a line)
    for (int b = 18; b < 27 && !prog; b++)
      for (int d = 1; d <= 9 && !prog; d++) {
        int rmask = 0, cmask = 0, any = 0;
        for (int j = 0; j < 9; j++) { int c = unitc[b][j]; if (cand[c] & (1 << d)) { any = 1; rmask |= 1 << (c / 9); cmask |= 1 << (c % 9); } }
        if (!any) continue;
        if (bits(rmask) == 1) { int r = __builtin_ctz(rmask); for (int k = 0; k < 9; k++) { int c = r * 9 + k; int bb = (r / 3) * 3 + k / 3; if (18 + bb != b && (cand[c] & (1 << d))) { cand[c] &= ~(1 << d); prog = 1; } } }
        if (bits(cmask) == 1) { int k = __builtin_ctz(cmask); for (int r = 0; r < 9; r++) { int c = r * 9 + k; int bb = (r / 3) * 3 + k / 3; if (18 + bb != b && (cand[c] & (1 << d))) { cand[c] &= ~(1 << d); prog = 1; } } }
      }
    if (prog) continue;
    for (int u = 0; u < 18 && !prog; u++)
      for (int d = 1; d <= 9 && !prog; d++) {
        int bmask = 0, any = 0;
        for (int j = 0; j < 9; j++) { int c = unitc[u][j]; if (cand[c] & (1 << d)) { any = 1; bmask |= 1 << ((c / 9 / 3) * 3 + (c % 9) / 3); } }
        if (!any || bits(bmask) != 1) continue;
        int bx = __builtin_ctz(bmask);
        for (int j = 0; j < 9; j++) {
          int c = unitc[18 + bx][j], inu = 0;
          for (int q = 0; q < 9; q++) if (unitc[u][q] == c) inu = 1;
          if (!inu && (cand[c] & (1 << d))) { cand[c] &= ~(1 << d); prog = 1; }
        }
      }
    if (prog) continue;
    // naked pairs
    for (int u = 0; u < 27 && !prog; u++)
      for (int a = 0; a < 9 && !prog; a++) {
        int ca = unitc[u][a]; if (bits(cand[ca]) != 2) continue;
        for (int b2 = a + 1; b2 < 9 && !prog; b2++) {
          int cb = unitc[u][b2]; if (cand[cb] != cand[ca]) continue;
          for (int j = 0; j < 9; j++) { int c = unitc[u][j]; if (c != ca && c != cb && (cand[c] & cand[ca])) { cand[c] &= ~cand[ca]; prog = 1; } }
        }
      }
    if (prog) continue;
    // hidden pairs
    for (int u = 0; u < 27 && !prog; u++) {
      int pos[10] = {0};
      for (int d = 1; d <= 9; d++) for (int j = 0; j < 9; j++) if (cand[unitc[u][j]] & (1 << d)) pos[d] |= 1 << j;
      for (int d1 = 1; d1 <= 9 && !prog; d1++) {
        if (bits(pos[d1]) != 2) continue;
        for (int d2 = d1 + 1; d2 <= 9 && !prog; d2++) {
          if (pos[d2] != pos[d1]) continue;
          int keep = (1 << d1) | (1 << d2);
          for (int j = 0; j < 9; j++) if (pos[d1] & (1 << j)) { int c = unitc[u][j]; if (cand[c] & ~keep) { cand[c] &= keep; prog = 1; } }
        }
      }
    }
    if (!prog) return 0;
  }
}

static void full_grid(int *g) { memset(g, 0, 81 * sizeof(int)); cnt_rec(g, 1, 1); }
static int clues(const int *g) { int n = 0; for (int c = 0; c < 81; c++) n += g[c] != 0; return n; }
// Remove clues in random order while the solution stays unique; stop at target (0 = go all the way).
static void dig(int *g, int target) {
  int ord[81]; for (int i = 0; i < 81; i++) ord[i] = i;
  for (int i = 80; i > 0; i--) { int j = rnd() % (i + 1), t = ord[i]; ord[i] = ord[j]; ord[j] = t; }
  for (int i = 0; i < 81; i++) {
    if (target && clues(g) <= target) return;
    int c = ord[i], v = g[c]; g[c] = 0;
    if (count(g, 2) != 1) g[c] = v;
  }
}

int main(int argc, char **argv) {
  int want = argc > 1 ? atoi(argv[1]) : 40;
  if (argc > 2) rs ^= (uint64_t)atoll(argv[2]) * 0x2545F4914F6CDD1Dull;
  setup();
  const char *names[6] = { "easy", "medium", "hard", "expert", "master", "extreme" };
  static char seen[200000][82]; int nseen = 0;
  for (int L = 0; L < 6; L++) {
    int got = 0;
    while (got < want) {
      int g[81]; full_grid(g);
      int lo, hi;
      switch (L) {
        case 0: lo = 38; hi = 42; dig(g, lo + rnd() % 5); break;
        case 1: lo = 32; hi = 35; dig(g, lo + rnd() % 4); break;
        case 2: lo = 28; hi = 31; dig(g, lo + rnd() % 4); break;
        case 3: lo = 25; hi = 27; dig(g, lo + rnd() % 3); break;
        case 4: lo = 23; hi = 24; dig(g, 0); break;
        default: lo = 17; hi = 22; dig(g, 0); break;
      }
      int n = clues(g);
      if (n < lo || n > hi) continue;
      int s = logic(g, 0), m = logic(g, 1);
      int ok = L <= 1 ? s == 1 : L == 2 ? (s != 1 && m == 1) : L == 3 ? s != 1 : m != 1;
      if (!ok) continue;
      char out[82]; for (int c = 0; c < 81; c++) out[c] = '0' + g[c]; out[81] = 0;
      int dup = 0; for (int k = 0; k < nseen; k++) if (!strcmp(seen[k], out)) { dup = 1; break; }
      if (dup) continue;
      strcpy(seen[nseen++], out);
      printf("%s %s\n", names[L], out);
      got++;
    }
    fflush(stdout);
  }
  return 0;
}
