/* Three-way merge of page text, line by line.
   Two people start from the same version (base) and each saves their own edit (mine, theirs).
   Changes to different lines are combined; two additions at the same place are both kept.
   Where both changed the same lines differently, mine wins and `clash` is true, so the caller can keep theirs elsewhere. */
(function (root) {
  // Lines of `a` that stay in `b`, as [index in a, index in b] pairs in order (longest common subsequence).
  function common(a, b) {
    let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
    let e = 0; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
    const A = a.slice(s, a.length - e), B = b.slice(s, b.length - e), n = A.length, m = B.length;
    const out = []; for (let i = 0; i < s; i++) out.push([i, i]);
    if (n && m) {
      const L = new Uint32Array((n + 1) * (m + 1)), w = m + 1;
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      for (let i = 0, j = 0; i < n && j < m;) {
        if (A[i] === B[j]) {out.push([s + i, s + j]); i++; j++} else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++; else j++;
      }
    }
    for (let i = 0; i < e; i++) out.push([a.length - e + i, b.length - e + i]);
    return out;
  }
  // What one side changed: base lines [from, to) replaced by `lines`.
  function hunks(base, side) {
    const out = []; let pa = 0, pb = 0;
    for (const [i, j] of [...common(base, side), [base.length, side.length]]) {
      if (i > pa || j > pb) out.push({from: pa, to: i, lines: side.slice(pb, j)});
      pa = i + 1; pb = j + 1;
    }
    return out;
  }
  const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);

  function merge3(base, mine, theirs) {
    base = String(base ?? ''); mine = String(mine ?? ''); theirs = String(theirs ?? '');
    if (mine === theirs || theirs === base) return {text: mine, clash: false};
    if (mine === base) return {text: theirs, clash: false};
    // Both wrote on an empty page: keep both texts.
    if (!base.trim()) return {text: mine + '\n' + theirs, clash: false};
    const B = base.split('\n'), M = hunks(B, mine.split('\n')), T = hunks(B, theirs.split('\n'));
    const out = []; let pos = 0, i = 0, j = 0, clash = false;
    while (i < M.length || j < T.length) {
      // Take the next change by position, plus every change on either side that overlaps it.
      let from, to; const m = [], t = [];
      const first = j >= T.length || (i < M.length && M[i].from <= T[j].from) ? M[i] : T[j];
      from = first.from; to = first.to;
      for (let grew = true; grew;) {
        grew = false;
        while (i < M.length && overlap(M[i], from, to)) {m.push(M[i]); to = Math.max(to, M[i].to); i++; grew = true}
        while (j < T.length && overlap(T[j], from, to)) {t.push(T[j]); to = Math.max(to, T[j].to); j++; grew = true}
      }
      for (; pos < from; pos++) out.push(B[pos]);
      const side = hs => {const r = []; let p = from; for (const h of hs) {for (; p < h.from; p++) r.push(B[p]); r.push(...h.lines); p = h.to} for (; p < to; p++) r.push(B[p]); return r};
      if (!t.length) out.push(...side(m));
      else if (!m.length) out.push(...side(t));
      else {
        const a = side(m), b = side(t);
        if (same(a, b)) out.push(...a);
        // Both only added lines at the same spot: keep both additions.
        else if (from === to) out.push(...a, ...b);
        else {out.push(...a); clash = true}
      }
      pos = to;
    }
    for (; pos < B.length; pos++) out.push(B[pos]);
    return {text: out.join('\n'), clash};
    // Does change h touch the region [from, to)? An addition (from === to) at the start of a region counts as touching it.
    function overlap(h, from, to) {
      if (h.from === h.to) return from === to ? h.from === from : h.from >= from && h.from < to;
      return from === to ? h.from <= from && h.to > from : h.from < to && h.to > from;
    }
  }
  root.Merge = {merge3};
})(typeof window !== 'undefined' ? window : globalThis);
