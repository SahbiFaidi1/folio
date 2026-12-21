// Older database documents keep some rows inline. Expand the dictionary format so an
// audience-filtered response need not send hidden titles or cell values in the dictionaries.
const list = a => Array.isArray(a) ? a : [];
const parse = x => {try {return typeof x === 'string' ? JSON.parse(x) : x} catch {return null}};
export function* embeddedRows(db, data, includeSources = true) {
  if (includeSources) for (const [src,s] of list(parse(data?.sources)).entries()) {
    for (const r of list(s?.rows)) if (typeof r?.id === 'string') yield {...r,db,src};
  }
  const t = parse(data?.seedRows);
  if (Array.isArray(t)) {for (const r of t) if (typeof r?.id === 'string') yield {...r,db}; return}
  for (const [i,v] of list(t?.rows).entries()) {
    if (!Array.isArray(v)) continue;
    const [suffix,name,icon,src,...cells] = t.fmt === 2 ? [String(i),v[0],null,0,...v.slice(1)] : v;
    const props = Object.fromEntries(list(t.cols).flatMap((k,n) => cells[n] == null ? [] : [[k,t.dicts?.[k]?.[cells[n]] ?? cells[n]]]));
    yield {id:(t.idp || '') + suffix, db, src:src || 0, title:t.titles?.[name] ?? name, icon, props};
  }
}
