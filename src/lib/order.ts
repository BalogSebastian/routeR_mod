/**
 * A megállók legjobb sorrendje: az indulás (0) és az érkezés (n−1) a helyén marad, a köztes megállók
 * sorrendjét keressük úgy, hogy az összköltség (idő vagy km, akár irányfüggő) a legkisebb legyen.
 * Pontos megoldás (Held–Karp), legfeljebb 12 köztes megállóra – nem közelítés.
 */
export function bestOrder(m: number[][]): { order: number[]; cost: number; before: number } {
  const n = m.length;
  const idle = Array.from({ length: n }, (_, i) => i);
  const along = (o: number[]) => o.slice(1).reduce((s, x, i) => s + m[o[i]][x], 0);
  const before = along(idle);
  const k = n - 2;
  if (k < 2 || k > 12) return { order: idle, cost: before, before };
  const full = 1 << k;
  // dp[mask][j]: az indulásból a mask megállóit érintve a j-edikben végezve
  const dp = new Float64Array(full * k).fill(Infinity);
  const from = new Int8Array(full * k).fill(-1);
  for (let j = 0; j < k; j++) dp[(1 << j) * k + j] = m[0][j + 1];
  for (let mask = 1; mask < full; mask++) {
    for (let j = 0; j < k; j++) {
      const c = dp[mask * k + j];
      if (!(mask & (1 << j)) || c === Infinity) continue;
      for (let t = 0; t < k; t++) {
        if (mask & (1 << t)) continue;
        const nm = mask | (1 << t), v = c + m[j + 1][t + 1];
        if (v < dp[nm * k + t]) { dp[nm * k + t] = v; from[nm * k + t] = j; }
      }
    }
  }
  let best = Infinity, last = -1;
  for (let j = 0; j < k; j++) { const v = dp[(full - 1) * k + j] + m[j + 1][n - 1]; if (v < best) { best = v; last = j; } }
  if (last < 0 || !(best < before * 0.995)) return { order: idle, cost: before, before };
  const mid: number[] = [];
  for (let mask = full - 1, j = last; j >= 0;) { mid.unshift(j + 1); const p = from[mask * k + j]; mask &= ~(1 << j); j = p; }
  return { order: [0, ...mid, n - 1], cost: best, before };
}
