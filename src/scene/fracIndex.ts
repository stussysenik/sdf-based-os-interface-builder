// Fractional indexing — the trick that lets us reorder siblings without
// renumbering anyone else, and (later) reconcile concurrent reorders from two
// collaborators without a conflict. Instead of an integer position, every node
// carries an `order` STRING. To drop something between A and B you mint a new
// string that sorts lexicographically between their two strings — no neighbor
// has to move. Because the keys are plain strings compared the same way on
// every machine, two clients that independently insert "between A and B" land
// on stable, mergeable positions. That is exactly the property Yjs wants in
// Group 9, so we adopt it now rather than retrofit it later.
//
// The alphabet must be listed in ascending character-code order so that string
// comparison and digit value agree. '0'(48) < 'A'(65) < 'a'(97), so:
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = ALPHABET.length; // 62

/**
 * Return a string strictly between `lo` and `hi` (exclusive on both ends).
 * `lo` is the lower bound ('' means "smaller than anything"); `hi === null`
 * means "larger than anything" (open upper end). Precondition: lo < hi.
 *
 * The walk compares the two bounds digit by digit. While the digits match we
 * copy them into a shared prefix. At the first digit where they differ:
 *   - if there is room between them (gap > 1), pick the midpoint digit and stop;
 *   - if they are adjacent, copy lo's digit and continue *deeper*, now with the
 *     upper bound open — i.e. find a value just above lo's remaining tail. That
 *     descent always terminates because once lo runs out its digit reads as 0,
 *     and 0..BASE always has room for a midpoint.
 */
function midpoint(lo: string, hi: string | null): string {
  let prefix = '';
  let i = 0;
  // `hi` can flip to null mid-walk once we commit to staying just above `lo`.
  let upper = hi;
  for (;;) {
    const l = i < lo.length ? ALPHABET.indexOf(lo[i]) : 0;
    const h = upper && i < upper.length ? ALPHABET.indexOf(upper[i]) : BASE;
    if (l === h) {
      prefix += ALPHABET[l];
      i++;
      continue;
    }
    if (h - l > 1) {
      const mid = Math.floor((l + h) / 2);
      return prefix + ALPHABET[mid];
    }
    // Digits are adjacent: keep lo's digit and search just above its tail.
    prefix += ALPHABET[l];
    upper = null;
    i++;
  }
}

/**
 * Mint an order key that sorts strictly between `a` and `b`.
 * Pass `null` for an open end: `keyBetween(null, first)` prepends,
 * `keyBetween(last, null)` appends, `keyBetween(null, null)` seeds an empty list.
 */
export function keyBetween(a: string | null, b: string | null): string {
  if (a !== null && b !== null && a >= b) {
    throw new Error(`keyBetween: lower bound "${a}" must be < upper bound "${b}"`);
  }
  if (a === null && b === null) return ALPHABET[Math.floor(BASE / 2)]; // a roomy middle
  if (a === null) return midpoint('', b);
  return midpoint(a, b); // b may be null (append)
}

/** Generate `count` evenly-spread keys for an initial, ordered list. */
export function initialKeys(count: number): string[] {
  const keys: string[] = [];
  let prev: string | null = null;
  for (let i = 0; i < count; i++) {
    prev = keyBetween(prev, null);
    keys.push(prev);
  }
  return keys;
}
