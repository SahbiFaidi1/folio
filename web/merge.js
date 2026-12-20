/* Three-way merge of page text. Used in the browser and on the server (the same file).
   Two people start from the same version (base) and each saves their own edit (mine, theirs).
   - Changes to different lines are combined; two additions at the same place are both kept.
   - Where both changed the same lines, the words are merged: two people editing different words of one
     paragraph both keep their edits.
   - Only where both changed the very same words is there a clash. Then both versions are kept, mine first,
     and `clash` is true so the caller can tell the people involved. Nothing anyone typed is dropped. */
(function (root) {
  // Items of `a` that stay in `b`, as [index in a, index in b] pairs in order (longest common subsequence).
  function common(a, b) {
    let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
    let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
    const A = a.slice(s, a.length - e), B = b.slice(s, b.length - e), n = A.length, m = B.length;
    const out = []; for (let i = 0; i < s; i++) out.push([i, i]);
    // Past this size the comparison would take too long and too much memory: the middle counts as changed
    // (both versions are then kept, nothing is lost).
    if (n && m && n * m <= 25e6) {
      const L = new Uint32Array((n + 1) * (m + 1)), w = m + 1;
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      for (let i = 0, j = 0; i < n && j < m;) {
        if (A[i] === B[j]) {out.push([s + i, s + j]); i++; j++} else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++; else j++;
      }
    }
    for (let i = 0; i < e; i++) out.push([a.length - e + i, b.length - e + i]);
    return out;
  }
  // What one side changed: base items [from, to) replaced by `items`.
  function hunks(base, side) {
    const out = []; let pa = 0, pb = 0;
    for (const [i, j] of [...common(base, side), [base.length, side.length]]) {
      if (i > pa || j > pb) out.push({from: pa, to: i, items: side.slice(pb, j)});
      pa = i + 1; pb = j + 1;
    }
    return out;
  }
  const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
  // Does change h touch the region [from, to)? An addition (from === to) at the start of a region counts as touching it.
  function overlap(h, from, to) {
    if (h.from === h.to) return from === to ? h.from === from : h.from >= from && h.from < to;
    return from === to ? h.from <= from && h.to > from : h.from < to && h.to > from;
  }

  // Merges two edits of the sequence B. decide(region, a, b) settles a region both changed differently:
  // it returns the items to keep, or null when it cannot (then both versions are kept and it counts as a clash).
  function mergeSeq(B, mine, theirs, decide) {
    const M = hunks(B, mine), T = hunks(B, theirs);
    const out = []; let pos = 0, i = 0, j = 0, clash = false;
    while (i < M.length || j < T.length) {
      // Take the next change by position, plus every change on either side that overlaps it.
      const m = [], t = [];
      const first = j >= T.length || (i < M.length && M[i].from <= T[j].from) ? M[i] : T[j];
      const from = first.from; let to = first.to;
      for (let grew = true; grew;) {
        grew = false;
        while (i < M.length && overlap(M[i], from, to)) {m.push(M[i]); to = Math.max(to, M[i].to); i++; grew = true}
        while (j < T.length && overlap(T[j], from, to)) {t.push(T[j]); to = Math.max(to, T[j].to); j++; grew = true}
      }
      for (; pos < from; pos++) out.push(B[pos]);
      const side = hs => {const r = []; let p = from; for (const h of hs) {for (; p < h.from; p++) r.push(B[p]); r.push(...h.items); p = h.to} for (; p < to; p++) r.push(B[p]); return r};
      if (!t.length) out.push(...side(m));
      else if (!m.length) out.push(...side(t));
      else {
        const a = side(m), b = side(t);
        if (same(a, b)) out.push(...a);
        else if (from === to) out.push(...a, ...b);   // both only added at the same spot: keep both additions
        else {const r = decide(B.slice(from, to), a, b); if (r) out.push(...r); else {out.push(...a, ...b); clash = true}}
      }
      pos = to;
    }
    for (; pos < B.length; pos++) out.push(B[pos]);
    return {items: out, clash};
  }

  // Words and the spaces between them, so a merge inside a line keeps the spacing exactly.
  const words = s => s.match(/\s+|[^\s]+/g) || [];
  const MAX_WORDS = 4000;   // a longer region is kept as two versions rather than compared word by word
  function mergeWords(baseLines, a, b) {
    const x = words(baseLines.join('\n')), y = words(a.join('\n')), z = words(b.join('\n'));
    if (x.length > MAX_WORDS || y.length > MAX_WORDS || z.length > MAX_WORDS) return null;
    const r = mergeSeq(x, y, z, () => null);
    return r.clash ? null : r.items.join('').split('\n');
  }

  function merge3(base, mine, theirs) {
    base = String(base ?? ''); mine = String(mine ?? ''); theirs = String(theirs ?? '');
    if (mine === theirs || theirs === base) return {text: mine, clash: false};
    if (mine === base) return {text: theirs, clash: false};
    // Both wrote on an empty page: keep both texts.
    if (!base.trim()) return {text: mine + '\n' + theirs, clash: false};
    const r = mergeSeq(base.split('\n'), mine.split('\n'), theirs.split('\n'), mergeWords);
    return {text: r.items.join('\n'), clash: r.clash};
  }
  root.Merge = {merge3};
})(typeof window !== 'undefined' ? window : globalThis);
