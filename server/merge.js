// Merging edits made at the same time, on the server. Page text uses the same three-way merge as the browser
// (web/merge.js); everything else merges field by field, so two people changing different properties both win.
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const ctx = {}; ctx.globalThis = ctx;
vm.runInNewContext(readFileSync(new URL('../web/merge.js', import.meta.url), 'utf8'), ctx);
export const merge3 = (base, mine, theirs) => {const r = ctx.Merge.merge3(base, mine, theirs); return {text: String(r.text), clash: !!r.clash}};

const okKey = k => typeof k === 'string' && k !== 'constructor' && k !== 'prototype' && !k.startsWith('__') && k.length <= 200;
const parse = s => {if (s && typeof s === 'object') return s; try {const v = JSON.parse(s || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}} catch {return {}}};

// cur: what is stored now (or null). data: what the browser sends. base: the page text its edit started from.
// fields / props: which fields (and, for a row, which properties) this edit changed; everything else stays as stored.
export function combine(cur, data, {base, fields, props} = {}) {
  if (!cur || cur.moved) return {doc: data, merged: false, clash: false};
  let doc = data, merged = false, clash = false;
  if (Array.isArray(fields)) {
    doc = {...cur};
    for (const k of fields) if (okKey(k)) {if (k in data) doc[k] = data[k]; else delete doc[k]}
    if (Array.isArray(props)) {
      const now = parse(cur.props), mine = parse(data.props);
      for (const k of props) if (okKey(k)) {if (k in mine && mine[k] !== null) now[k] = mine[k]; else delete now[k]}
      doc.props = JSON.stringify(now);
    }
    for (const k of ['updatedAt', 'by']) if (k in data) doc[k] = data[k];
    merged = Object.keys(cur).some(k => k !== 'updatedAt' && k !== 'by' && !fields.includes(k) && JSON.stringify(cur[k]) !== JSON.stringify(data[k]));
  }
  if (typeof base === 'string' && typeof data.content === 'string' && typeof cur.content === 'string' && cur.content !== base && (!Array.isArray(fields) || fields.includes('content'))) {
    const r = merge3(base, data.content, cur.content); doc = {...doc, content: r.text}; merged = true; clash = r.clash;
  }
  return {doc, merged, clash};
}
