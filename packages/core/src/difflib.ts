/**
 * Port of the parts of Python's `difflib` used for "did you mean …?" suggestions:
 * `SequenceMatcher.ratio` (without a junk function) and `get_close_matches`.
 */

function longestMatch(
  a: readonly string[], b2j: Map<string, number[]>,
  alo: number, ahi: number, blo: number, bhi: number, b: readonly string[],
): [number, number, number] {
  let besti = alo;
  let bestj = blo;
  let bestsize = 0;
  let j2len = new Map<number, number>();
  for (let i = alo; i < ahi; i++) {
    const newj2len = new Map<number, number>();
    for (const j of b2j.get(a[i] as string) ?? []) {
      if (j < blo) continue;
      if (j >= bhi) break;
      const k = (j2len.get(j - 1) ?? 0) + 1;
      newj2len.set(j, k);
      if (k > bestsize) {
        besti = i - k + 1;
        bestj = j - k + 1;
        bestsize = k;
      }
    }
    j2len = newj2len;
  }
  // Extend over "popular" elements that were removed from b2j (autojunk).
  while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) {
    besti--;
    bestj--;
    bestsize++;
  }
  while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) {
    bestsize++;
  }
  return [besti, bestj, bestsize];
}

/** `SequenceMatcher(None, a, b).ratio()` */
export function ratio(aText: string, bText: string): number {
  const a = Array.from(aText);
  const b = Array.from(bText);
  const b2j = new Map<string, number[]>();
  b.forEach((elt, j) => {
    const list = b2j.get(elt);
    if (list) list.push(j);
    else b2j.set(elt, [j]);
  });
  if (b.length >= 200) {
    const ntest = Math.floor(b.length / 100) + 1;
    for (const [elt, idxs] of [...b2j]) if (idxs.length > ntest) b2j.delete(elt);
  }
  let matches = 0;
  const queue: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  while (queue.length > 0) {
    const [alo, ahi, blo, bhi] = queue.pop() as [number, number, number, number];
    const [i, j, k] = longestMatch(a, b2j, alo, ahi, blo, bhi, b);
    if (k > 0) {
      matches += k;
      if (alo < i && blo < j) queue.push([alo, i, blo, j]);
      if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
    }
  }
  const total = a.length + b.length;
  return total === 0 ? 1 : (2 * matches) / total;
}

function compareCodePoints(x: string, y: string): number {
  const xs = Array.from(x, (c) => c.codePointAt(0) as number);
  const ys = Array.from(y, (c) => c.codePointAt(0) as number);
  for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
    if (xs[i] !== ys[i]) return (xs[i] as number) - (ys[i] as number);
  }
  return xs.length - ys.length;
}

/** `difflib.get_close_matches(word, possibilities, n, cutoff)` */
export function getCloseMatches(
  word: string, possibilities: Iterable<string>, n = 3, cutoff = 0.6,
): string[] {
  const scored: [number, string][] = [];
  for (const x of possibilities) {
    const score = ratio(x, word);
    if (score >= cutoff) scored.push([score, x]);
  }
  scored.sort((p, q) => (q[0] - p[0]) || compareCodePoints(q[1], p[1]));
  return scored.slice(0, n).map(([, x]) => x);
}
