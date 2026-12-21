/* Folio editor — pages and databases.
   Seed data: data/pages.json, data/dbs.json, data/users.json (imported content, optional).
   Team edits live in the server's collections (pages, rows, dbs, comments) and override the seed by id. Host services come from platform.js.
   Doc shapes (all written by this page and by the AI through the db tools):
     pages/<id>: {title, icon, cover, parent, parentType:'page'|'database'|null, content (Notion-flavoured markdown), deleted, prev (JSON string), updatedAt, by}
     rows/<id>:  {db, src (source index), title, icon, props (JSON string: {Prop: value}), deleted, order, updatedAt, by}
     dbs/<id>:   {title, icon, parent, inline, sources (JSON string: [{name, url, schema, views}]), deleted, updatedAt, by}
     comments/<id>: {page, root (null on a thread's first comment, else that comment's id), quote (page text the thread is about, '' = whole page), text, by, name, at, resolved, deleted}
     A schema property may carry label (display name) and hidden (deleted from views; data kept).
     A view may carry props: the columns it shows, in order (as Notion's "Properties" of a view). Without it, every column shows.
*/
{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Settings this browser keeps (favourites, open folders, calendars...) are kept per workspace.
const WSID = (document.cookie.match(/(?:^|; )folio_ws=(w_[A-Za-z0-9_-]{16})(?:;|$)/) || [])[1] || '';
const LSP = 'folio:' + (WSID ? WSID + ':' : '');
const LS = {get(k, d){try{const v = localStorage.getItem(LSP + k); return v ? JSON.parse(v) : d}catch{return d}}, set(k, v){try{localStorage.setItem(LSP + k, JSON.stringify(v))}catch{}}};
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
const idOf = u => {const m = String(u || '').replace(/-/g, '').match(/([0-9a-f]{32})(?![0-9a-f])/i); return m ? m[1].toLowerCase() : null};
const attr = (a, n) => {const m = String(a).match(new RegExp('\\b' + n + '="([^"]*)"')); return m ? m[1] : ''};
const parseJ = (s, d) => {if (s == null || s === '') return d; if (typeof s !== 'string') return s; try {return JSON.parse(s)} catch {return d}};
const today = () => {const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')};
const ago = t => {if (!t) return ''; const s = (Date.now() - t) / 1000; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago'; return new Date(t).toLocaleDateString()};

const S = {
  seedPages: new Map(), seedDbs: new Map(), seedRows: new Map(), users: {},
  ovPages: new Map(), ovRows: new Map(), ovDbs: new Map(),
  db: null, user: null, me: null, names: {}, cur: '', editing: null, vs: LS.get('vs', {}),
  open: new Set(LS.get('open', [])), favs: LS.get('favs', []), recent: LS.get('recent', []),
  loc: new Map(), // id -> 'shared' | 'mine' (only you) | 'owner' (workspace owner only)
  // Imported items someone moved out of the shared space: the shared store keeps only a marker, and nobody else sees them.
  hid: {pages: new Set(), rows: new Set(), dbs: new Set()}, cmLoc: new Map()
};
const FILE_RE = /^files\/[A-Za-z0-9_-]{22}$/;

// A cover or gallery picture that fails to load (a dropped connection, a slow app window) is tried once more,
// then hidden, so the page never shows a broken-image icon.
document.addEventListener('error', e => {
  const im = e.target; if (!(im instanceof HTMLImageElement) || !im.closest('.cover, .gi, .hb')) return;
  if (im.dataset.retry) {im.style.display = 'none'; return}
  im.dataset.retry = '1'; const s = im.getAttribute('src') || '';
  setTimeout(() => {im.src = s + (s.includes('?') ? '&' : '?') + 'r=' + Date.now()}, 800);
}, true);
const colPath = (col, loc) => loc === 'mine' && S.me ? `data/users/${S.me}/lists/${col}` : loc === 'owner' ? 'owner' + col : col;
const locOf = id => {let x = id, n = 0; while (x && n++ < 40) {if (S.loc.has(x)) return S.loc.get(x); x = parentOf(x)} return 'shared'};
const isPrivate = id => locOf(id) !== 'shared';
const CSS = $('#css').textContent;
const toast = (m, ms = 2600) => {const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => t.style.display = 'none', ms)};

/* ---------- effective model ---------- */
const seedPage = id => S.hid.pages.has(id) ? undefined : S.seedPages.get(id);
const seedDb = id => S.hid.dbs.has(id) ? undefined : S.seedDbs.get(id);
const seedRow = id => S.hid.rows.has(id) ? undefined : S.seedRows.get(id);
const page = id => {const s = seedPage(id), o = S.ovPages.get(id); if (!s && !o) return null; return o ? {...(s || {}), ...o, id} : s};
const dbMeta = id => {
  const s = seedDb(id), o = S.ovDbs.get(id); if (!s && !o) return null;
  const base = s ? {...s, sources: s.sources.map(x => ({name: x.name, url: x.url, schema: x.schema, views: x.views, total: x.total}))} : {};
  return o ? {...base, ...o, id, sources: o.sources || base.sources} : base;
};
const row = id => {
  const s = seedRow(id), o = S.ovRows.get(id); if (!s && !o) return null;
  if (!o) return s;
  return {...(s || {}), ...o, id, props: {...(s?.props || {}), ...(o.props || {})}};
};
const isRow = id => !!seedRow(id) || S.ovRows.has(id);
const isDb = id => !!seedDb(id) || S.ovDbs.has(id);
const kindOf = id => isDb(id) ? 'db' : isRow(id) ? 'row' : page(id) ? 'page' : null;
const titleOf = id => {const k = kindOf(id); if (k === 'db') return dbMeta(id).title || 'Untitled database'; if (k === 'row') return row(id).title || 'Untitled'; if (k === 'page') return page(id).title || 'Untitled'; return null};
const NICON = {clipping: '📎', target: '🎯', laptop: '💻', badge: '📛', conversation: '💬', megaphone: '📣', checklist: '☑️', document: '📄', calendar: '📅', book: '📖', light: '💡', bookmark: '🔖', chart: '📊', person: '👤', people: '👥', home: '🏠', star: '⭐', flag: '🚩', globe: '🌐', briefcase: '💼', gear: '⚙️', mail: '✉️', phone: '📞', lock: '🔒', rocket: '🚀', money: '💰', reorder: '☰', map: '📍', wifi: '📶', color: '🎨', alert: '⚠️', info: 'ℹ️', link: '🔗', clock: '🕒', bell: '🔔', heart: '❤️', search: '🔍', pin: '📌', table: '📋', list: '📋', checkmark: '✅', question: '❓', warning: '⚠️'};
const iconHtml = (v, dflt = '💡') => {v = String(v || ''); if (/^https:\/\//.test(v)) return `<img class="iimg" src="${esc(v)}" alt="" referrerpolicy="no-referrer">`; return esc(cleanIcon(v) || (v.startsWith('/') ? '📋' : dflt))};
const GREEK = {alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ', Omega: 'Ω', times: '×', cdot: '·', pm: '±', le: '≤', ge: '≥', neq: '≠', approx: '≈', infty: '∞', rightarrow: '→', to: '→', sum: '∑', prod: '∏', int: '∫', in: '∈', forall: '∀', exists: '∃', cup: '∪', cap: '∩', leq: '≤', geq: '≥', ldots: '…', cdots: '⋯', quad: ' ', qquad: '  ', left: '', right: '', mid: '|', log: 'log', ln: 'ln', max: 'max', min: 'min', exp: 'exp'};
const BB = {N: 'ℕ', R: 'ℝ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ'};
function texHtml(t) {
  let h = esc(t);
  for (let i = 0; i < 4; i++) h = h.replace(/\\textit\{([^{}]*)\}/g, '<i>$1</i>').replace(/\\textbf\{([^{}]*)\}/g, '<b>$1</b>').replace(/\\(?:text|mathrm|operatorname)\{([^{}]*)\}/g, '<span class="up">$1</span>').replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '<sup>$1</sup>⁄<sub>$2</sub>').replace(/\\sqrt\{([^{}]*)\}/g, '√($1)').replace(/\\mathbb\{([A-Z])\}/g, (_, c) => BB[c] || c).replace(/\\text(?:it|bf)?\{([^{}]*)\}/g, '$1');
  return h.replace(/\\([A-Za-z]+)/g, (m, w) => GREEK[w] || '').replace(/\^\{([^{}]*)\}|\^(\w)/g, (_, a, b) => `<sup>${a || b}</sup>`).replace(/_\{([^{}]*)\}|_(\w)/g, (_, a, b) => `<sub>${a || b}</sub>`).replace(/[{}]/g, '');
}
const MATH_RE = /(?<![\\\w$])\$((?:\\(?!\$)|[A-Za-z(])(?:[^$\n<]*?[^\s\\])?)\$(?![\w$])/g;
const cleanIcon = v => {if (!v || typeof v !== 'string') return null; const m = v.match(/^\/?icons\/([a-z-]+?)(?:_[a-z]+)?\.svg$|^\/?icons\/([a-z-]+)_/); if (m) {const k = (m[1] || m[2]); return NICON[k] || NICON[k.split('-')[0]] || NICON[k.split('-').pop()] || '📄'} if (m) return NICON[m[1].split('-')[0]] || '📄'; if (/[\/:]/.test(v) || v.length > 8) return null; return v};
const iconOf = id => {const k = kindOf(id); const x = k === 'db' ? dbMeta(id) : k === 'row' ? (page(id) || row(id)) : page(id); return cleanIcon(x && x.icon) || (k === 'db' ? '🗃️' : '📄')};
const parentOf = id => {const k = kindOf(id); if (k === 'row') return row(id).db; if (k === 'db') return dbMeta(id).parent || null; const p = page(id); return p ? p.parent || null : null};
const gone = id => {let x = id, n = 0; while (x && n++ < 40) {const k = kindOf(x); const o = k === 'db' ? dbMeta(x) : k === 'row' ? row(x) : page(x); if (!o || o.deleted) return !!o; x = parentOf(x)} return false};
const rowsOf = (dbId, src) => {
  const out = []; const seen = new Set();
  const d = seedDb(dbId); if (d && d.sources[src]) for (const r of d.sources[src].rows) {seen.add(r.id); const e = row(r.id); if (e && !e.deleted) out.push(e)}
  const od = S.ovDbs.get(dbId); if (od && od._rows) for (const r of od._rows) if ((r.src | 0) === src && !seen.has(r.id)) {seen.add(r.id); const e = row(r.id); if (e && !e.deleted) out.push(e)}
  for (const [id, o] of S.ovRows) if (!seen.has(id) && o.db === dbId && (o.src | 0) === src && !o.deleted) out.push(row(id));
  return out;
};
// Every page and database this person can see (hidden imported copies are left out).
const allIds = () => {const s = new Set([...S.seedPages.keys(), ...S.ovPages.keys(), ...S.seedDbs.keys(), ...S.ovDbs.keys()]); return [...s].filter(id => kindOf(id))};
const userName = u => {const id = String(u || '').replace('user://', ''); return S.users[id] || S.names[id] || (/^[0-9a-f-]{32,36}$/.test(id) ? 'Former member' : id) || 'Someone'};

/* ---------- order of children by position in the parent's content ---------- */
const posIn = (parentId, id) => {const c = page(parentId)?.content || ''; const i = c.indexOf(id) >= 0 ? c.indexOf(id) : c.replace(/-/g, '').indexOf(id); return i < 0 ? 1e9 : i};
let KIDS = null;
const childrenOf = pid => {
  if (!KIDS) {
    KIDS = new Map();
    for (const id of allIds()) {
      if (isRow(id)) continue; const k = kindOf(id); if (!k) continue;
      const o = k === 'db' ? dbMeta(id) : page(id); if (!o || o.deleted) continue;
      const p = parentOf(id); if (!p || (k === 'db' && o.inline)) continue;
      (KIDS.get(p) || KIDS.set(p, []).get(p)).push(id);
    }
    for (const [p, l] of KIDS) l.sort((a, b) => (posIn(p, a) - posIn(p, b)) || titleOf(a).localeCompare(titleOf(b)));
  }
  return KIDS.get(pid) || [];
};
const spaceOf = id => {const o = isDb(id) ? dbMeta(id) : page(id); if (S.loc.get(id) && S.loc.get(id) !== 'shared') return 'Private'; return (o && o.space) || 'General'};
const roots = space => {
  const out = [];
  for (const id of allIds()) {
    if (isRow(id)) continue; const k = kindOf(id); const o = k === 'db' ? dbMeta(id) : page(id); if (!o || o.deleted) continue;
    const p = parentOf(id); if ((!p || !kindOf(p)) && (!space || spaceOf(id) === space)) out.push(id);
  }
  const ord = id => {const o = isDb(id) ? dbMeta(id) : page(id); return o && o.order != null ? o.order : 1e6 + (o && o.updatedAt || 0)};
  return out.sort((a, b) => ord(a) - ord(b) || titleOf(a).localeCompare(titleOf(b)));
};
const spaces = () => ['General', ...new Set([...S.ovPages.values(), ...S.ovDbs.values()].map(o => o.space).filter(s => s && !['General', 'Private', 'Shared'].includes(s)))].sort((x, y) => (y === 'General') - (x === 'General') || x.localeCompare(y));

/* ---------- Notion-flavoured markdown -> safe HTML ---------- */
const colorCls = c => c ? 'c-' + c.replace(/[^a-z_]/g, '') : '';
const navLink = (id, text, icon) => {
  const known = id && kindOf(id); const t = (known && titleOf(id)) || String(text || '').replace(/<[^>]+>/g, '').trim() || 'Untitled';
  const ic = known ? iconOf(id) : icon;
  return known ? `\n\n<div class="pl"><a data-nav="${id}"><span class="li-ic">${esc(ic)}</span><span class="li-t">${esc(t)}</span></a></div>\n\n` : `\n\n<div class="pl"><span class="c-gray"><span class="li-ic">${esc(icon)}</span>${esc(t)}</span></div>\n\n`;
};
marked.use({gfm: true, renderer: {checkbox(c) {const on = typeof c === 'object' ? c.checked : c; return `<span class="tick">${on ? '☑' : '☐'}</span> `}}});
function toHtml(md) {
  md = String(md || '');
  md = md.split('\n').map(l => {const m = l.match(/^\t+/); if (!m) return l; const rest = l.slice(m[0].length); return /^([-*+]|\d+\.)\s/.test(rest) ? '    '.repeat(m[0].length) + rest : rest}).join('\n');
  md = md
    .replace(/^[ \t]*\$\$[ \t]*\n([\s\S]*?)\n[ \t]*\$\$[ \t]*$/gm, (_, t) => `\n\n<div class="math mblk">${texHtml(t.replace(/\\begin\{[a-z*]+\}|\\end\{[a-z*]+\}/g, '').replace(/\\\\|&/g, ' '))}</div>\n\n`)
    .replace(MATH_RE, (_, t) => `<span class="math">${texHtml(t)}</span>`)
    .replace(/<toggle[^>]*>[ \t]*\n?[ \t]*([^\n]*)\n/g, (_, t) => `\n\n<details><summary>${t}</summary>\n\n`).replace(/<\/toggle>/g, '\n\n</details>\n\n')
    .replace(/<page\s+url="([^"]*)"[^>]*>([\s\S]*?)<\/page>/g, (_, u, t) => navLink(idOf(u), t, '📄'))
    .replace(/<page\s+url="([^"]*)"[^>]*\/>/g, (_, u) => navLink(idOf(u), '', '📄'))
    .replace(/<database\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/database>)/g, (_, a, t) => {const id = idOf(attr(a, 'url')); return attr(a, 'inline') === 'true' && id && isDb(id) ? `\n\n<div class="dbembed" data-db="${id}"></div>\n\n` : navLink(id, t, '🗃️')})
    .replace(/<mention-(page|database)\s+url="([^"]*)"[^>]*?(?:\/>|>([\s\S]*?)<\/mention-\1>)/g, (_, k, u, t) => {const id = idOf(u); return id && kindOf(id) ? `<a data-nav="${id}">${esc(iconOf(id))} ${esc(titleOf(id))}</a>` : esc(String(t || 'page').replace(/<[^>]+>/g, ''))})
    .replace(/<mention-user\s+url="([^"]*)"[^>]*?(?:\/>|>([\s\S]*?)<\/mention-user>)/g, (_, u, t) => '@' + esc(t || userName(u)))
    .replace(/<mention-date\s+([^>]*?)\/?>(?:<\/mention-date>)?/g, (_, a) => esc(attr(a, 'start') + (attr(a, 'end') ? ' → ' + attr(a, 'end') : '')))
    .replace(/<callout([^>]*)>/g, (_, a) => `\n\n<div class="callout ${colorCls(attr(a, 'color'))}"><span class="ci">${iconHtml(attr(a, 'icon'))}</span><div>\n\n`)
    .replace(/<\/callout>/g, '\n\n</div></div>\n\n')
    .replace(/<columns[^>]*>/g, '\n\n<div class="cols">\n\n').replace(/<\/columns>/g, '\n\n</div>\n\n')
    .replace(/<column[^>]*>/g, '\n\n<div>\n\n').replace(/<\/column>/g, '\n\n</div>\n\n')
    .replace(/<\/summary>/g, '</summary>\n\n').replace(/<\/details>/g, '\n\n</details>\n\n')
    .replace(/<image\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/image>)/g, (m, a, t) => {const u = attr(a, 'source') || attr(a, 'url'); if (!/^img\/[\w./-]+$/.test(u)) return m; const cap = (t || '').replace(/<[^>]+>/g, '').trim(); return `\n\n<figure class="nimg"><img src="${esc(u)}" alt="${esc(cap)}" loading="lazy">${cap ? `<figcaption>${esc(cap)}</figcaption>` : ''}</figure>\n\n`})
    .replace(/<(image|file|pdf|video|audio|embed)\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g, (_, k, a, t) => {const u = attr(a, 'source') || attr(a, 'url'); const lab = (t || '').replace(/<[^>]+>/g, '').trim() || (k === 'image' ? 'Image' : k.toUpperCase()); if (FILE_RE.test(u)) return k === 'image' ? `<img src="${u}" alt="${esc(lab)}">` : `<a class="file" data-kind="file" href="${u}">📎 ${esc(lab)}</a>`; return u.startsWith('https://') ? `<a class="file" data-kind="${k}" href="${esc(u)}">${k === 'image' ? '🖼' : '📎'} ${esc(lab)}</a>` : `<span class="file">${k === 'image' ? '🖼' : '📎'} ${esc(lab)}</span>`})
    .replace(/<(bookmark|link_preview)\s+([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g, (_, k, a, t) => {const u = attr(a, 'url') || attr(a, 'source'); return u.startsWith('https://') ? `<a class="file" href="${esc(u)}">🔗 ${esc((t || '').trim() || u)}</a>` : ''})
    .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, t, u) => `[🖼 ${t || 'Image'}](${u})`)
    .replace(/<(unknown|table_of_contents|synced_block_reference|meeting-notes|transcript)[^>]*\/>/g, '')
    .replace(/<\/?synced_block[^>]*>/g, '')
    .replace(/<empty-block\s*\/>/g, '<br>')
    .replace(/\s*\{color="([a-z_]+)"\}\s*$/gm, '')
    .replace(/\scolor="([a-z_]+)"/g, (_, c) => ` class="${colorCls(c)}"`);
  const html = marked.parse(md);
  const frag = DOMPurify.sanitize(html, {RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe'], FORBID_ATTR: ['style', 'color', 'bgcolor']});
  for (const im of frag.querySelectorAll('img')) if (!/^img\/[\w./-]+$/.test(im.getAttribute('src') || '') && !FILE_RE.test(im.getAttribute('src') || '')) im.remove();
  for (const im of frag.querySelectorAll('img[src^="img/f/"]')) {const n = im.getAttribute('src').slice(6); im.removeAttribute('src'); packImg(n).then(u => {if (u) im.src = u}).catch(() => {})}
  for (const a of frag.querySelectorAll('a.file[data-kind="embed"],a.file[data-kind="video"]')) {
    const src = LIB.embedSrc(a.getAttribute('href')); if (!src) continue;
    const f = document.createElement('iframe'); f.src = src; f.className = 'emb'; f.loading = 'lazy'; f.referrerPolicy = 'no-referrer'; f.allow = 'fullscreen; picture-in-picture'; f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-forms allow-presentation'); f.title = a.textContent.trim() || 'Embedded content';
    a.replaceWith(f);
  }
  for (const a of frag.querySelectorAll('a[href]')) {
    const h = a.getAttribute('href'); const id = /notion\.(so|com)|^\/|^[0-9a-f-]{32,36}$/.test(h) ? idOf(h) : null;
    if (id && kindOf(id)) {a.removeAttribute('href'); a.dataset.nav = id}
    else if (FILE_RE.test(h)) a.setAttribute('download', '');
    else if (!h.startsWith('https://')) a.removeAttribute('href');
    else {a.target = '_blank'; a.rel = 'noopener'}
  }
  return frag;
}
function renderContent(host, md) {
  const root = host.shadowRoot || host.attachShadow({mode: 'open'});
  root.innerHTML = `<style>${CSS}:host{display:block}</style>`;
  const w = document.createElement('div'); w.className = 'ct'; w.append(toHtml(md)); root.append(w);
  for (const e of root.querySelectorAll('.dbembed')) mountDb(e, e.dataset.db, {inline: true});
}

/* ---------- shared storage ---------- */
const PEND = new Map();
// Where each stored copy lives, per collection: a database row and its page share one id but are stored apart.
const LOCC = new Map();
let QUIET = 0; // while an item moves with everything inside it, redraw once at the end
const seedHas = (col, id) => (col === 'pages' ? S.seedPages : col === 'rows' ? S.seedRows : S.seedDbs).has(id);
// opts.expect: the saved version this write builds on. Where the store can check it, a write over a newer version
// is refused and opts.onConflict(theirs) decides what to do.
async function write(col, id, data, opts = {}) {
  const key = col + '/' + id; data = {...data, updatedAt: Date.now(), by: S.me || null};
  const map = col === 'pages' ? S.ovPages : col === 'rows' ? S.ovRows : S.ovDbs;
  map.set(id, decode(col, data)); KIDS = null; if (!QUIET) refresh();
  if (!S.db) {toast('Not saved: shared storage is not connected (sign in to edit).'); return false}
  // Imported items are in the shared space until someone moves them.
  const was = LOCC.get(key) || (seedHas(col, id) ? 'shared' : S.loc.get(id)); const par = col === 'rows' ? data.db : ('parent' in data ? data.parent : parentOf(id));
  const want = par ? locOf(par) : data.space === 'Private' ? (was === 'owner' ? 'owner' : 'mine') : was || 'shared';
  S.loc.set(id, want === 'mine' && !S.me ? 'owner' : want); LOCC.set(key, S.loc.get(id));
  const path = colPath(col, S.loc.get(id)) + '/' + id; const oldPath = was && was !== S.loc.get(id) ? colPath(col, was) + '/' + id : null;
  const prev = PEND.get(key) || Promise.resolve();
  // A host that merges gets told what changed, so others' edits to other fields (and other words) survive.
  const check = S.db.merges && !oldPath ? {...(opts.fields ? {fields: opts.fields} : {}), ...(opts.props ? {props: opts.props} : {}), ...(opts.base != null ? {base: opts.base} : {})}
    : S.db.cas && opts.expect != null ? {expect: opts.expect} : undefined;
  const p = prev.then(() => S.db.doc(path).set(data, check)).then(r => {
    const o = map.get(id); if (r?.rev && o && !((o._rev || 0) > r.rev)) o._rev = r.rev;
    if (r?.merged && r.doc) {if (!((map.get(id)?._rev || 0) > r.rev)) map.set(id, decode(col, r.doc)); KIDS = null; if (!QUIET) refresh(true); opts.onMerged?.(r)}
    opts.onSaved?.(r);
  }).then(() => oldPath && leave(oldPath, was)).then(() => true)
    .catch(e => e?.code === 'conflict' && opts.onConflict ? opts.onConflict(e.doc || {}) : (toast('Could not save: ' + (e && e.message || 'refused') + '. You may only have view access.'), false));
  PEND.set(key, p);
  // Whatever is inside goes where the item goes: sub-pages, databases, their rows and the comments on all of them.
  if (oldPath) {moveComments(id); moveInside(id)}
  return p;
}
// Leaving the shared space leaves a marker with no content behind, so an imported copy stops showing for everyone else.
const leave = (path, was) => was === 'shared' ? S.db.doc(path).set({moved: true, updatedAt: Date.now()}) : unshare(path);
function moveInside(id) {
  const pages = [], rows = new Set();
  for (const k of allIds()) if (k !== id && parentOf(k) === id) pages.push(k);
  if (isDb(id)) {
    for (const src of S.seedDbs.get(id)?.sources || []) for (const r of src.rows) rows.add(r.id);
    for (const r of S.ovDbs.get(id)?._rows || []) rows.add(r.id);
    for (const [k, o] of S.ovRows) if (o.db === id) rows.add(k);
  }
  if (!pages.length && !rows.size) return;
  QUIET++;
  try {
    for (const k of pages) {if (isDb(k)) saveDb(k, () => {}); else if (isRow(k)) saveRow(k, {}); else if (page(k)) savePage(k, {})}
    for (const k of rows) {if (!row(k)) continue; saveRow(k, {}); if (S.ovPages.has(k) || S.seedPages.has(k)) savePage(k, {})}
  } finally {QUIET--}
  if (!QUIET) refresh();
}
function moveComments(id) {
  const to = locOf(id) === 'mine' && !S.me ? 'owner' : locOf(id);
  for (const [cid, c] of S.comments) {
    if (c.page !== id || c.moved) continue; const from = S.cmLoc.get(cid) || 'shared'; if (from === to) continue;
    const doc = {...c}; delete doc.id; S.cmLoc.set(cid, to);
    S.db.doc(colPath('comments', to) + '/' + cid).set(doc).then(() => from === 'shared' ? S.db.doc(colPath('comments', from) + '/' + cid).set({moved: true, deleted: true, at: Date.now()}) : unshare(colPath('comments', from) + '/' + cid)).catch(() => {});
  }
}
// Removes the copy left behind when an item moves to another location. Where the store cannot delete, a tombstone
// without any content replaces it, so nothing of the item stays readable there.
async function unshare(path) {
  const ref = S.db.doc(path);
  try {if (typeof ref.delete === 'function') {await ref.delete(); return}} catch {}
  await ref.set({moved: true, deleted: true, title: '', content: '', props: '{}', sources: '[]', updatedAt: Date.now()});
}
function decode(col, d) {
  const o = {...d};
  if (col === 'rows') o.props = parseJ(d.props, {});
  if (col === 'dbs' && d.sources != null) o.sources = parseJ(d.sources, []);
  if (col === 'dbs' && typeof d.seedRows === 'string') {const t = parseJ(d.seedRows, []); o._rows = Array.isArray(t) ? t : (t.rows || []).map((v, n) => {if (t.fmt === 2) v = [String(n), v[0], null, 0, ...v.slice(1)]; const r = {id: (t.idp || '') + v[0], title: t.titles ? t.titles[v[1]] : v[1], icon: v[2], src: v[3], db: t.db, props: {}}; t.cols.forEach((c, i) => {let x = v[4 + i]; if (t.dicts && t.dicts[c] && x != null) x = t.dicts[c][x]; if (x != null) r.props[c] = x}); return r}); for (const r of o._rows) if (r && r.id) S.seedRows.set(r.id, r)}
  return o;
}
function savePage(id, patch, keepHistory, opts) {
  const cur = page(id) || {};
  const doc = {title: cur.title ?? '', icon: cur.icon ?? null, cover: cur.cover ?? null, parent: cur.parent ?? null, parentType: cur.parentType ?? null, content: cur.content ?? '', deleted: !!cur.deleted, prev: S.ovPages.get(id)?.prev || '[]', ...(cur.space ? {space: cur.space} : {}), ...(cur.order != null ? {order: cur.order} : {}), ...(cur.full ? {full: true} : {}), ...(cur.font ? {font: cur.font} : {}), ...(cur.small ? {small: true} : {})};
  const fields = Object.keys(patch);
  if (keepHistory && patch.content !== undefined && patch.content !== cur.content) {const h = parseJ(doc.prev, []); h.unshift({content: cur.content || '', title: cur.title || '', at: cur.updatedAt || null, by: cur.by || null}); doc.prev = JSON.stringify(h.slice(0, 5)); fields.push('prev')}
  return write('pages', id, {...doc, ...patch}, {fields, ...opts});
}
// Saving page text while others may be editing the same page. Your edit and theirs are merged, word by word
// where you both worked on the same paragraph. Where you both changed the very same words, both versions are kept
// next to each other (yours first) and the older text goes into Page history, so nothing anyone typed is lost.
// base: the text the editor was showing before this edit (what both sides started from).
function saveContent(id, mine, keepHistory, base, tries = 0, onSaved) {
  const cur = page(id) || {}; const b = {text: base ?? cur.content ?? ''};
  const theirs = cur.content || ''; let text = mine, clash = false;
  if (theirs !== b.text) ({text, clash} = window.Merge.merge3(b.text, mine, theirs));
  let told = false; const tell = (c, by) => {if (told) return; told = true; nameOf(by).then(n => toast(c ? `${n || 'Someone'} changed the same words just now. Both versions are on the page; pick one.` : `Merged with ${n || 'someone'}'s changes.`, 4500))};
  if (theirs !== b.text) tell(clash, cur.by);
  let final = text;
  // A merging host merges again on the server with whatever was saved after `theirs`, so no save is ever refused.
  const opts = S.db?.merges ? {base: theirs, onSaved, onMerged: r => {final = String(r.doc?.content ?? text); if (final !== text) tell(r.clash, r.doc?.by === S.me ? null : r.doc?.by)}}
    : {expect: cur.updatedAt || 0, onConflict: doc => {
      // Someone saved first: take their version and merge again from the same starting point.
      S.ovPages.set(id, decode('pages', doc)); KIDS = null;
      if (tries < 3) return saveContent(id, mine, keepHistory, b.text, tries + 1);
      toast('Could not save: this page keeps changing. Copy your text and try again.'); return null;
    }};
  const p = savePage(id, {content: text}, keepHistory || clash, opts);
  return Promise.resolve(p).then(r => typeof r === 'string' ? r : r === false || r == null ? null : final);
}
function saveRow(id, patch) {
  const cur = row(id) || {};
  const props = {...(cur.props || {}), ...(patch.props || {})};
  // Only the fields and properties this edit touches are sent as changed: two people filling in different
  // properties of the same row at once both keep their values.
  const fields = Object.keys(patch).filter(k => k !== 'props'); if (!row(id)) fields.push('db', 'src', 'title', 'icon', 'deleted', 'order');
  return write('rows', id, {db: cur.db ?? patch.db, src: cur.src ?? patch.src ?? 0, title: patch.title ?? cur.title ?? '', icon: patch.icon ?? cur.icon ?? null, props: JSON.stringify(props), deleted: patch.deleted ?? !!cur.deleted, order: cur.order ?? Date.now()}, {fields: [...new Set(fields)], props: Object.keys(patch.props || {})});
}
function saveDb(id, mut) {
  const m = dbMeta(id); const next = JSON.parse(JSON.stringify({title: m.title, icon: m.icon || null, parent: m.parent || null, inline: !!m.inline, sources: m.sources, deleted: !!m.deleted}));
  const before = JSON.stringify(next); const was = JSON.parse(before); mut(next);
  const raw = S.ovDbs.get(id)?.seedRows; const sp = S.ovDbs.get(id)?.space;
  // Only what this change touched is sent as changed, so renaming a database and editing its views at once both stick.
  const fields = S.ovDbs.has(id) && JSON.stringify(next) !== before ? Object.keys({...was, ...next}).filter(k => JSON.stringify(was[k]) !== JSON.stringify(next[k])) : undefined;
  return write('dbs', id, {...next, sources: JSON.stringify(next.sources), ...(typeof raw === 'string' ? {seedRows: raw} : {}), ...(sp ? {space: sp} : {})}, fields ? {fields} : {});
}
async function connect() {
  let settled = false; const tm = setTimeout(() => {if (!settled) toast('Shared edits are still loading…')}, 10000);
  try {
    const db = await window.claude?.use?.('db'); settled = true; clearTimeout(tm);
    if (!db) {$('#who').textContent = 'Read-only snapshot'; return}
    S.db = db;
    try {const u = await window.claude?.use?.('user'); if (u) {S.user = u; S.me = await u.id?.().catch(() => null); const me = await u.me?.().catch(() => null); if (me?.name) {$('#who').textContent = me.name; S.myName = me.name}}} catch {}
    const listen = (col, loc, quiet) => {
      const map = col === 'pages' ? S.ovPages : col === 'rows' ? S.ovRows : S.ovDbs; const mine = new Set();
      db.collection(colPath(col, loc)).onSnapshot(snap => {
        let ch = false; const marks = new Set();
        for (const d of snap.docs) {if (d.data()?.moved) {marks.add(d.id); continue} const k = col + '/' + d.id; if (LOCC.has(k) && LOCC.get(k) !== loc && PEND.has(k)) continue; LOCC.set(k, loc); /* the copy this person just moved away */ mine.add(d.id); S.loc.set(d.id, loc); const v = decode(col, d.data()); const o = map.get(d.id); if ((o?._rev || 0) > (v._rev || 0) && v._rev != null) continue; if (!o || o.updatedAt !== v.updatedAt || o._rev !== v._rev) {map.set(d.id, v); ch = true}}
        const ids = new Set(snap.docs.filter(d => !d.data()?.moved).map(d => d.id)); if (!snap.metadata?.fromCache) for (const k of [...mine]) if (!ids.has(k) && !PEND.has(col + '/' + k)) {mine.delete(k); map.delete(k); ch = true}
        if (loc === 'shared') {const H = S.hid[col]; for (const k of marks) if (!H.has(k)) {H.add(k); ch = true} for (const k of [...H]) if (!marks.has(k)) {H.delete(k); ch = true}}
        if (ch) {KIDS = null; refresh(true)}
      }, e => {if (!quiet) toast('Shared storage error: ' + (e && e.message || e))});
    };
    for (const cl of ['shared', 'mine', 'owner']) if (cl !== 'mine' || S.me) db.collection(colPath('comments', cl)).onSnapshot(snap => {let ch = false; for (const d of snap.docs) {const v = {...d.data(), id: d.id}; if (!v.moved) S.cmLoc.set(d.id, cl); else if (S.cmLoc.get(d.id) !== cl) continue; const o = S.comments.get(d.id); if (!o || o.at !== v.at || o.resolved !== v.resolved || o.deleted !== v.deleted || o.text !== v.text) {S.comments.set(d.id, v); ch = true}} if (ch) {drawComments(); paintComments(); updCmBtn()}}, () => {});
    S.lib = new Map(); try {db.collection('library').onSnapshot(snap => {S.lib = new Map(snap.docs.map(d => [d.id, d.data()])); S.libOk = true}, () => {})} catch {}
    for (const col of ['pages', 'rows', 'dbs']) {listen(col, 'shared'); if (S.me) listen(col, 'mine', true); listen(col, 'owner', true)}
  } catch (e) {settled = true; clearTimeout(tm); $('#who').textContent = 'Read-only snapshot'}
}
async function nameOf(id) {if (!id) return ''; if (S.names[id]) return S.names[id]; try {const p = await S.user?.profiles?.([id]); S.names[id] = (p && p[id] && p[id].name) || 'Someone'} catch {S.names[id] = 'Someone'} return S.names[id]}

/* ---------- sidebar ---------- */
function treeItem(id, d) {
  const kids = isDb(id) ? [] : childrenOf(id); const open = S.open.has(id);
  let h = `<div class="ti${S.cur === id ? ' on' : ''}${open ? ' open' : ''}" style="--d:${d}" data-nav="${id}"><span class="ib"><span class="ic">${esc(iconOf(id))}</span>${isDb(id) ? '' : `<button class="tw" data-a="tw" data-id="${id}" aria-label="${open ? 'Collapse' : 'Expand'}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`}</span><span class="tt">${esc(titleOf(id))}</span>${isDb(id) ? '' : `<button class="add" data-a="addsub" data-id="${id}" title="Add a page inside">＋</button>`}</div>`;
  if (open && d < 8) {for (const k of kids) h += treeItem(k, d + 1); if (!kids.length && !isDb(id)) h += `<div class="ti empty" style="--d:${d + 1}"><span class="tt">No pages inside</span></div>`}
  return h;
}
function drawTree() {
  if (typeof updInbox === 'function') updInbox();
  const favs = S.favs.filter(id => kindOf(id) && !gone(id));
  const sec = (t, add) => `<div class="sec">${t}${add ? `<button class="sadd" data-a="${add}" title="New page">＋</button>` : ''}</div>`;
  const item = (ic, t, a) => `<div class="ti sx" style="--d:0" data-a="${a}"><span class="ib"><span class="ic">${ic}</span></span><span class="tt">${esc(t)}</span></div>`;
  const priv = roots('Private');
  let h = sec('Upcoming events') + calSide(item);
  h += sec('Agents') + item(ICO.agent, 'New agent', 'agent');
  if (favs.length) h += sec('Favorites') + favs.map(id => treeItem(id, 0)).join('');
  h += sec('Private', 'newpriv') + (priv.length ? priv.map(id => treeItem(id, 0)).join('') : '<div class="ti empty" style="--d:0"><span class="tt">No pages inside</span></div>');
  h += sec('Teamspaces');
  for (const sp of spaces()) {
    const r = roots(sp); if (!r.length && sp !== 'General') continue; const k = 'space:' + sp; const open = !S.closed?.has(k);
    h += `<div class="ti tsp" style="--d:0" data-a="tsp" data-id="${esc(k)}"><span class="ic"><span class="tsl">${esc(sp[0])}</span></span><span class="tt">${esc(sp)}</span><button class="add" data-a="newteam" data-id="${esc(sp)}" title="New page in ${esc(sp)}">＋</button></div>`;
    if (open) h += r.map(id => treeItem(id, 1)).join('');
  }
  h += item('···', 'View all', 'lib');
  $('#tree').innerHTML = h;
}
function revealInTree(id) {let p = parentOf(id), n = 0; while (p && n++ < 20) {S.open.add(p); p = parentOf(p)} LS.set('open', [...S.open])}

/* ---------- routing ---------- */
const WSNAME = () => $('#wsName')?.textContent || 'Workspace';
const go = id => {location.hash = id ? 'p-' + id : ''; $('#app').classList.remove('open')};
function route() {
  const h = location.hash.slice(1);
  // #p-<id> opens a page or row; a bare #<id> (links in older notifications) does too.
  S.cur = h.startsWith('p-') ? h.slice(2) : h === 'trash' || h.startsWith('library') ? h : kindOf(h) ? h : '';
  if (S.cur && S.cur !== 'trash' && !S.cur.startsWith('library')) {revealInTree(S.cur); S.recent = [S.cur, ...S.recent.filter(x => x !== S.cur)].slice(0, 12); LS.set('recent', S.recent); S.recentAt[S.cur] = Date.now(); LS.set('recentAt', S.recentAt)}
  for (const b of document.querySelectorAll('.stab')) b.classList.toggle('on', b.id === 'bHome' && !S.cur);
  S.editing = null; CM.draft = null; render(); $('#scroll').scrollTop = 0; drawComments();
}
function crumbs() {
  const c = []; let x = S.cur, n = 0; while (x && kindOf(x) && n++ < 12) {c.unshift(x); x = parentOf(x)}
  const sp = c.length ? spaceOf(c[0]) : '', lib = String(S.cur).startsWith('library'), team = sp && sp !== 'Private' && sp !== 'Shared' && spaces().includes(sp);
  $('#crumbs').innerHTML = lib ? '<a href="#library">Library</a>' : S.cur === 'trash' ? '<a>Trash</a>' : (team ? `<a href="#library/teamspaces"><span class="cic"><span class="tsl">${esc(sp[0])}</span></span>${esc(sp)}</a><span>/</span>` : '') + (c.map(id => `<a data-nav="${id}"><span class="cic">${esc(iconOf(id))}</span>${esc(titleOf(id))}</a>`).join('<span>/</span>') || '');
  const onPage = c.length > 0; $('#bShare').hidden = $('#bLink').hidden = !onPage;
  // The Share menu shows the live audience; workspace avatars would imply everyone has access.
  $('#avs').textContent = onPage && isPrivate(S.cur) ? 'Only you' : '';
  $('#bFav').textContent = S.favs.includes(S.cur) ? '★' : '☆'; updCmBtn();
}
let refreshT;
function refresh(remote) {
  clearTimeout(refreshT);
  refreshT = setTimeout(() => {
    drawTree(); crumbs();
    if (S.editing) return; // never redraw under someone typing
    if (remote && E.id) liveMerge();
    const a = document.activeElement; if (remote && a && (a.isContentEditable || /INPUT|TEXTAREA/.test(a.tagName))) {for (const m of mounted) m.body && m.draw(); return}
    if (a && a.closest && (a.closest('.edr') || a.closest('#cp'))) {for (const m of mounted) m.body && m.draw(); return}
    if ($('#pop').style.display === 'block') {for (const m of mounted) m.draw(); return}
    render(true);
  }, 60);
}

/* ---------- views ---------- */
let mounted = [];
function render(keep) {
  if (E.id) {flushSave(); E.id = null; E.el = null} menu.close();
  const y = $('#scroll').scrollTop; mounted = []; drawTree(); crumbs();
  const v = $('#view'); const id = S.cur;
  if (!id) homeView(v); else if (id === 'trash') trashView(v); else if (id.startsWith('library')) libraryView(v, id.split('/')[1] || 'teamspaces'); else {
    const k = kindOf(id);
    if (!k) v.innerHTML = `<div class="pg"><div class="top-pad"></div><h1 class="ttl">Page not found</h1><p class="hint">It may have been deleted, or you may not have access to it.</p><button class="btn" data-nav="">Go home</button></div>`;
    else if (k === 'db') dbPage(v, id); else pageView(v, id);
  }
  if (keep) $('#scroll').scrollTop = y;
}
/* ---------- Home, laid out like Notion's: recent pages, events, tasks, a pinned database, suggestions ---------- */
const LEARN = [];
const CAL = {t: 'Connect your calendar', p: 'See your next meetings here and take notes in a page.', b: 'Connect a calendar'};
const TPL_BY = 'Template';
const shortDate = (t, year) => {const d = new Date(t); return d.toLocaleDateString('en-US', {month: 'short', day: 'numeric', ...(year || d.getFullYear() !== new Date().getFullYear() ? {year: 'numeric'} : {})})};
const ICO = {
  clock: '<svg viewBox="0 0 20 20"><path d="M10 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14Zm0 1.4a5.6 5.6 0 1 0 0 11.2 5.6 5.6 0 0 0 0-11.2Zm.7 1.8v3.5l2.6 1.6-.7 1.2-3.3-2V6.2h1.4Z"/></svg>',
  cal: '<svg viewBox="0 0 20 20"><path d="M6 2.5h1.4V4h5.2V2.5H14V4h2.5v13h-13V4H6V2.5ZM4.9 7.2v8.4h10.2V7.2H4.9Z"/></svg>',
  check: '<svg viewBox="0 0 20 20"><path d="M4 3.5h12v13H4v-13Zm1.4 1.4v10.2h9.2V4.9H5.4Zm8.2 2.6-4.4 5.2-2.7-2.5 1-1 1.6 1.5 3.4-4.1 1.1.9Z"/></svg>',
  table: '<svg viewBox="0 0 20 20"><path d="M3 4h14v12H3V4Zm1.4 1.4v2.4h11.2V5.4H4.4Zm0 3.8v5.4h3.4V9.2H4.4Zm4.8 0v5.4h6.4V9.2H9.2Z"/></svg>',
  bulb: '<svg viewBox="0 0 20 20"><path d="M10 2.5a5.5 5.5 0 0 1 3.2 10V14H6.8v-1.5A5.5 5.5 0 0 1 10 2.5Zm0 1.4a4.1 4.1 0 0 0-2.4 7.4l.6.4v1h3.6v-1l.6-.4A4.1 4.1 0 0 0 10 3.9ZM7.5 15.2h5v1.4h-5v-1.4Z"/></svg>',
  trend: '<svg viewBox="0 0 20 20"><path d="M12 5h5v5h-1.4V7.4l-5.1 5.1-3-3-4 4-1-1 5-5 3 3 4.1-4.1H12V5Z"/></svg>',
  book: '<svg viewBox="0 0 20 20"><path d="M3 4h5a2.5 2.5 0 0 1 2 1 2.5 2.5 0 0 1 2-1h5v11h-5a1.1 1.1 0 0 0-1.1 1.1H9.1A1.1 1.1 0 0 0 8 15H3V4Zm1.4 1.4v8.2H8c.4 0 .9.1 1.3.3V6.5c0-.6-.5-1.1-1.1-1.1H4.4Zm11.2 0h-3.8c-.6 0-1.1.5-1.1 1.1v7.4c.4-.2.9-.3 1.3-.3h3.6V5.4Z"/></svg>',
  tpl: '<svg viewBox="0 0 20 20"><path d="M4 3h8l4 4v10H4V3Zm1.4 1.4v11.2h9.2V7.8h-3.4V4.4H5.4Zm7.2 1v1h1l-1-1Z"/></svg>',
  doc: '<svg viewBox="0 0 20 20"><path d="M5 2.5h6.5L15 6v11.5H5v-15Zm1.4 1.4v12.2h7.2V7h-3V3.9H6.4Zm1.2 6h4.8v1.3H7.6V9.9Zm0 2.6h4.8v1.3H7.6v-1.3Z"/></svg>',
  agent: '<svg viewBox="0 0 20 20"><path d="M9.3 2.5h1.4v2h3.8A2.5 2.5 0 0 1 17 7v6.5a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 3 13.5V7a2.5 2.5 0 0 1 2.5-2.5h3.8v-2ZM5.5 5.9A1.1 1.1 0 0 0 4.4 7v6.5c0 .6.5 1.1 1.1 1.1h9c.6 0 1.1-.5 1.1-1.1V7c0-.6-.5-1.1-1.1-1.1h-9ZM7.5 8.4a1.1 1.1 0 1 1 0 2.2 1.1 1.1 0 0 1 0-2.2Zm5 0a1.1 1.1 0 1 1 0 2.2 1.1 1.1 0 0 1 0-2.2Z"/></svg>'
};
const coverOk = c => typeof c === 'string' && (/^img\/[\w./-]+$/.test(c) || FILE_RE.test(c)) ? c : '';
const editOf = id => isDb(id) ? S.ovDbs.get(id) : S.ovPages.get(id) || S.ovRows.get(id);
function rvCard(id) {
  const p = page(id) || {}, cov = coverOk(p.cover), cg = LIB.coverCss(p.cover), o = editOf(id);
  return `<div class="hc" data-nav="${id}"><div class="hb"${cg ? ` style="background:${esc(cg)}"` : ''}>${cov ? `<img src="${esc(cov)}" alt="">` : ''}</div>${hasIcon(id) ? `<span class="he">${esc(iconOf(id))}</span>` : `<span class="he hd">${ICO.doc}</span>`}<b>${esc(titleOf(id))}</b><small>${o && o.updatedAt ? `<span class="av" data-av="${esc(o.by || '')}"></span>${esc(shortDate(o.updatedAt))}` : ''}</small></div>`;
}
const sampleBox = (left, right) => `<div class="hbox two"><div class="hl">${left}</div><div class="hr smp" aria-hidden="true">${right}</div></div>`;
/* ---------- Calendars: Upcoming events from any calendar ----------
   Each kind of calendar is one entry of CAL_TYPES: how to connect one (add) and how to read its events (events),
   returning the event shape described in calendars.js. Connected calendars are kept in this browser only, and
   their events are shown to you alone: nothing from them is written into the shared workspace. */
const CAL_TYPES = {
  ics: {
    name: 'Calendar file (.ics)', icon: '📅', about: 'Export one from Google Calendar, Outlook, Apple Calendar or any calendar app',
    ok: async () => true,
    async add() {
      const f = await pickFile('.ics,text/calendar'); if (!f) return null;
      if (f.size > 2e6) {toast('That calendar file is larger than 2 MB. Export a shorter range.'); return null}
      const text = await f.text(); try {Cal.parseICS(text)} catch (e) {toast(e.message); return null}
      const id = 'f' + Date.now().toString(36); LS.set('calfile:' + id, text);
      return {type: 'ics', id, name: f.name.replace(/\.ics$/i, '') || 'Calendar file'};
    },
    events: async (c, r) => Cal.parseICS(LS.get('calfile:' + c.id, ''), {...r, cal: c.id}),
    remove: async c => LS.set('calfile:' + c.id, null)
  },
  db: {
    name: 'A database in this workspace', icon: '🗃️', about: 'Rows with a date, such as a team calendar or a content plan',
    ok: async () => allDbs().length > 0,
    add: anchor => new Promise(res => {
      openPop(anchor, `<div class="ph">Show a database's dates</div><input type="text" placeholder="Search databases" aria-label="Search databases"><div class="ol" style="max-height:300px;overflow:auto"></div>`);
      const inp = pop.querySelector('input'); pop.onclose = () => res(null);
      const dated = id => (dbMeta(id).sources || []).some(s => Object.values(s.schema || {}).some(p => p.type === 'date'));
      const draw = () => {const q = inp.value.toLowerCase(); pop.querySelector('.ol').innerHTML = allDbs().filter(id => !gone(id) && dated(id) && titleOf(id).toLowerCase().includes(q)).slice(0, 50).map(id => `<button class="opt" data-db="${id}">${esc(iconOf(id))} ${esc(titleOf(id))}</button>`).join('') || '<div class="hint" style="padding:6px 8px">No database with a date property.</div>'};
      inp.oninput = draw; draw();
      pop.onclick = e => {const b = e.target.closest('[data-db]'); if (!b) return; e.stopPropagation(); pop.onclose = null; closePop(); res({type: 'db', id: 'd' + b.dataset.db, db: b.dataset.db, name: titleOf(b.dataset.db)})};
    }),
    async events(c) {
      if (!isDb(c.db) || gone(c.db)) throw new Error('That database is gone.');
      const out = [];
      (dbMeta(c.db).sources || []).forEach((sc, i) => {
        const k = Object.keys(sc.schema || {}).find(n => sc.schema[n].type === 'date'); if (!k) return;
        for (const r of rowsOf(c.db, i)) {
          const v = r.props?.[k]; const s = typeof v === 'string' ? v : v?.start; if (!s) continue; const e = typeof v === 'object' ? v.end : null;
          const t = x => {const m = String(x).match(/^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d))?/); return m ? new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)).getTime() : NaN};
          const allDay = String(s).length <= 10, st = t(s); if (isNaN(st)) continue; const en = e ? t(e) + (String(e).length <= 10 ? Cal.DAY : 0) : st + (allDay ? Cal.DAY : 0);
          out.push({id: r.id, title: r.title || 'Untitled', start: st, end: Math.max(st, en), allDay, where: '', url: '', nav: r.id, cal: c.id});
        }
      });
      return out;
    }
  }
};

// A calendar's .ics address (Google's "secret address in iCal format", an Outlook or iCloud published calendar,
// any CalDAV server's export). The server keeps the address for you alone and reads it for you.
const calApi = () => window.claude?.use?.('calendars') || Promise.resolve(null);
CAL_TYPES.url = {
  name: 'Calendar address (.ics link)', icon: '🔗', about: 'Google, Outlook, Apple iCloud, Fastmail, Proton or any calendar that publishes a link',
  ok: async () => !!(await calApi()),
  async add(anchor) {
    return new Promise(res => {
      openPop(anchor, `<div class="ph">Calendar address</div><div style="padding:4px 8px;display:flex;flex-direction:column;gap:8px"><input type="text" id="calN" placeholder="Name, e.g. Work" aria-label="Name"><input type="url" id="calU" placeholder="https://… .ics" aria-label="Calendar address"><small class="hint">In Google Calendar: Settings → your calendar → Secret address in iCal format. In Outlook: Settings → Calendar → Shared calendars → Publish a calendar. Only you can see this address here.</small><button class="btn pri" id="calGo">Connect</button></div>`);
      pop.onclose = () => res(null);
      pop.querySelector('#calGo').onclick = async e => {
        e.stopPropagation(); const api = await calApi(); const name = pop.querySelector('#calN').value.trim() || 'Calendar', url = pop.querySelector('#calU').value.trim();
        try {const r = await api.add({name, url}); pop.onclose = null; closePop(); res({type: 'url', id: r.id, name})} catch (err) {toast(err.message || 'That calendar could not be read.')}
      };
    });
  },
  async events(c, r) {const api = await calApi(); if (!api) throw new Error('Calendar links need the Folio server.'); return (await api.events(c.id, r.from, r.to)).map(e => ({...e, cal: c.id}))},
  async remove(c) {const api = await calApi(); await api?.remove(c.id).catch(() => {})}
};

const CALX = {data: new Map(LS.get('calcache', []).filter(([id]) => !id.startsWith('d'))), busy: null};
const myCals = () => [].concat(LS.get('cals', [])).filter(c => c && CAL_TYPES[c.type]).map(c => c.type === 'db' ? {...c,name:titleOf(c.db) || 'Unavailable database'} : c);
function calError(e, c) {
  const t = CAL_TYPES[c.type], who = t.server || c.name;
  switch (e?.code) {
    case 'server_not_connected': case 'selection_required': case 'server_not_found': return `${who} isn't connected. Add it in claude.ai Settings → Connectors.`;
    case 'needs_reauth': return `Reconnect ${who} in claude.ai Settings → Connectors.`;
    case 'not_in_manifest': case 'approval_required': case 'consent_required': return {msg: `${c.name} needs your OK to be read.`, allow: true};
    case 'blocked_by_policy': return `${c.name} isn't available here.`;
    case 'not_granted': case 'capability_disabled': case 'capability_removed': case 'held_export': return e.message || 'Connectors are not available in this view.';
    case 'server_unavailable': case 'upstream_error': case 'rate_limited': return `${c.name} could not be reached. Try Refresh in a minute.`;
    case 'response_too_large': return `${c.name} sent too many events at once.`;
    default: return `${c.name}: ${String(e?.message || e || 'could not be read').slice(0, 160)}`;
  }
}
async function loadCalendars(force, only) {
  const cals = myCals().filter(c => !only || c.id === only); if (!cals.length) return;
  if (CALX.busy && !force) return CALX.busy;
  const r = {from: Date.now() - Cal.DAY, to: Date.now() + 15 * Cal.DAY};
  CALX.busy = Promise.all(cals.map(async c => {
    const d = CALX.data.get(c.id); if (!force && d && !d.err && Date.now() - d.at < 5 * 6e4) return;
    try {CALX.data.set(c.id, {events: (await CAL_TYPES[c.type].events(c, r)).slice(0, 300), at: Date.now()})}
    catch (e) {CALX.data.set(c.id, {events: d?.events || [], at: Date.now(), err: calError(e, c)})}
  })).then(() => {LS.set('calcache', [...CALX.data].filter(([id]) => myCals().some(c => c.id === id && c.type !== 'db'))); paintCal()}).finally(() => {CALX.busy = null});
  return CALX.busy;
}
const calEvents = () => myCals().flatMap(c => (CALX.data.get(c.id)?.events || []).map(e => ({...e, cal: c.id})));
function calItem(e) {
  const go = e.nav ? ` data-nav="${esc(e.nav)}"` : ` data-a="cev"${e.url ? ` data-u="${esc(e.url)}"` : ''}`;
  return `<div class="cit"${go} title="${esc(e.title)}"><span class="ct">${esc(Cal.timeLabel(e))}</span><span class="cn">${esc(e.title)}${e.where ? `<small>${esc(e.where)}</small>` : ''}</span></div>`;
}
function calInner() {
  const cals = myCals(), groups = Cal.agenda(calEvents(), Date.now(), 14, 12);
  const errs = cals.map(c => [c, CALX.data.get(c.id)?.err]).filter(x => x[1]).map(([c, er]) => `<div class="cerr">${esc(typeof er === 'object' ? er.msg : er)}${er.allow ? ` <a data-a="calallow" data-id="${esc(c.id)}">Allow</a>` : ''}</div>`).join('');
  const loading = cals.some(c => !CALX.data.has(c.id));
  return `<div class="hhd"><span class="hint">${cals.map(c => esc(c.name)).join(' · ')}</span><a data-a="hcal">Calendars</a></div>${errs}` +
    (groups.length ? groups.map(g => `<div class="cg"><div class="cday"><b>${esc(Cal.dayLabel(g.day))}</b><small>${esc(shortDate(g.day))}</small></div><div class="cl">${g.events.map(calItem).join('')}</div></div>`).join('')
      : `<p class="hint" style="padding:6px 4px">${loading ? 'Loading your events…' : 'No events in the next two weeks.'}</p>`);
}
function calBox() {
  if (!myCals().length) {
    const d = Date.now(), f = t => shortDate(t), w = t => new Date(t).toLocaleDateString('en-US', {weekday: 'short'});
    return sampleBox(`<span class="big">${ICO.cal}</span><b>${esc(CAL.t)}</b><p>${esc(CAL.p)}</p><a data-a="hcal">${esc(CAL.b)}</a>`,
      `<div class="ev"><span>Today<br><small>${f(d)}</small></span><i></i><span>Team standup<br><small>9 AM · Office</small></span></div><div class="ev"><span>${w(d + 864e5)}<br><small>${f(d + 864e5)}</small></span><i></i><span>Project check-in<br><small>10 AM · Office</small></span></div>`);
  }
  setTimeout(() => loadCalendars(), 0);
  return `<div class="hbox calx" id="calbox">${calInner()}</div>`;
}
function calSide(item) {
  if (!myCals().length) return `<div id="calside">${item('<span class="cal31">31</span>', 'Connect your calendar', 'hcal')}</div>`;
  const next = Cal.agenda(calEvents(), Date.now(), 7, 3).flatMap(g => g.events.map(e => ({...e, day: g.day})));
  return `<div id="calside">${next.map(e => `<div class="ti sx cside" style="--d:0"${e.nav ? ` data-nav="${esc(e.nav)}"` : ` data-a="cev"${e.url ? ` data-u="${esc(e.url)}"` : ''}`} title="${esc(e.title)}"><span class="ib"><span class="ic cdot"></span></span><span class="tt">${esc(e.title)}</span><small>${esc((Cal.dayLabel(e.day) === 'Today' ? '' : Cal.dayLabel(e.day) + ' ') + Cal.timeLabel(e))}</small></div>`).join('') || `<div class="ti empty" style="--d:0"><span class="tt">No events this week</span></div>`}</div>`;
}
function paintCal() {
  const b = $('#calbox'); if (b) b.innerHTML = calInner();
  const s = $('#calside'); if (s) s.outerHTML = calSide((ic, t, a) => `<div class="ti sx" style="--d:0" data-a="${a}"><span class="ib"><span class="ic">${ic}</span></span><span class="tt">${esc(t)}</span></div>`);
}
async function calMenu(anchor) {
  const cals = myCals(), avail = [];
  const multi = ['ics', 'db', 'url'];
  for (const [type, t] of Object.entries(CAL_TYPES)) if ((multi.includes(type) || !cals.some(c => c.type === type)) && await t.ok().catch(() => false)) avail.push([type, t]);
  openPop(anchor, `<div class="cmenu">${cals.length ? `<div class="ph">Your calendars</div>${cals.map(c => `<div class="crow"><span>${esc(CAL_TYPES[c.type].icon)}</span><span class="cn">${esc(c.name)}</span><button data-x="${esc(c.id)}" title="Disconnect ${esc(c.name)}" aria-label="Disconnect ${esc(c.name)}">✕</button></div>`).join('')}<button class="opt" data-r="1">↻ Refresh</button>` : ''}
    <div class="ph">Connect a calendar</div>${avail.map(([type, t]) => `<button class="opt" data-t="${type}"><span>${esc(t.icon)}</span><span><b>${esc(t.name)}</b><small>${esc(t.about)}</small></span></button>`).join('')}
    <div class="hint cpriv">Calendars you connect are yours alone: their events show only to you and are never saved in the shared workspace.</div></div>`);
  pop.onclick = async e => {
    const x = e.target.closest('[data-x]'), r = e.target.closest('[data-r]'), t = e.target.closest('[data-t]'); if (!x && !r && !t) return; e.stopPropagation();
    if (x) {const c = cals.find(c => c.id === x.dataset.x); LS.set('cals', myCals().filter(k => k.id !== c.id)); CALX.data.delete(c.id); await CAL_TYPES[c.type].remove?.(c); closePop(); drawTree(); if (!S.cur) render(); return}
    if (r) {closePop(); toast('Refreshing your calendars…'); await loadCalendars(true); return}
    const type = t.dataset.t;
    const got = await CAL_TYPES[type].add(anchor); if (!got) return;
    const c = {id: got.id || type, ...got}; if (myCals().some(k => k.id === c.id)) {closePop(); return}
    closePop(); LS.set('cals', [...myCals(), c]); drawTree(); if (!S.cur) render();
    await loadCalendars(true, c.id); const d = CALX.data.get(c.id);
    toast(d?.err ? (typeof d.err === 'object' ? d.err.msg : d.err) : `${c.name} connected: ${Cal.agenda(d?.events || []).reduce((n, g) => n + g.events.length, 0)} upcoming events.`);
  };
}
function calOpen(a) {const u = Cal.safeUrl(a.dataset.u || ''); if (u) window.open(u, '_blank', 'noopener'); else toast('This event has no link.')}
const dateOf = v => !v ? '' : typeof v === 'string' ? v.slice(0, 10) : v.start ? String(v.start).slice(0, 10) : '';
// Open rows assigned to me in the databases chosen as task sources.
function myTasks() {
  const src = [].concat(LS.get('taskSrc', [])).filter(id => isDb(id) && !gone(id)); if (!src.length) return null;
  const me = (S.myName || '').trim().toLowerCase(), out = [];
  for (const db of src) (dbMeta(db).sources || []).forEach((sc, i) => {
    const sch = sc.schema || {}, keys = Object.keys(sch), ty = k => sch[k].type;
    const ppl = keys.filter(k => ty(k) === 'person' || ty(k) === 'people'), st = keys.find(k => ty(k) === 'status'), cb = keys.find(k => ty(k) === 'checkbox'), dt = keys.find(k => ty(k) === 'date');
    for (const r of rowsOf(db, i)) {
      if (me && ppl.length && !ppl.some(k => [].concat(r.props?.[k] || []).some(u => userName(u).toLowerCase() === me))) continue;
      if ((st && /done|complete|archiv|cancel/i.test(String(r.props?.[st] ?? ''))) || (cb && r.props?.[cb] === true)) continue;
      out.push({id: r.id, title: r.title || 'Untitled', date: dateOf(dt && r.props?.[dt]), db: dbMeta(db).title || 'Untitled database'});
    }
  });
  return out.sort((a, b) => (a.date || '9999') < (b.date || '9999') ? -1 : 1).slice(0, 8);
}
function tasksBox() {
  const t = myTasks(); const row = (n, d, c, nav) => `<div class="tk"${nav ? ` data-nav="${nav}"` : ''}><i class="cbx"></i><span>${esc(n)}</span><small>${esc(d)}</small><small>${esc(c)}</small></div>`;
  if (!t) return sampleBox(`<span class="big">${ICO.check}</span><p>See all your tasks across ${esc(WSNAME())} in one place.</p><a data-a="tsrc">Add task sources</a>`,
    [['Sync with Lisa', 0, 'Work'], ['Review design docs', 1, 'Work'], ['Create color palette', 7, 'Work'], ['Book flights to New York', 0, 'Personal'], ['Dinner with Alex', 7, 'Personal']].map(([n, d, c]) => row(n, shortDate(Date.now() + d * 864e5, true), c)).join('') + '<div class="tk nt">＋ New task</div>');
  return `<div class="hbox"><div class="hhd"><span class="hint">${t.length ? '' : 'Nothing open is assigned to you.'}</span><a data-a="tsrc">Task sources</a></div>${t.map(x => row(x.title, x.date ? shortDate(new Date(x.date + 'T00:00').getTime(), true) : '', x.db, x.id)).join('')}<div class="tk nt" data-a="tnew">＋ New task</div></div>`;
}
function viewBox() {
  const id = LS.get('homeView', '');
  if (!id || !isDb(id) || gone(id)) return sampleBox(`<span class="big">${ICO.table}</span><p>Pin a database view to quickly access it from Home.</p><a data-a="hview">Select database</a>`,
    '<div class="tk hd"><span>Activity</span><small>Status</small></div>' + [['Wake up and freshen up', 'Done'], ['Have breakfast', 'In progress'], ['Work or study', 'Not started'], ['Have lunch', 'Not started'], ['Exercise', 'Not started']].map(([n, v]) => `<div class="tk"><span>${n}</span><small>${v}</small></div>`).join(''));
  const sch = (dbMeta(id).sources || [])[0]?.schema || {}, st = Object.keys(sch).find(k => sch[k].type === 'status') || Object.keys(sch).find(k => sch[k].type === 'select');
  return `<div class="hbox"><div class="hhd"><a data-nav="${id}"><b>${esc(iconOf(id))} ${esc(titleOf(id))}</b></a><a data-a="hview">Change</a></div><div class="tk hd"><span>Name</span><small>${esc(st || '')}</small></div>${rowsOf(id, 0).slice(0, 8).map(r => `<div class="tk" data-nav="${r.id}"><span>${esc(r.title || 'Untitled')}</span><small>${st ? esc(String(plainValue(r, st, sch[st]) ?? '')) : ''}</small></div>`).join('')}</div>`;
}
const shareable = id => id && kindOf(id) && !gone(id) && !isRow(id) && S.loc.get(id) !== 'mine' && S.loc.get(id) !== 'owner' && spaceOf(id) !== 'Private';
function suggested() {
  const seen = new Set(S.recent.slice(0, 6)), out = []; const add = id => {if (shareable(id) && !seen.has(id)) {seen.add(id); out.push(id)}};
  for (const r of S.recent.slice(0, 6)) {for (const k of kindOf(r) && !isDb(r) ? childrenOf(r).slice(0, 3) : []) add(k); add(parentOf(r))}
  for (const r of roots('General')) for (const k of childrenOf(r).slice(0, 2)) add(k);
  return out.slice(0, 6);
}
function trending() {
  const sc = new Map(), wk = Date.now() - 14 * 864e5; const bump = (id, n) => {if (shareable(id)) sc.set(id, (sc.get(id) || 0) + n)};
  for (const [id, o] of S.ovPages) if (o.updatedAt > wk) bump(id, 3);
  for (const [, c] of S.comments) if (!c.deleted && !c.moved && c.at > wk) bump(c.page, 2);
  for (const sp of spaces()) for (const r of roots(sp)) {bump(r, .5); if (!isDb(r)) for (const k of childrenOf(r).slice(0, 4)) bump(k, .2)}
  return [...sc].sort((a, b) => b[1] - a[1]).slice(0, 10).map(x => x[0]);
}
const lineItem = id => `<div class="hli" data-nav="${id}"><span>${esc(iconOf(id))}</span><span>${esc(titleOf(id))}</span></div>`;
function homeView(v) {
  setEdited(null);
  const h = new Date().getHours(); const greet = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const rec = S.recent.filter(id => kindOf(id) && !gone(id)).slice(0, 12), sug = suggested(), tr = trending();
  const sec = (ic, t, extra = '') => `<h2><span class="hi">${ICO[ic]}</span>${t}${extra}</h2>`;
  v.innerHTML = `<div class="home"><h1 id="greet">${greet}</h1>
  ${rec.length ? sec('clock', 'Recently visited') + `<div class="cards rv">${rec.map(rvCard).join('')}</div>` : ''}
  ${sec('cal', 'Upcoming events')}${calBox()}
  ${sec('check', 'My Tasks')}${tasksBox()}
  ${sec('table', 'Home views')}${viewBox()}
  <div class="h2c"><div>${sec('bulb', 'Suggested for you')}<div class="hbox lstb">${sug.map(lineItem).join('') || '<p class="hint">Visit a few pages and suggestions show up here.</p>'}</div></div><div>${sec('trend', 'Trending', `<span class="hin">In ${esc(WSNAME())}</span>`)}<div class="hbox lstb">${tr.map(lineItem).join('')}</div></div></div>
  ${LEARN.length ? sec('book', 'Learn') + `<div class="cards lc">${LEARN.map(l => `<a class="lcard" href="${l.url}" target="_blank" rel="noopener"><div class="lci" style="background:${l.bg}">${l.ic}</div><b>${esc(l.t)}</b><small>${ICO.book}${esc(l.m)}</small></a>`).join('')}</div>` : ''}
  ${sec('tpl', 'Featured templates')}<div class="cards tc">${LIB.TEMPLATES.slice(0, 6).map((t, i) => `<div class="tcard" data-a="htpl" data-id="${i}"><b>${esc(t.icon)} ${esc(t.name)}</b><small>${esc(TPL_BY)}</small><div class="tcp"${LIB.coverCss(t.cover) ? ` style="background:${esc(LIB.coverCss(t.cover))}"` : ''}></div></div>`).join('')}</div>
  </div>`;
  fillAvatars(v);
}
async function fillAvatars(el) {for (const e of el.querySelectorAll('[data-av]')) {const n = e.dataset.av ? await nameOf(e.dataset.av) : ''; e.textContent = (n || '?').trim()[0].toUpperCase(); e.title = n}}
// A searchable list of databases: one to pin on Home, or several to read tasks from.
function dbChooser(anchor, key, multi) {
  openPop(anchor, `<div class="ph">${multi ? 'Task sources' : 'Pin a database'}</div><input type="text" placeholder="Search databases" aria-label="Search databases"><div class="ol" style="max-height:300px;overflow:auto"></div>`);
  const inp = pop.querySelector('input');
  const draw = () => {const q = inp.value.toLowerCase(), sel = new Set([].concat(LS.get(key, multi ? [] : ''))); pop.querySelector('.ol').innerHTML = allDbs().filter(id => titleOf(id).toLowerCase().includes(q)).slice(0, 50).map(id => `<button class="opt" data-db="${id}">${esc(iconOf(id))} ${esc(titleOf(id))}<span style="margin-left:auto">${sel.has(id) ? '✓' : ''}</span></button>`).join('') || '<div class="hint" style="padding:6px 10px">No databases match</div>'};
  inp.oninput = draw; draw();
  pop.onclick = e => {const b = e.target.closest('[data-db]'); if (!b) return; const id = b.dataset.db; if (multi) {const s = new Set([].concat(LS.get(key, []))); s.has(id) ? s.delete(id) : s.add(id); LS.set(key, [...s]); draw()} else {LS.set(key, id); closePop(); pop.onclick = null} if (!S.cur) render(true)};
}
/* ---------- Library: every teamspace, recent, favorite, shared and private page in one place ---------- */
function libraryView(v, tab) {
  setEdited(null);
  const tabs = [['teamspaces', 'Teamspaces'], ['recents', 'Recents'], ['favorites', 'Favorites'], ['shared', 'Shared'], ['private', 'Private']];
  const when = id => {const o = editOf(id); return o && o.updatedAt ? shortDate(o.updatedAt) : ''};
  const list = (ids, col, val) => ids.length ? `<table class="ltbl"><tr><th>Name</th><th>${col}</th><th>Last edited</th></tr>${ids.map(id => `<tr data-nav="${id}"><td>${esc(iconOf(id))} ${esc(titleOf(id))}</td><td class="hint">${esc(val(id))}</td><td class="hint">${esc(when(id))}</td></tr>`).join('')}</table>` : '<p class="hint">Nothing here yet.</p>';
  let body = '';
  if (tab === 'teamspaces') {
    const people = new Set(Object.values(S.users || {})).size; S.libOpen = S.libOpen || new Set();
    const rows = spaces().filter(sp => sp === 'General' || roots(sp).length).map(sp => {const open = S.libOpen.has(sp); return `<tr data-a="libsp" data-id="${esc(sp)}"><td>${open ? '▾' : '▸'} <span class="tsl">${esc(sp[0])}</span> ${esc(sp)}</td><td class="hint"></td><td class="hint">${sp === 'General' ? 'Default' : 'Members'}</td><td class="hint">${sp === 'General' && people ? people : ''}</td></tr>` + (open ? roots(sp).map(id => `<tr class="sub" data-nav="${id}"><td>${esc(iconOf(id))} ${esc(titleOf(id))}</td><td></td><td></td><td></td></tr>`).join('') : '')}).join('');
    body = `<div class="lgrp">Your teamspaces</div><table class="ltbl"><tr><th>Name</th><th>Description</th><th>Access</th><th>Members</th></tr>${rows}</table>`;
  } else if (tab === 'recents') body = list(S.recent.filter(id => kindOf(id) && !gone(id)), 'Visited', id => S.recentAt[id] ? ago(S.recentAt[id]) : '');
  else if (tab === 'favorites') body = list(S.favs.filter(id => kindOf(id) && !gone(id)), 'Location', id => pathOf(id) || spaceOf(id));
  else if (tab === 'shared') body = list(roots('Shared'), 'Location', () => 'Shared with you');
  else body = list(roots('Private'), 'Location', () => 'Private');
  v.innerHTML = `<div class="lib"><h1>Library</h1><div class="ltabs">${tabs.map(([k, t]) => `<a class="${k === tab ? 'on' : ''}" href="#library/${k}">${t}</a>`).join('')}</div>${body}</div>`;
}
async function fillNames(el) {for (const e of el.querySelectorAll('[data-who]')) {const id = e.dataset.who; if (id) {const n = await nameOf(id); e.textContent = n + ' · ' + e.textContent}}}
function trashView(v) {
  const items = [];
  for (const [id, o] of S.ovPages) if (o.deleted) items.push(id);
  for (const [id, o] of S.ovRows) if (o.deleted) items.push(id);
  for (const [id, o] of S.ovDbs) if (o.deleted) items.push(id);
  setEdited(null); v.innerHTML = `<div class="pg"><div class="top-pad"></div><h1 class="ttl">Trash</h1><p class="hint">Deleted pages, rows and databases. Restore puts them back where they were.</p><div class="lst">${items.map(id => `<div class="li"><span>${esc(iconOf(id))}</span><span>${esc(titleOf(id))}</span><span class="lp"><button class="btn" data-a="restore" data-id="${id}">Restore</button></span></div>`).join('') || '<p class="hint">Trash is empty.</p>'}</div></div>`;
}
function pageView(v, id) {
  const k = kindOf(id); const p = page(id) || {}; const r = k === 'row' ? row(id) : null; const o = r ? (S.ovRows.get(id) || p) : p;
  const title = r ? r.title : p.title; const content = p.content || '';
  setEdited(o);
  const cov = typeof p.cover === 'string' && (/^img\/[\w./-]+$/.test(p.cover) || FILE_RE.test(p.cover)) ? p.cover : '';
  const cg = LIB.coverCss(p.cover), ff = fontCssOf(p.font), isPg = k === 'page';
  v.innerHTML = `${p.cover ? `<div class="cover"${cg ? ` style="background:${esc(cg)}"` : ''}>${cov ? `<img src="${esc(cov)}" alt="">` : ''}${isPg ? `<div class="cvb"><button data-a="cover" data-id="${id}">Change cover</button><button data-a="uncover" data-id="${id}">Remove</button></div>` : ''}</div>` : ''}<div class="pg${p.cover ? ' has-cover' : ''}${p.full ? ' wide' : ''}${p.small ? ' small' : ''}"${ff ? ` style="font-family:${esc(ff)}"` : ''}><div class="top-pad"></div>
   ${hasIcon(id) ? `<div class="pic" data-a="icon" data-id="${id}" title="Change icon">${esc(iconOf(id))}</div>` : ''}
   <div class="bar">${hasIcon(id) ? '' : `<button data-a="icon" data-id="${id}">☺ Add icon</button>`}${isPg && !p.cover ? `<button data-a="cover" data-id="${id}">▨ Add cover</button>` : ''}${isPg ? `<button data-a="tpl" data-id="${id}">▤ Templates</button>` : ''}<button data-a="cmt">💬 Add comment</button><button data-a="addsub" data-id="${id}">＋ Sub-page</button><button data-a="newdb" data-id="${id}">＋ Database</button><button data-a="ask" data-id="${id}">✦ Ask AI</button><button data-a="move" data-id="${id}">↪ Move</button>${parseJ(S.ovPages.get(id)?.prev, []).length ? `<button data-a="hist" data-id="${id}">⟲ History</button>` : ''}<button data-a="del" data-id="${id}">🗑 Delete</button></div>
   <h1 class="ttl" contenteditable="true" spellcheck="true" id="ttl">${esc(title || '')}</h1>
   ${r ? propsPanel(id) : ''}
   <div id="body"></div>
   <div id="kids"></div></div>`;
  fillNames(v);
  const t = $('#ttl');
  t.addEventListener('keydown', e => {if (e.key === 'Enter' || (e.key === 'ArrowDown')) {e.preventDefault(); t.blur(); const f = E.blocks.find(b => txOf(b)); if (f) setCaret(txOf(f), 0); else insertBlock(null, {t: 'p', ind: 0, text: ''})}});
  t.addEventListener('blur', () => {const nt = t.textContent.trim(); if (nt !== (title || '')) r ? saveRow(id, {title: nt}) : savePage(id, {title: nt})});
  const body = $('#body');
  mountEditor(body, id);
  const linked = new Set((content.match(/[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) || []).map(x => x.replace(/-/g, '')));
  const extra = childrenOf(id).filter(c => !linked.has(c));
  if (extra.length) $('#kids').innerHTML = `<div class="ct">${extra.map(c => `<div class="pl"><a data-nav="${c}">${esc(iconOf(c))} ${esc(titleOf(c))}</a></div>`).join('')}</div>`;
}
function propsPanel(id) {
  const r = row(id); const m = dbMeta(r.db); const sch = m?.sources?.[r.src | 0]?.schema || {};
  return `<div class="props">${Object.entries(sch).filter(([, s]) => s.type !== 'title' && !s.hidden).map(([n, s]) => `<div class="pr"><div class="pn"><span class="ti2">${typeIcon(s.type)}</span>${esc(label(n, s))}</div>${cell(r, n, s)}</div>`).join('')}<div class="pr"><div class="pn"><span class="ti2">↗</span>Database</div><div class="pv ro"><a class="rl" data-nav="${r.db}">${esc(m?.title || '')}</a></div></div></div>`;
}
const hasIcon = id => {const k = kindOf(id); const x = k === 'db' ? dbMeta(id) : k === 'row' ? (page(id) || row(id)) : page(id); return !!cleanIcon(x && x.icon)};
function setEdited(o) {const e = $('#edited'); if (!e) return; const t = o && o.updatedAt; e.textContent = t ? 'Edited ' + (Date.now() - t < 864e5 ? ago(t) : shortDate(t)) : ''; e.title = ''; if (t && o.by) nameOf(o.by).then(n => {e.title = 'Edited by ' + n})}
const TI = {
  title: '<text x="8" y="12" text-anchor="middle" font-size="10" font-weight="600" fill="currentColor" stroke="none">Aa</text>',
  text: '<path d="M3 4.5h10M3 8h10M3 11.5h6"/>', number: '<path d="M6 3l-1.5 10M11.5 3L10 13M3 6h10.5M2.5 10H13"/>',
  select: '<circle cx="8" cy="8" r="5.5"/><path d="M5.8 7l2.2 2.2L10.2 7"/>', status: '<circle cx="8" cy="8" r="5.5"/><path d="M8 2.5a5.5 5.5 0 010 11z" fill="currentColor"/>',
  multi_select: '<path d="M6 4.5h7.5M6 8h7.5M6 11.5h7.5"/><circle cx="3" cy="4.5" r=".6" fill="currentColor"/><circle cx="3" cy="8" r=".6" fill="currentColor"/><circle cx="3" cy="11.5" r=".6" fill="currentColor"/>',
  date: '<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/>', person: '<circle cx="8" cy="5.5" r="2.7"/><path d="M2.8 13.5c.6-2.6 2.7-4 5.2-4s4.6 1.4 5.2 4"/>',
  checkbox: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.2 8.2l2 2 3.8-4.2"/>', url: '<path d="M7 9a2.8 2.8 0 004 0l2-2a2.8 2.8 0 00-4-4l-.8.8M9 7a2.8 2.8 0 00-4 0l-2 2a2.8 2.8 0 004 4l.8-.8"/>',
  email: '<circle cx="8" cy="8" r="2.5"/><path d="M10.5 8v1a1.8 1.8 0 003.5 0V8a6 6 0 10-2.4 4.8"/>', phone_number: '<path d="M4 2.5h2l1 3-1.5 1a7 7 0 003.5 3.5l1-1.5 3 1v2a1.5 1.5 0 01-1.5 1.5A10.5 10.5 0 012.5 4 1.5 1.5 0 014 2.5z"/>',
  relation: '<path d="M5 11l6-6M6 5h5v5"/>', rollup: '<circle cx="7" cy="7" r="4"/><path d="M10 10l3.5 3.5"/>', formula: '<path d="M12 3.5H4.5L8.5 8l-4 4.5H12"/>',
  files: '<path d="M10.5 5.5l-4.3 4.3a1.3 1.3 0 001.8 1.8l4.6-4.6a2.6 2.6 0 00-3.7-3.7L4.3 7.9a3.9 3.9 0 005.5 5.5L13 10.2"/>',
  created_time: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2 1.3"/>', button: '<rect x="2" y="4.5" width="12" height="7" rx="2"/>', unique_id: '<path d="M4 4v8M7 4h2.2a4 4 0 010 8H7z"/>', location: '<path d="M8 14s4.5-4.2 4.5-7.5a4.5 4.5 0 00-9 0C3.5 9.8 8 14 8 14z"/><circle cx="8" cy="6.5" r="1.5"/>'
};
TI.people = TI.person; TI.created_by = TI.last_edited_by = TI.person; TI.last_edited_time = TI.created_time; TI.auto_increment_id = TI.unique_id; TI.verification = TI.checkbox;
const typeIcon = t => `<svg class="pti" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">${TI[t] || TI.text}</svg>`;
const nDate = (x, withTime) => {const m = String(x || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/); if (!m) return String(x || ''); const dt = new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)); let s = dt.toLocaleDateString('en-US', {month: 'long', day: 'numeric', year: 'numeric'}); if (m[4] && (withTime || m[4] !== '00' || m[5] !== '00')) s += ' ' + dt.toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit'}); return s};
const RO = new Set(['formula', 'rollup', 'created_time', 'last_edited_time', 'created_by', 'last_edited_by', 'unique_id', 'auto_increment_id', 'button', 'verification', 'files', 'location']);
const optColor = (s, name) => {const o = (s.options || []).find(o => o.name === name); return o && o.color ? 't-' + o.color.replace(/[^a-z]/g, '') : ''};
function fmt(v, s) {
  const t = s.type;
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
  if (t === 'select' || t === 'status') return `<span class="tag ${optColor(s, v)}">${esc(v)}</span>`;
  if (t === 'multi_select') return (Array.isArray(v) ? v : [v]).map(x => `<span class="tag ${optColor(s, x)}">${esc(x)}</span>`).join('');
  if (t === 'checkbox') return v === true || v === '__YES__' ? '☑' : '☐';
  if (t === 'date' || t === 'created_time' || t === 'last_edited_time') {const d = typeof v === 'object' ? v : {start: v}; return esc(nDate(d.start, t !== 'date') + (d.end ? ' → ' + nDate(d.end) : ''))}
  if (t === 'relation') return (Array.isArray(v) ? v : [v]).map(x => {const id = idOf(x) || x; return kindOf(id) ? `<a class="rl" data-nav="${id}">${esc(titleOf(id))}</a>` : ''}).join('') || '';
  if (t === 'person' || t === 'people' || t === 'created_by' || t === 'last_edited_by') return esc((Array.isArray(v) ? v : [v]).map(userName).join(', '));
  if (t === 'url') {const u = String(v); return u.startsWith('https://') ? `<a class="ul" href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(/^https:\/\/(www\.)?/, ''))}</a>` : esc(u)}
  if (t === 'number') return esc(typeof v === 'number' ? v.toLocaleString() : v);
  if (Array.isArray(v)) return esc(v.join(', '));
  if (typeof v === 'object') return esc(JSON.stringify(v));
  return inlineMd(v);
}
/* ---------- formulas, rollups and relations ---------- */
// Formulas and rollups are worked out live from the row's other values (web/formula.js).
// A formula or rollup without a definition (imported ones keep only the value they had) shows its stored value.
const FX = window.Formula;
const schemaOf = r => dbMeta(r.db)?.sources?.[r.src | 0]?.schema || {};
const propKey = (sch, name) => sch[name] ? name : Object.keys(sch).find(k => sch[k].label === name) ?? (name === 'Name' || name === 'title' ? Object.keys(sch).find(k => sch[k].type === 'title') : undefined);
const isLive = s => (s.type === 'formula' && s.expression) || (s.type === 'rollup' && s.relation && s.fn);
const relIds = v => (Array.isArray(v) ? v : v ? [v] : []).map(x => idOf(x) || String(x)).filter(id => isRow(id) && !row(id).deleted);
const COMPUTING = new Set();
// The value of one property as a formula sees it.
function propValue(rowId, name) {
  const r = row(rowId); if (!r) return null; const sch = schemaOf(r); const k = propKey(sch, name);
  if (k == null) throw new FX.FormulaError(`There is no property "${name}".`);
  const s = sch[k];
  if (s.type === 'title') return r.title || '';
  if (isLive(s)) {const c = computeProp(r, k, s); if (c.error) throw new FX.FormulaError(`"${label(k, s)}": ${c.error}`); return c.value}
  if (s.type === 'relation') return relIds(r.props?.[k]).map(id => ({__page: id, title: titleOf(id)}));
  if (s.type === 'created_time' && r.props?.[k] == null && r.createdAt) return FX.fromStored(r.createdAt, 'date');
  return FX.fromStored(r.props?.[k], s.type);
}
// {value} or {error}; guards against a formula that refers to itself through other formulas.
function computeProp(r, n, s) {
  const key = r.id + '\u0000' + n;
  if (COMPUTING.has(key)) return {error: 'This formula refers to itself.'};
  COMPUTING.add(key);
  try {
    if (s.type === 'formula') return FX.evaluate(s.expression, {self: r.id, prop: propValue});
    const rel = schemaOf(r)[s.relation]; if (!rel || rel.type !== 'relation') return {error: `The relation "${s.relation}" is gone.`};
    const ids = relIds(r.props?.[s.relation]);
    try {return {value: FX.rollup(ids.map(id => s.target ? propValue(id, s.target) : titleOf(id)), s.fn)}}
    catch (e) {return {error: e.message}}
  } finally {COMPUTING.delete(key)}
}
// What a cell shows for a formula or rollup result.
function fmtComputed(v) {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '';
  if (typeof v === 'boolean') return v ? '☑' : '☐';
  if (typeof v === 'number') return esc(Number.isInteger(v) ? v.toLocaleString() : v.toLocaleString(undefined, {maximumFractionDigits: 6}));
  if (FX.isPage(v)) return kindOf(v.__page) ? `<a class="rl" data-nav="${v.__page}">${esc(titleOf(v.__page))}</a>` : '';
  if (Array.isArray(v)) return v.every(FX.isPage) ? v.map(fmtComputed).join('') : esc(FX.text(v));
  return esc(FX.text(v));
}
// HTML for any property of a row.
function shown(r, n, s) {
  if (isLive(s)) {const c = computeProp(r, n, s); return c.error ? `<span class="fxerr" title="${esc(c.error)}">⚠ ${esc(c.error.length > 40 ? c.error.slice(0, 40) + '…' : c.error)}</span>` : fmtComputed(c.value)}
  return fmt(s.type === 'title' ? r.title : r.props?.[n], s);
}
// Plain values for sorting and filtering, so computed columns sort and filter like any other.
function plainValue(r, n, s) {
  if (!s) return r.props?.[n];
  if (s.type === 'title') return r.title;
  if (isLive(s)) {const c = computeProp(r, n, s); if (c.error) return ''; const v = c.value; return FX.isDate(v) ? v.__date : typeof v === 'number' || typeof v === 'boolean' ? v : FX.text(v)}
  if (s.type === 'relation') return relIds(r.props?.[n]).map(titleOf).join(', ');
  return r.props?.[n];
}
// Sets a relation and keeps the other side of a two-way relation in step.
function setRelation(rowId, prop, ids) {
  const r = row(rowId); const s = schemaOf(r)[prop]; const before = relIds(r.props?.[prop]);
  saveRow(rowId, {props: {[prop]: ids}});
  const back = s && s.twoWay; if (!back || !s.target || !isDb(s.target)) return;
  for (const id of new Set([...before, ...ids])) {
    const other = row(id); if (!other || other.db !== s.target) continue;
    const osch = schemaOf(other); if (!osch[back] || osch[back].type !== 'relation') continue;
    const cur = relIds(other.props?.[back]); const has = cur.includes(rowId), want = ids.includes(id);
    if (want && !has) saveRow(id, {props: {[back]: [...cur, rowId]}});
    if (!want && has) saveRow(id, {props: {[back]: cur.filter(x => x !== rowId)}});
  }
}
function inlineMd(v) {
  const t = String(v); if (!/[<\[*_`]/.test(t)) return esc(t);
  const f = DOMPurify.sanitize(marked.parseInline(t.replace(/<br\s*\/?>/g, ' ')), {RETURN_DOM_FRAGMENT: true, ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 's', 'code', 'a', 'span'], ALLOWED_ATTR: ['href']});
  for (const a of f.querySelectorAll('a')) {const h = a.getAttribute('href') || ''; if (h.startsWith('https://')) {a.target = '_blank'; a.rel = 'noopener'} else a.removeAttribute('href')}
  const d = document.createElement('div'); d.append(f); return d.innerHTML;
}
const plainTitle = t => String(t || '').replace(/<[^>]+>/g, '').replace(/\*\*/g, '');
function cell(r, n, s) {
  const ro = RO.has(s.type);
  const h = shown(r, n, s);
  return `<div class="pv${ro ? ' ro' : ''}" ${ro ? '' : `data-a="pv" data-row="${r.id}" data-prop="${esc(n)}"`}>${h || '<span class="empty">Empty</span>'}</div>`;
}

/* ---------- databases ---------- */
function dbPage(v, id) {
  const m = dbMeta(id);
  setEdited(S.ovDbs.get(id));
  v.innerHTML = `<div class="pg wide"><div class="top-pad" style="height:60px"></div>${hasIcon(id) ? `<div class="pic" data-a="icon" data-id="${id}" style="font-size:40px">${esc(iconOf(id))}</div>` : ''}<h1 class="ttl" contenteditable="true" id="ttl">${esc(m.title || '')}</h1><div class="bar"><button data-a="addprop" data-db="${id}">＋ Property</button><button data-a="addview" data-db="${id}">＋ View</button><button data-a="ask" data-id="${id}">✦ Ask AI</button><button data-a="move" data-id="${id}">↪ Move</button><button data-a="del" data-id="${id}">🗑 Delete</button></div><div id="dbm"></div></div>`;
  const t = $('#ttl'); t.addEventListener('keydown', e => {if (e.key === 'Enter') {e.preventDefault(); t.blur()}});
  t.addEventListener('blur', () => {const nt = t.textContent.trim(); if (nt !== m.title) saveDb(id, x => x.title = nt)});
  mountDb($('#dbm'), id, {inline: false});
}
function vsOf(dbId) {return S.vs[dbId] || (S.vs[dbId] = {v: 0, src: 0, q: '', sort: null, month: null})}
function mountDb(el, dbId, opt) {
  const m = dbMeta(dbId); if (!m) {el.textContent = 'Database not found'; return}
  const st = vsOf(dbId);
  el.className = 'dbw';
  const views = () => {const s = dbMeta(dbId).sources?.[st.src] || {}; return (s.views && s.views.length ? s.views : [{name: 'Table', type: 'table'}])};
  el.innerHTML = `<div class="dbh">${opt.inline ? `<h3 data-nav="${dbId}">${esc(iconOf(dbId))} ${esc(m.title)}</h3>` : ''}</div><div class="vtabs"></div><div class="dbody"></div>`;
  const tabs = el.querySelector('.vtabs'), body = el.querySelector('.dbody');
  const M = {el, body, draw: null, dbId};
  const drawTabs = () => {
    const mm = dbMeta(dbId); const vv = views(); if (st.v >= vv.length) st.v = 0;
    tabs.innerHTML = (mm.sources.length > 1 ? `<select data-a="src" aria-label="Data source">${mm.sources.map((s, i) => `<option value="${i}"${i === st.src ? ' selected' : ''}>${esc(s.name || 'Source ' + (i + 1))}</option>`).join('')}</select>` : '') +
      vv.map((x, i) => `<button class="${i === st.v ? 'on' : ''}" data-a="view" data-db="${dbId}" data-v="${i}">${({board: '▥', list: '☰', gallery: '▦', calendar: '▣', timeline: '⇥', chart: '◔'}[x.type] || '⊞')} ${esc(x.name || x.type)}</button>`).join('') +
      `<div class="dtools"><button class="btn${(st.f && st.f.q) || vv[st.v]?.filter?.rules?.length ? ' on' : ''}" data-a="filter" data-db="${dbId}">${vv[st.v]?.filter?.rules?.length ? '⚲ ' + vv[st.v].filter.rules.length + (vv[st.v].filter.rules.length > 1 ? ' filters' : ' filter') : st.f && st.f.q ? '⚲ ' + esc(st.f.q) : 'Filter'}</button> <input type="search" placeholder="🔍 Search" value="${esc(st.q)}" aria-label="Search rows"><button class="btn pri" data-a="addrow" data-db="${dbId}">New</button></div>`;
    const q = tabs.querySelector('input'); q.addEventListener('input', () => {st.q = q.value; draw()});
    tabs.querySelector('select')?.addEventListener('change', e => {st.src = +e.target.value; st.v = 0; drawTabs(); draw()});
  };
  const draw = () => {
    const mm = dbMeta(dbId); if (!mm) return; const src = mm.sources?.[st.src] || {schema: {}}; const sch = src.schema || {}; const vv = views(); const view = vv[st.v] || vv[0];
    let rows = viewFilter(rowsOf(dbId, st.src), view, sch);
    if (st.f && st.f.q) {const q = st.f.q.toLowerCase(); const val = r => {if (st.f.p === '__any') return r.title + ' ' + JSON.stringify(r.props) + ' ' + Object.entries(sch).filter(([, s]) => isLive(s)).map(([n, s]) => plainValue(r, n, s)).join(' '); if (st.f.p === '__title') return r.title; const x = plainValue(r, st.f.p, sch[st.f.p]); return x == null ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x)}; rows = rows.filter(r => String(val(r) || '').toLowerCase().includes(q))}
    if (st.q) {const q = st.q.toLowerCase(); rows = rows.filter(r => (r.title + ' ' + JSON.stringify(r.props)).toLowerCase().includes(q))}
    if (st.sort) {const {p, dir} = st.sort; const key = r => {const x = p === '__title' ? r.title : plainValue(r, p, sch[p]); return x == null ? '' : typeof x === 'object' ? JSON.stringify(x) : x}; rows = rows.slice().sort((a, b) => {const x = key(a), y = key(b); return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, {numeric: true})) * dir})}
    const held = seedDb(dbId)?.sources?.[st.src]?.rows?.length; const total = held != null && src.total > held ? ` · snapshot holds ${held} of ${src.total} rows from the import` : '';
    const type = view.type || 'table'; const vsch = viewSch(sch, view);
    if (type === 'board') body.innerHTML = boardHtml(dbId, rows, vsch, view);
    else if (type === 'gallery') body.innerHTML = galleryHtml(rows, vsch);
    else if (type === 'list') body.innerHTML = listHtml(rows, vsch);
    else if (type === 'timeline') body.innerHTML = tlHtml(dbId, rows, sch, st);
    else if (type === 'calendar') body.innerHTML = calHtml(dbId, rows, sch, st);
    else body.innerHTML = view.groupBy && sch[view.groupBy] ? groupedTableHtml(dbId, rows, vsch, view, sch) : tableHtml(dbId, rows, vsch);
    body.insertAdjacentHTML('beforeend', `<div class="cnt">${rows.length} rows${esc(total)}</div>`);
    M.rows = rows; M.sch = sch;
  };
  M.draw = draw; M.drawTabs = drawTabs; mounted.push(M); el.__m = M;
  drawTabs(); draw();
}
// The schema as one view shows it: its columns in the view's order; the others marked hidden (still there for grouping).
function viewSch(sch, view) {
  if (!Array.isArray(view?.props)) return sch;
  // vhidden: left out of this view only (still there for grouping a board); hidden alone means deleted.
  const has = (o, n) => Object.prototype.hasOwnProperty.call(o, n);
  const out = {}; for (const [n, s] of Object.entries(sch)) if (s.type === 'title') out[n] = s;
  for (const n of view.props) if (has(sch, n) && !has(out, n)) out[n] = sch[n];
  for (const [n, s] of Object.entries(sch)) if (!has(out, n)) out[n] = {...s, hidden: true, vhidden: true};
  return out;
}
function visibleProps(sch) {const e = Object.entries(sch).filter(([, s]) => !s.hidden); const t = e.filter(([, s]) => s.type === 'title'); return [...t, ...e.filter(([, s]) => s.type !== 'title')]}
function tableHtml(dbId, rows, sch) {
  const st = vsOf(dbId); const cols = visibleProps(sch); if (!cols.length) cols.push(['Name', {type: 'title'}]);
  const arrow = n => st.sort && st.sort.p === n ? (st.sort.dir > 0 ? ' ↑' : ' ↓') : '';
  return `<div class="tbl"><table><thead><tr>${cols.map(([n, s]) => `<th data-a="colmenu" data-db="${dbId}" data-p="${esc(s.type === 'title' ? '__title' : n)}"><span class="ti2">${typeIcon(s.type)}</span>${esc(label(n, s))}${arrow(s.type === 'title' ? '__title' : n)}</th>`).join('')}</tr></thead><tbody>${
    rows.map(r => `<tr>${cols.map(([n, s]) => s.type === 'title' ? `<td class="tc"><div class="pv" data-a="pv" data-row="${r.id}" data-prop="${esc(n)}"><span>${esc(cleanIcon(r.icon) ? cleanIcon(r.icon) + ' ' : '')}${esc(r.title) || '<span class="empty">Untitled</span>'}</span><button class="open" data-nav="${r.id}">⤢ Open</button><button class="open" data-a="rowmenu" data-row="${r.id}" aria-label="Row options">⋯</button></div></td>` : `<td>${cell(r, n, s)}</td>`).join('')}</tr>`).join('')
  }</tbody></table></div><button class="addrow" data-a="addrow" data-db="${dbId}">＋ New row</button>`;
}
// A table view grouped by one property: a collapsible section per value, empty values last.
function groupKeys(r, g, s) {
  const v = plainValue(r, g, s);
  if (s.type === 'checkbox') return [isYes(v) ? 'Checked' : 'Unchecked'];
  const arr = (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).map(x => /^(person|people)$/.test(s.type) ? userName(x) : x && typeof x === 'object' ? String(x.start || x.name || JSON.stringify(x)) : String(x));
  return arr.length ? arr : [''];
}
function groupedTableHtml(dbId, rows, vsch, view, sch) {
  const g = view.groupBy, s = sch[g]; const st = vsOf(dbId); const shut = new Set((st.closed || {})[st.v] || []);
  const groups = new Map(); for (const o of s.options || []) groups.set(o.name, []);
  for (const r of rows) for (const k of groupKeys(r, g, s)) {if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r)}
  if (groups.has('')) {const e = groups.get(''); groups.delete(''); groups.set('', e)}
  const parts = [...groups].filter(([, list]) => list.length);
  if (!parts.length) return tableHtml(dbId, rows, vsch);
  return parts.map(([k, list]) => {
    const head = k === '' ? `<span class="empty">No ${esc(label(g, s))}</span>` : /^(select|status|multi_select)$/.test(s.type) ? fmt(s.type === 'multi_select' ? [k] : k, s) : esc(k);
    let t = shut.has(k) ? '' : tableHtml(dbId, list, vsch);
    if (k && /^(select|status)$/.test(s.type)) t = t.replace(`data-a="addrow" data-db="${dbId}"`, `data-a="addrow" data-db="${dbId}" data-gp="${esc(g)}" data-gv="${esc(k)}"`);
    return `<div class="tgrp"><button class="tgh" data-a="grptog" data-db="${dbId}" data-k="${esc(k)}" aria-expanded="${!shut.has(k)}">${shut.has(k) ? '▸' : '▾'} ${head} <span class="hint">${list.length}</span></button>${t}</div>`;
  }).join('');
}
const groupProp = (sch, view) => {if (view.groupBy && sch[view.groupBy]) return view.groupBy; const e = Object.entries(sch).filter(([, s]) => !s.hidden || s.vhidden); return (e.find(([, s]) => s.type === 'status') || e.find(([, s]) => s.type === 'select') || [])[0]};
const cardProps = (r, sch, skip) => Object.entries(sch).filter(([n, s]) => s.type !== 'title' && !s.hidden && n !== skip).map(([n, s]) => shown(r, n, s)).filter(Boolean).slice(0, 4).map(h => `<div class="cp">${h}</div>`).join('');
function boardHtml(dbId, rows, sch, view) {
  const g = groupProp(sch, view); if (!g) return '<p class="hint">Add a select or status property to group this board.</p>' + tableHtml(dbId, rows, sch);
  const s = sch[g]; const names = (s.options || []).map(o => o.name); for (const r of rows) {const v = r.props?.[g]; if (v && !names.includes(v)) names.push(v)}
  const groups = [...names.map(n => [n, rows.filter(r => r.props?.[g] === n)]), ['', rows.filter(r => !r.props?.[g])]];
  return `<div class="board">${groups.filter(([n, l]) => n || l.length).map(([n, l]) => `<div class="col" data-drop="${esc(n)}" data-db="${dbId}" data-g="${esc(g)}"><div class="colh">${n ? `<span class="tag ${optColor(s, n)}">${esc(n)}</span>` : `<span class="tag">No ${esc(g)}</span>`}<b>${l.length}</b></div>${l.map(r => `<div class="card" draggable="true" data-drag="${r.id}" data-nav="${r.id}"><div class="ctt">${esc(r.title || 'Untitled')}</div>${cardProps(r, sch, g)}</div>`).join('')}<button class="addrow" data-a="addrow" data-db="${dbId}" data-gp="${esc(g)}" data-gv="${esc(n)}">＋ New</button></div>`).join('')}</div>`;
}
const galPreview = r => {const p = page(r.id); if (p && p.cover) return `<div class="gi"><img src="${esc(p.cover)}" alt=""></div>`;
  const lines = String(p?.content || '').split('\n').map(l => l.replace(/<[^>]+>/g, '').replace(/[*_`#>\[\]]/g, '').replace(/\(https?:[^)]*\)/g, '').replace(/^\s*([-•]|\d+\.)\s+/, '').trim()).filter(Boolean).slice(0, 8);
  return `<div class="gi gp">${lines.length ? lines.map(l => `<div>${esc(l.slice(0, 90))}</div>`).join('') : ''}</div>`};
const galleryHtml = (rows, sch) => `<div class="gal">${rows.map(r => `<div class="card" data-nav="${r.id}">${galPreview(r)}<div class="ctt">${cleanIcon(r.icon) ? esc(cleanIcon(r.icon)) + ' ' : ''}${esc(r.title || 'Untitled')}</div>${cardProps(r, sch)}</div>`).join('')}</div>`;
const listHtml = (rows, sch) => `<div class="lst">${rows.map(r => `<div class="li" data-nav="${r.id}"><span>${esc(cleanIcon(r.icon) || '📄')}</span><span>${esc(r.title || 'Untitled')}</span><span class="lp">${Object.entries(sch).filter(([, s]) => /select|status/.test(s.type)).slice(0, 3).map(([n, s]) => fmt(r.props?.[n], s)).join('')}</span></div>`).join('')}</div>`;
function tlHtml(dbId, rows, sch, st) {
  const dp = Object.entries(sch).find(([, s]) => s.type === 'date')?.[0]; if (!dp) return '<p class="hint">Add a date property to see this timeline.</p>' + listHtml(rows, sch);
  const D = x => {const m = String(x || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null};
  const span = r => {const v = r.props?.[dp]; if (!v) return null; const a = D(typeof v === 'object' ? v.start : v); if (!a) return null; const b = D(typeof v === 'object' ? v.end : null) || a; return [a, b < a ? a : b]};
  const dated = rows.map(r => [r, span(r)]).filter(x => x[1]); const undated = rows.length - dated.length;
  if (!dated.length) return `<p class="hint">No rows have a ${esc(dp)} yet.</p>` + listHtml(rows, sch);
  const DAY = 864e5, W = 28;
  let lo = new Date(Math.min(...dated.map(x => x[1][0]))), hi = new Date(Math.max(...dated.map(x => x[1][1])));
  lo = new Date(lo.getFullYear(), lo.getMonth(), 1); hi = new Date(hi.getFullYear(), hi.getMonth() + 1, 0);
  const n = Math.round((hi - lo) / DAY) + 1; const x = d => Math.round((d - lo) / DAY) * W;
  let months = '', days = '';
  for (let d = new Date(lo); d <= hi; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {const end = new Date(d.getFullYear(), d.getMonth() + 1, 0); months += `<div class="tm" style="left:${x(d)}px;width:${(Math.round((end - d) / DAY) + 1) * W}px">${d.toLocaleDateString('en-US', {month: 'long', year: 'numeric'})}</div>`}
  const t = D(today());
  for (let i = 0; i < n; i++) {const d = new Date(lo.getFullYear(), lo.getMonth(), lo.getDate() + i); days += `<div class="td${d.getDay() % 6 === 0 ? ' we' : ''}${t && +d === +t ? ' now' : ''}" style="left:${i * W}px">${d.getDate()}</div>`}
  const bars = dated.sort((a, b) => a[1][0] - b[1][0]).map(([r, [a, b]], i) => `<div class="tb" data-nav="${r.id}" style="top:${i * 36 + 8}px;left:${x(a)}px;width:${Math.max(W, x(b) - x(a) + W)}px"><span>${cleanIcon(r.icon) ? esc(cleanIcon(r.icon)) + ' ' : ''}${esc(r.title || 'Untitled')}</span></div>`).join('');
  const nowLine = t && t >= lo && t <= hi ? `<div class="tnow" style="left:${x(t) + W / 2}px"></div>` : '';
  return `<div class="tl" data-tl="${dbId}"><div class="tlin" style="width:${n * W}px"><div class="tlh">${months}</div><div class="tld">${days}</div><div class="tlb" style="height:${dated.length * 36 + 16}px">${nowLine}${bars}</div></div></div>${undated ? `<p class="hint">${undated} without a ${esc(dp)}</p>` : ''}`;
}
function calHtml(dbId, rows, sch, st) {
  const dp = Object.entries(sch).find(([, s]) => s.type === 'date')?.[0]; if (!dp) return '<p class="hint">Add a date property to see this calendar.</p>' + listHtml(rows, sch);
  const ds = r => {const v = r.props?.[dp]; return v ? String(typeof v === 'object' ? v.start : v).slice(0, 10) : ''};
  if (!st.month) {const t = today(); const fut = rows.map(ds).filter(d => d >= t).sort()[0]; st.month = (fut || t).slice(0, 7)}
  const [y, mo] = st.month.split('-').map(Number); const first = new Date(y, mo - 1, 1); const start = (first.getDay() + 6) % 7; const days = new Date(y, mo, 0).getDate();
  const by = {}; for (const r of rows) {const d = ds(r); if (d.startsWith(st.month)) (by[d] = by[d] || []).push(r)}
  const t = today(); let cells = '';
  for (let i = 0; i < start; i++) cells += '<div></div>';
  for (let d = 1; d <= days; d++) {const k = `${st.month}-${String(d).padStart(2, '0')}`; cells += `<div class="${k === t ? 'today' : ''}"><div class="dn">${d}</div>${(by[k] || []).map(r => `<div class="ev" data-nav="${r.id}">${esc(r.title || 'Untitled')}</div>`).join('')}</div>`}
  const undated = rows.filter(r => !ds(r)).length;
  return `<div class="calh"><button class="btn" data-a="mon" data-db="${dbId}" data-d="-1">‹</button><b>${first.toLocaleDateString(undefined, {month: 'long', year: 'numeric'})}</b><button class="btn" data-a="mon" data-db="${dbId}" data-d="1">›</button><button class="btn" data-a="mon" data-db="${dbId}" data-d="0">Today</button><span class="hint">by ${esc(dp)}${undated ? ` · ${undated} without a date` : ''}</span></div><div class="scroll"><div class="cal" style="min-width:640px">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="dh">${d}</div>`).join('')}${cells}</div></div>`;
}

/* ---------- popover editors ---------- */
const pop = $('#pop');
function openPop(anchor, html) {
  pop.onclick = null; pop.onclose = null; pop.innerHTML = html; pop.style.display = 'block';
  const r = anchor.getBoundingClientRect(); const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
  pop.style.top = (r.bottom + h + 8 < innerHeight ? r.bottom + 4 : Math.max(8, r.top - h - 4)) + 'px';
  setTimeout(() => pop.querySelector('input,textarea,select')?.focus(), 0);
}
const closePop = () => {if (pop.style.display === 'block') {pop.style.display = 'none'; pop.innerHTML = ''; pop.onclose?.(); pop.onclose = null}};
function editProp(anchor, rowId, prop) {
  const r = row(rowId); const m = dbMeta(r.db); const sch = m.sources[r.src | 0].schema; const s = sch[prop] || {type: 'title'};
  const t = s.type; const cur = t === 'title' ? r.title : r.props?.[prop];
  const set = v => t === 'title' ? saveRow(rowId, {title: v}) : saveRow(rowId, {props: {[prop]: v}});
  if (t === 'checkbox') {set(!(cur === true || cur === '__YES__')); return}
  if (t === 'select' || t === 'status' || t === 'multi_select') {
    const multi = t === 'multi_select'; let sel = multi ? (Array.isArray(cur) ? cur.slice() : cur ? [cur] : []) : cur;
    const draw = (q = '') => {
      const opts = (dbMeta(r.db).sources[r.src | 0].schema[prop].options || []).map(o => o.name).filter(n => n.toLowerCase().includes(q.toLowerCase()));
      pop.querySelector('.ol').innerHTML = opts.map(n => `<button class="opt${(multi ? sel.includes(n) : sel === n) ? ' sel' : ''}" data-o="${esc(n)}"><span class="tag ${optColor(s, n)}">${esc(n)}</span>${(multi ? sel.includes(n) : sel === n) ? ' ✓' : ''}</button>`).join('') + (q && !opts.includes(q) ? `<button class="opt" data-new="${esc(q)}">＋ Create <span class="tag">${esc(q)}</span></button>` : '') + (!multi && sel ? '<button class="opt" data-o="">✕ Clear</button>' : '');
    };
    openPop(anchor, `<input type="text" placeholder="Search or create an option" aria-label="Option"><div class="ol"></div>`);
    const inp = pop.querySelector('input'); draw(); inp.oninput = () => draw(inp.value);
    inp.onkeydown = e => {if (e.key === 'Enter') {const b = pop.querySelector('.opt'); b && b.click()}};
    pop.querySelector('.ol').onclick = e => {
      const b = e.target.closest('.opt'); if (!b) return; let n = b.dataset.o;
      if (b.dataset.new != null) {n = b.dataset.new; saveDb(r.db, x => {const p = x.sources[r.src | 0].schema[prop]; p.options = [...(p.options || []), {name: n, color: ['blue', 'green', 'yellow', 'orange', 'pink', 'purple', 'red', 'brown', 'gray'][(p.options || []).length % 9]}]})}
      if (multi) {sel = sel.includes(n) ? sel.filter(x => x !== n) : [...sel, n]; set(sel); inp.value = ''; draw()} else {set(n || null); closePop()}
    };
    return;
  }
  if (t === 'relation') {
    const target = s.target && isDb(s.target) ? s.target : r.db; let sel = (Array.isArray(cur) ? cur : cur ? [cur] : []).map(x => idOf(x) || x);
    const pool = () => {const mm = dbMeta(target); const out = []; mm.sources.forEach((x, i) => out.push(...rowsOf(target, i))); return out};
    const draw = (q = '') => {
      const ql = q.toLowerCase(); const list = pool().filter(x => !sel.includes(x.id) && (x.title || '').toLowerCase().includes(ql)).slice(0, 30);
      pop.querySelector('.ol').innerHTML = (sel.length ? '<div class="ph">Linked</div>' + sel.map(id => `<button class="opt" data-rm="${id}">✕ ${esc(titleOf(id) || id)}</button>`).join('') : '') + '<div class="ph">Link a row from ' + esc(dbMeta(target).title) + '</div>' + list.map(x => `<button class="opt" data-add="${x.id}">${esc(x.title || 'Untitled')}</button>`).join('');
    };
    openPop(anchor, `<input type="text" placeholder="Search rows" aria-label="Search rows"><div class="ol"></div>`);
    const inp = pop.querySelector('input'); draw(); inp.oninput = () => draw(inp.value);
    pop.querySelector('.ol').onclick = e => {const b = e.target.closest('.opt'); if (!b) return; if (b.dataset.rm) sel = sel.filter(x => x !== b.dataset.rm); if (b.dataset.add) sel = [...sel, b.dataset.add]; setRelation(rowId, prop, sel); draw(inp.value)};
    return;
  }
  if (t === 'date') {
    const d = cur ? (typeof cur === 'object' ? cur : {start: cur}) : {};
    openPop(anchor, `<div class="ph">Start</div><input type="date" id="pd1" value="${esc(String(d.start || '').slice(0, 10))}"><div class="ph">End (optional)</div><input type="date" id="pd2" value="${esc(String(d.end || '').slice(0, 10))}"><div style="display:flex;gap:6px;margin-top:8px"><button class="btn pri" id="pok">Save</button><button class="btn" id="pclr">Clear</button></div>`);
    pop.querySelector('#pok').onclick = () => {const a = pop.querySelector('#pd1').value, b = pop.querySelector('#pd2').value; set(a ? (b ? {start: a, end: b} : {start: a}) : null); closePop()};
    pop.querySelector('#pclr').onclick = () => {set(null); closePop()};
    return;
  }
  const isNum = t === 'number', isPeople = t === 'person' || t === 'people';
  const val = isPeople ? (Array.isArray(cur) ? cur.map(userName).join(', ') : cur || '') : cur ?? '';
  openPop(anchor, isNum ? `<input type="number" step="any" value="${esc(val)}" aria-label="${esc(prop)}">` : `<textarea rows="3" aria-label="${esc(prop)}">${esc(val)}</textarea>${isPeople ? '<div class="hint">Names, separated by commas</div>' : '<div class="hint">Enter to save · Shift+Enter for a new line</div>'}`);
  const inp = pop.querySelector('input,textarea'); let done = false;
  const commit = () => {if (done) return; done = true; let v = inp.value; if (isNum) v = v === '' ? null : Number(v); else if (isPeople) v = v.split(',').map(x => x.trim()).filter(Boolean); else v = v.trim(); const same = JSON.stringify(v) === JSON.stringify(isPeople ? (Array.isArray(cur) ? cur.map(userName) : []) : (cur ?? (isNum ? null : ''))); if (!same) set(v)};
  inp.onkeydown = e => {if (e.key === 'Enter' && !e.shiftKey) {e.preventDefault(); commit(); closePop()} if (e.key === 'Escape') {done = true; closePop()}};
  pop.onclose = commit;
}

/* ---------- page actions ---------- */
function newPage(parent, parentType = 'page', space) {
  const id = newId(); if (!parent) S.loc.set(id, space && space !== 'Private' ? 'shared' : 'mine');
  savePage(id, {title: '', parent: parent || null, parentType: parent ? parentType : null, content: '', icon: '', deleted: false, ...(parent ? {} : {space: space || 'Private'})});
  if (parent) {S.open.add(parent); LS.set('open', [...S.open])}
  go(id); setTimeout(() => $('#ttl')?.focus(), 120); return id;
}
function newRow(dbId, extra = {}) {
  const st = vsOf(dbId); const id = newId(); saveRow(id, {db: dbId, src: st.src, title: '', props: extra}); go(id); setTimeout(() => $('#ttl')?.focus(), 120);
}
function newDb(parent) {
  const id = newId();
  write('dbs', id, {title: 'New database', icon: '🗃️', parent, inline: false, deleted: false, sources: JSON.stringify([{name: 'Main', schema: {Name: {type: 'title'}, Status: {type: 'status', options: [{name: 'Not started', color: 'gray'}, {name: 'In progress', color: 'blue'}, {name: 'Done', color: 'green'}]}, Owner: {type: 'person'}, Date: {type: 'date'}, Tags: {type: 'multi_select', options: []}, Notes: {type: 'text'}}, views: [{name: 'Table', type: 'table'}, {name: 'Board', type: 'board', groupBy: 'Status'}, {name: 'Calendar', type: 'calendar'}]}])});
  S.open.add(parent); LS.set('open', [...S.open]); go(id);
}
function startEdit(id) {
  if (E.id) flushSave(); E.id = null; E.el = null;
  const p = page(id) || {}; S.editing = {id, text: p.content || '', base: p.content || ''}; hot();
  const b = $('#body'); $('#kids').innerHTML = '';
  b.innerHTML = `<div class="hint" style="margin-bottom:8px">Markdown: <code>## Heading</code>, <code>- list</code>, <code>- [ ] to-do</code>, <code>**bold**</code>, <code>&lt;page url="…"&gt;Title&lt;/page&gt;</code> links a page, <code>&lt;callout icon="💡"&gt;…&lt;/callout&gt;</code>, <code>&lt;details&gt;&lt;summary&gt;Toggle&lt;/summary&gt;…&lt;/details&gt;</code>. ⌘S saves.</div>
  <div class="editor"><textarea id="ed" spellcheck="true" aria-label="Page content">${esc(S.editing.text)}</textarea><div class="pvw" id="pvw"></div></div>
  <div class="bar" style="margin-top:10px"><button class="btn pri" data-a="save" data-id="${id}">Save</button><button class="btn" data-a="cancel">Cancel</button><button class="btn" data-a="linkpage">Insert page link</button></div>`;
  const ed = $('#ed'), pv = $('#pvw'); let tm;
  const upd = () => {S.editing.text = ed.value; hot(); clearTimeout(tm); tm = setTimeout(() => renderContent(pv, ed.value), 250)};
  ed.addEventListener('input', upd); ed.addEventListener('keydown', e => {if ((e.metaKey || e.ctrlKey) && e.key === 's') {e.preventDefault(); saveEdit()}});
  renderContent(pv, ed.value); ed.focus();
}
function saveEdit() {const e = S.editing; if (!e) return; S.editing = null; hot(); saveContent(e.id, e.text, true, e.base).then(t => {if (t === e.text) toast('Saved')}); render()}
function hot() {window.claude?.hot?.snapshot?.(() => ({editing: S.editing}))}
function pickPage(anchor, label, cb, filter) {
  openPop(anchor, `<div class="ph">${esc(label)}</div><input type="text" placeholder="Search pages" aria-label="Search pages"><div class="ol"></div>`);
  const inp = pop.querySelector('input'); const draw = () => {const q = inp.value.toLowerCase(); pop.querySelector('.ol').innerHTML = allIds().filter(id => !isRow(id) && !gone(id) && (!filter || filter(id)) && titleOf(id).toLowerCase().includes(q)).slice(0, 40).map(id => `<button class="opt" data-p="${id}">${esc(iconOf(id))} ${esc(titleOf(id))}</button>`).join('') + (label.startsWith('Move') ? '<button class="opt" data-p="">⬆ Top level</button>' : '')};
  draw(); inp.oninput = draw; pop.querySelector('.ol').onclick = e => {const b = e.target.closest('.opt'); if (b) {closePop(); cb(b.dataset.p)}};
}
function iconPick(anchor, id) {
  const cell = e => `<button class="ic" data-e="${e}">${e}</button>`;
  const all = () => LIB.ICONS.map(([n, l]) => `<div class="ph">${esc(n)}</div><div class="icg">${l.map(([e]) => cell(e)).join('')}</div>`).join('');
  openPop(anchor, `<div class="icp"><input type="text" placeholder="Search icons, or paste any emoji" aria-label="Search icons"><button class="btn" data-e="">Remove</button></div><div class="icl">${all()}</div>`);
  const set = e => {const k = kindOf(id); if (k === 'db') saveDb(id, x => x.icon = e); else if (k === 'row') saveRow(id, {icon: e}); else savePage(id, {icon: e}); closePop()};
  const inp = pop.querySelector('input'), list = pop.querySelector('.icl');
  inp.oninput = () => {const q = inp.value.trim(); if (!q) {list.innerHTML = all(); return} const r = LIB.searchIcons(q); list.innerHTML = r.length ? `<div class="icg">${r.map(cell).join('')}</div>` : `<p class="hint" style="padding:8px">No match. Press Enter to use "${esc(q.slice(0, 8))}" as the icon.</p>`};
  pop.onclick = e => {const b = e.target.closest('[data-e]'); if (b) set(b.dataset.e)};
  inp.onkeydown = e => {if (e.key !== 'Enter') return; const first = list.querySelector('[data-e]'); const q = inp.value.trim(); if (first && LIB.searchIcons(q).length) set(first.dataset.e); else if (q) set(q.slice(0, 8))};
  const prevClose = pop.onclose; pop.onclose = () => {pop.onclick = null; prevClose?.()};
}
/* ---------- uploads and the team library (saved templates, uploaded fonts) ---------- */
const canUpload = () => typeof window.claude?.upload === 'function' && !!S.db;
const pickFile = accept => new Promise(res => {const i = document.createElement('input'); i.type = 'file'; if (accept) i.accept = accept; i.onchange = () => res(i.files[0] || null); i.click()});
// A file added to a private page is stored as private: only the person who uploaded it can open it.
async function uploadFor(id, accept, shared) {
  const f = await pickFile(accept); if (!f) return null; toast('Uploading…');
  try {return await window.claude.upload(f, !shared && locOf(id) !== 'shared', shared ? null : shareCol(id), shared ? null : id)} catch (e) {toast('Upload failed: ' + (e && e.message || e)); return null}
}
const libOf = kind => [...(S.lib || [])].filter(([, d]) => d.kind === kind && !d.deleted).map(([id, d]) => ({...d, id})).sort((a, b) => String(a.name).localeCompare(String(b.name)));
const libPut = (id, data) => S.db.doc('library/' + id).set({...data, updatedAt: Date.now(), by: S.me || null});
const libDel = id => {const r = S.db.doc('library/' + id); return typeof r.delete === 'function' ? r.delete() : r.set({deleted: true})};
const FACES = new Set();
function fontCssOf(key) {
  const m = /^file:([A-Za-z0-9_-]{22})$/.exec(key || ''); if (!m) return LIB.fontCss(key);
  if (!FACES.has(m[1])) {FACES.add(m[1]); const st = document.createElement('style'); st.textContent = `@font-face{font-family:"folio-${m[1]}";src:url(files/${m[1]});font-display:swap}`; document.head.append(st)}
  return `"folio-${m[1]}", ui-sans-serif, sans-serif`;
}
async function saveAsTemplate(id) {
  const p = page(id); if (!p || !S.libOk) return;
  try {if (await limitedPage(id)) return toast('A restricted page cannot be saved as a team template.')} catch (e) {return toast(e.message)}
  const name = prompt('Name for this template. Everyone in the workspace will be able to use it, including the text on this page.', p.title || 'Untitled'); if (!name || !name.trim()) return;
  libPut(newId(), {kind: 'template', name: name.trim().slice(0, 80), icon: cleanIcon(p.icon) || '📄', cover: LIB.coverCss(p.cover) ? p.cover : null, content: p.content || '', author: S.myName || ''}).then(() => toast('Saved to Templates'), e => toast('Could not save the template: ' + (e && e.message || 'refused')));
}
/* ---------- ready-made libraries (lists live in library.js) ---------- */
function coverPick(anchor, id) {
  openPop(anchor, LIB.COVERS.map(([n, l]) => `<div class="ph">${esc(n)}</div><div class="cvg">${l.map(([k, nm, css]) => `<button class="cvs" data-cv="${k}" title="${esc(nm)}" aria-label="${esc(nm)}" style="background:${esc(css)}"></button>`).join('')}</div>`).join('') + (canUpload() ? '<button class="opt" data-up="1">⬆ Upload a photo</button>' : '') + (page(id)?.cover ? '<button class="opt" data-cv="">✕ Remove cover</button>' : ''));
  pop.onclick = e => {
    if (e.target.closest('[data-up]')) {closePop(); pop.onclick = null; uploadFor(id, 'image/png,image/jpeg,image/gif,image/webp,image/avif').then(r => {if (!r) return; if (!r.type.startsWith('image/')) return toast('That file is not a picture.'); savePage(id, {cover: r.url}); toast('Cover added')}); return}
    const b = e.target.closest('[data-cv]'); if (!b) return; savePage(id, {cover: b.dataset.cv ? 'css:' + b.dataset.cv : null}); closePop(); pop.onclick = null};
}
function fontPick(anchor, id) {
  const cur = page(id)?.font || 'default'; const own = libOf('font').filter(f => FILE_RE.test('files/' + f.file));
  const tile = (k, n, css, del) => `<button class="fn${k === cur ? ' on' : ''}" data-fn="${k}"><span${css ? ` style="font-family:${esc(css)}"` : ''}>Ag</span><small>${esc(n)}</small>${del ? `<i data-fd="${del}" title="Remove this font" aria-label="Remove this font">✕</i>` : ''}</button>`;
  openPop(anchor, `<div class="ph">Font for this page</div><div class="fng">${LIB.FONTS.map(([k, n, css]) => tile(k, n, css)).join('')}</div>${own.length ? `<div class="ph">Uploaded by your team</div><div class="fng">${own.map(f => tile('file:' + f.file, f.name, fontCssOf('file:' + f.file), f.id)).join('')}</div>` : ''}${canUpload() && S.libOk ? '<button class="opt" data-up="1">⬆ Upload a font file (.woff2, .woff, .ttf, .otf)</button>' : ''}`);
  pop.onclick = e => {
    const d = e.target.closest('[data-fd]'); if (d) {e.stopPropagation(); if (confirm('Remove this font for everyone? Pages using it go back to the default font.')) {libDel(d.dataset.fd); closePop(); pop.onclick = null} return}
    if (e.target.closest('[data-up]')) {
      closePop(); pop.onclick = null;
      uploadFor(id, '.woff2,.woff,.ttf,.otf', true).then(r => {if (!r) return; if (!r.type.startsWith('font/')) return toast('That is not a font file.'); const name = r.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 40); libPut(newId(), {kind: 'font', name, file: r.id}); savePage(id, {font: 'file:' + r.id}); toast('Font added for the whole team')});
      return;
    }
    const b = e.target.closest('[data-fn]'); if (!b) return; savePage(id, {font: b.dataset.fn === 'default' ? '' : b.dataset.fn}); closePop(); pop.onclick = null;
  };
}
function tplPick(anchor, id) {
  const mine = libOf('template'); const item = (key, t, del) => `<button class="opt tp" data-tp="${key}"><span class="tpi">${esc(t.icon || '📄')}</span><span><b>${esc(t.name)}</b><small>${esc(t.about || (t.author ? 'Saved by ' + t.author : 'Saved template'))}</small></span>${del ? `<i data-td="${del}" title="Remove this template" aria-label="Remove this template">✕</i>` : ''}</button>`;
  openPop(anchor, `${mine.length ? `<div class="ph">Saved by your team</div>${mine.map(t => item('s:' + t.id, t, t.id)).join('')}` : ''}<div class="ph">Start from a template</div>${LIB.TEMPLATES.map((t, i) => item(i, t)).join('')}`);
  pop.onclick = e => {
    const d = e.target.closest('[data-td]'); if (d) {e.stopPropagation(); if (confirm('Remove this template for everyone?')) {libDel(d.dataset.td); closePop(); pop.onclick = null} return}
    const b = e.target.closest('[data-tp]'); if (!b) return; const key = b.dataset.tp; const sv = key.startsWith('s:') ? mine.find(t => t.id === key.slice(2)) : null;
    const t = sv ? {name: sv.name, icon: sv.icon, cover: sv.cover, content: () => sv.content || ''} : LIB.TEMPLATES[+key]; if (!t) return; closePop(); pop.onclick = null;
    if (E.id === id) flushSave(); const p = page(id) || {};
    if ((p.content || '').replace(/<empty-block\/>/g, '').trim() && !confirm(`Replace what is on this page with the "${t.name}" template? The current text stays in History.`)) return;
    E.id = null; savePage(id, {content: t.content(), title: p.title || t.name, icon: p.icon || t.icon, cover: p.cover || t.cover || null}, true); render(); toast('Template added');
  };
}
function dbPick(anchor, parent) {
  openPop(anchor, `<div class="ph">New database</div><button class="opt tp" data-dt="-1"><span class="tpi">🗃️</span><span><b>Empty database</b><small>Table, board and calendar to fill in yourself</small></span></button><div class="ph">Ready-made</div>${LIB.DATABASES.map((t, i) => `<button class="opt tp" data-dt="${i}"><span class="tpi">${t.icon}</span><span><b>${esc(t.name)}</b><small>${esc(t.about)}</small></span></button>`).join('')}`);
  pop.onclick = e => {
    const b = e.target.closest('[data-dt]'); if (!b) return; closePop(); pop.onclick = null; const t = LIB.DATABASES[+b.dataset.dt]; if (!t) return newDb(parent);
    const id = newId();
    write('dbs', id, {title: t.name, icon: t.icon, parent, inline: false, deleted: false, sources: JSON.stringify([{name: 'Main', schema: t.schema, views: t.views}])});
    t.rows().forEach(([title, props], i) => write('rows', newId(), {db: id, src: 0, title, icon: null, props: JSON.stringify(props), deleted: false, order: Date.now() + i}));
    S.open.add(parent); LS.set('open', [...S.open]); go(id);
  };
}
function delItem(id) {
  const k = kindOf(id);
  if (k === 'db') saveDb(id, x => x.deleted = true); else if (k === 'row') saveRow(id, {deleted: true}); else savePage(id, {deleted: true});
  toast('Moved to Trash · open Trash in the sidebar to restore'); go(parentOf(id) || '');
}
function restore(id) {const k = kindOf(id); if (k === 'db') saveDb(id, x => x.deleted = false); else if (k === 'row') saveRow(id, {deleted: false}); else savePage(id, {deleted: false}); toast('Restored')}
function moveItem(anchor, id) {
  pickPage(anchor, 'Move "' + titleOf(id) + '" to…', p => {
    if (p === id) return; let x = p, n = 0; while (x && n++ < 30) {if (x === id) {toast('Cannot move a page inside itself'); return} x = parentOf(x)}
    if (isDb(id)) saveDb(id, d => d.parent = p || null); else savePage(id, {parent: p || null, parentType: p ? (isDb(p) ? 'database' : 'page') : null});
    toast('Moved');
  }, x => !isDb(x));
}
function history(anchor, id) {
  const h = parseJ(S.ovPages.get(id)?.prev, []);
  openPop(anchor, `<div class="ph">Earlier versions (newest first)</div>${h.map((v, i) => `<button class="opt" data-i="${i}">⟲ ${v.at ? new Date(v.at).toLocaleString() : 'Imported version'} · ${esc((v.content || '').length)} chars</button>`).join('')}`);
  pop.onclick = e => {const b = e.target.closest('[data-i]'); if (!b) return; const v = h[+b.dataset.i]; savePage(id, {content: v.content}, true); closePop(); pop.onclick = null; toast('Version restored')};
}
function addProp(anchor, dbId) {
  const st = vsOf(dbId);
  openPop(anchor, `<div class="ph">New property</div><input type="text" id="np" placeholder="Name" aria-label="Property name"><select id="nt" aria-label="Type" style="margin-top:6px">${['text', 'number', 'select', 'multi_select', 'status', 'date', 'person', 'checkbox', 'url', 'email', 'phone_number', 'relation', 'formula', 'rollup'].map(t => `<option>${t}</option>`).join('')}</select><button class="btn pri" id="nok" style="margin-top:8px;width:100%">Add</button>`);
  pop.querySelector('#nok').onclick = () => {const n = pop.querySelector('#np').value.trim(), t = pop.querySelector('#nt').value; if (!n) return; if (dbMeta(dbId).sources[st.src].schema[n]) {toast('A property with that name already exists'); return} saveDb(dbId, x => {x.sources[st.src].schema[n] = {type: t, options: /select|status/.test(t) ? [] : undefined, target: t === 'relation' ? dbId : undefined}; for (const v of x.sources[st.src].views || []) if (Array.isArray(v.props)) v.props.push(n)}); closePop(); if (/^(formula|rollup|relation)$/.test(t)) setTimeout(() => propSettings([...document.querySelectorAll(`th[data-db="${dbId}"]`)].find(th => th.dataset.p === n) || (anchor.isConnected ? anchor : document.querySelector(`.dbw [data-db="${dbId}"]`) || anchor), dbId, n), 60)};
}
function addView(anchor, dbId) {
  const st = vsOf(dbId); const sch = dbMeta(dbId).sources[st.src].schema;
  openPop(anchor, `<div class="ph">New view</div><input type="text" id="vn" placeholder="View name" aria-label="View name"><select id="vt" aria-label="Layout" style="margin-top:6px">${['table', 'board', 'list', 'gallery', 'calendar', 'timeline'].map(t => `<option>${t}</option>`).join('')}</select><select id="vg" aria-label="Group by" style="margin-top:6px"><option value="">Group by (boards)</option>${Object.entries(sch).filter(([, s]) => /select|status/.test(s.type)).map(([n]) => `<option>${esc(n)}</option>`).join('')}</select><button class="btn pri" id="vok" style="margin-top:8px;width:100%">Add view</button>`);
  pop.querySelector('#vok').onclick = () => {const t = pop.querySelector('#vt').value; const nv = {name: pop.querySelector('#vn').value.trim() || t[0].toUpperCase() + t.slice(1), type: t, groupBy: pop.querySelector('#vg').value || null}; saveDb(dbId, x => {const s = x.sources[st.src]; s.views = [...(s.views && s.views.length ? s.views : [{name: 'Table', type: 'table'}]), nv]; st.v = s.views.length - 1}); closePop()};
}

/* ---------- search ---------- */
function searchAll(q, n = 40) {
  q = q.trim().toLowerCase(); if (!q) return S.recent.filter(id => kindOf(id) && !gone(id)).map(id => ({id, sub: 'Recently visited'}));
  const out = [];
  for (const id of allIds()) {if (gone(id)) continue; const t = titleOf(id).toLowerCase(); const c = isDb(id) ? '' : (page(id)?.content || '').toLowerCase(); const ti = t.indexOf(q); const ci = c.indexOf(q); if (ti >= 0 || ci >= 0) out.push({id, s: ti >= 0 ? (ti === 0 ? 0 : 1) : 2, sub: ci >= 0 && ti < 0 ? '…' + (page(id).content.slice(Math.max(0, ci - 40), ci + 80).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')) + '…' : pathOf(id)})}
  for (const id of new Set([...S.seedRows.keys(), ...S.ovRows.keys()])) {const r = row(id); if (!r || gone(id)) continue; const t = (r.title || '').toLowerCase(); if (t.includes(q) || JSON.stringify(r.props || {}).toLowerCase().includes(q)) out.push({id, s: t.startsWith(q) ? 1 : 3, sub: 'Row in ' + (dbMeta(r.db)?.title || '')})}
  return out.sort((a, b) => a.s - b.s).slice(0, n);
}
const pathOf = id => {const c = []; let x = parentOf(id), n = 0; while (x && kindOf(x) && n++ < 6) {c.unshift(titleOf(x)); x = parentOf(x)} return c.join(' / ')};
function openSearch() {
  const ov = $('#ov'); ov.style.display = 'flex';
  ov.innerHTML = `<div class="dlg" role="dialog" aria-label="Search"><input class="q" placeholder="Search pages, databases and rows…" aria-label="Search"><div class="res"></div></div>`;
  const q = ov.querySelector('.q'), res = ov.querySelector('.res'); let sel = 0, list = [];
  const draw = () => {list = searchAll(q.value); sel = Math.min(sel, Math.max(0, list.length - 1)); res.innerHTML = list.map((r, i) => `<div class="r${i === sel ? ' sel' : ''}" data-nav="${r.id}"><span>${esc(iconOf(r.id))}</span><div><b>${esc(titleOf(r.id))}</b><small>${esc(r.sub || '')}</small></div></div>`).join('') || '<p class="hint" style="padding:12px">No matches</p>'};
  q.oninput = () => {sel = 0; draw()}; q.onkeydown = e => {if (e.key === 'ArrowDown') {sel++; draw(); e.preventDefault()} if (e.key === 'ArrowUp') {sel = Math.max(0, sel - 1); draw(); e.preventDefault()} if (e.key === 'Enter' && list[sel]) {closeOv(); go(list[sel].id)} if (e.key === 'Escape') closeOv()};
  draw(); q.focus();
}
const closeOv = () => {const o = $('#ov'); o.style.display = 'none'; o.innerHTML = ''};

/* ---------- Ask AI ---------- */
let aiAbort = null;
function plain(id, max = 14000) {
  const k = kindOf(id); if (!k) return null;
  if (k === 'db') {const m = dbMeta(id); return {title: m.title, kind: 'database', sources: m.sources.map((s, i) => ({name: s.name, properties: Object.fromEntries(Object.entries(s.schema || {}).map(([n, x]) => [n, x.type + (x.options ? ': ' + x.options.map(o => o.name).join('|') : '')])), rows: rowsOf(id, i).slice(0, 120).map(r => ({id: r.id, title: r.title, ...r.props}))}))}}
  const r = k === 'row' ? row(id) : null; const p = page(id) || {};
  return {id, title: titleOf(id), kind: k, path: pathOf(id), properties: r ? r.props : undefined, content: (p.content || '').slice(0, max), children: childrenOf(id).map(c => ({id: c, title: titleOf(c)}))};
}
async function ask() {
  const q = $('#aiQ').value.trim(); if (!q) return;
  const mode = document.querySelector('#aiF input[name=m]:checked').value; const log = $('#aiLog');
  const me = document.createElement('div'); me.className = 'msg me'; me.textContent = q; log.append(me);
  const out = document.createElement('div'); out.className = 'msg'; out.textContent = 'Thinking…'; log.append(out); log.scrollTop = log.scrollHeight; $('#aiQ').value = '';
  let sample; try {sample = await window.claude?.use?.('sample')} catch {}
  if (!sample) {out.textContent = 'The AI feature is off. Open Settings (click your name) to see how to turn it on.'; return}
  aiAbort?.abort(); aiAbort = new AbortController();
  const cur = S.cur && kindOf(S.cur) ? S.cur : null;
  try {
    if (mode === 'edit') {
      if (!cur || kindOf(cur) === 'db') {out.textContent = 'Open a page first, then choose "Edit this page".'; return}
      const p = page(cur) || {};
      const res = await sample.json(`You edit pages of a team wiki. Pages are written in extended Markdown (markdown plus tags like <page url="…">Title</page>, <database …>, <callout icon="…">, <columns><column>, <details><summary>, <span color="…">). Keep every existing <page>/<database>/<mention-*> tag and fact unless the request says to remove it. Return JSON {"content": "<the complete new page content>", "summary": "<one sentence on what changed>"}.\n\nPage title: ${titleOf(cur)}\nRequest: ${q}\n\nCurrent content:\n${p.content || ''}`, {signal: aiAbort.signal, modelTier: 'default'});
      if (!res || typeof res.content !== 'string') {out.textContent = 'The AI did not return a page. Try rephrasing.'; return}
      out.textContent = '✎ ' + (res.summary || 'Proposed edit'); const pv = document.createElement('div'); pv.style.cssText = 'border:1px dashed var(--line);border-radius:8px;padding:10px;margin:8px 0;max-height:260px;overflow:auto;white-space:normal'; out.append(pv); renderContent(pv, res.content);
      const bar = document.createElement('div'); bar.className = 'bar'; bar.innerHTML = '<button class="btn pri">Apply to page</button><button class="btn">Discard</button>'; out.append(bar);
      const [ap, dc] = bar.querySelectorAll('button');
      ap.onclick = () => {savePage(cur, {content: res.content}, true); bar.innerHTML = '<span class="hint">Applied · History can undo it</span>'; render()};
      dc.onclick = () => {bar.innerHTML = '<span class="hint">Discarded</span>'};
      return;
    }
    const ctx = cur ? JSON.stringify(plain(cur)) : 'The person is on the home page.';
    const r = await sample(`You answer questions about this team's internal workspace (a wiki of pages and databases). Use the tools to search and read pages; cite page titles you used. Be concise and factual; say when something is not in the workspace.\n\nCurrent page: ${ctx}\n\nQuestion: ${q}`, {
      signal: aiAbort.signal, modelTier: 'default', cache: false,
      onText: ({text}) => {out.textContent = text; log.scrollTop = log.scrollHeight},
      tools: [
        {name: 'search_workspace', description: 'Find pages, databases and database rows by words in their title or content. Returns up to 12 {id,title,where}.', inputSchema: {type: 'object', properties: {query: {type: 'string'}}, required: ['query']}, execute: ({query}) => searchAll(query, 12).map(r => ({id: r.id, title: titleOf(r.id), where: r.sub}))},
        {name: 'read_page', description: 'Read a page, row or database by id: title, properties, content (extended markdown), children; databases return schema and rows.', inputSchema: {type: 'object', properties: {id: {type: 'string'}}, required: ['id']}, execute: ({id}) => plain(idOf(id) || id) || {error: 'not found'}}
      ]
    });
    out.textContent = r.text || out.textContent;
  } catch (e) {out.textContent = e?.code === 'not_granted' ? (e.message || 'AI access was not granted.') : e?.code === 'rate_limited' ? (e.message || 'The AI is busy. Try again in a minute.') : 'Something went wrong: ' + (e?.message || e)}
}

/* ---------- block editor (pages are always editable, Notion-style) ----------
   A page's content is Notion-flavoured Markdown, one block per line. It is split into blocks; text blocks
   (paragraphs, headings, lists, to-dos, quotes, callouts, code) are edited in place, every other block
   (toggles, columns, tables, images, embeds…) keeps its exact source and is edited as source.
   A block that was not touched is saved back byte for byte. */
const BLOCK_TAGS = new Set('callout columns column toggle details summary table thead tbody tr td th colgroup col ul ol li p h1 h2 h3 h4 h5 h6 synced_block synced_block_reference page database image file pdf video audio embed bookmark link_preview meeting-notes transcript unknown table_of_contents empty-block equation blockquote'.split(' '));
const TEXT_T = new Set(['p', 'h1', 'h2', 'h3', 'bul', 'num', 'todo', 'quote', 'callout', 'code', 'toggle']);
const E = {id: null, blocks: [], el: null, saveT: 0, last: '', histAt: 0};
function parseBlocks(md) {
  const L = String(md || '').split('\n'); const out = []; let gap = 0;
  const push = (b, lines) => {b.raw = lines.join('\n'); b.gap = gap; gap = 0; out.push(b)};
  for (let i = 0; i < L.length; i++) {
    const line = L[i]; const lead = (line.match(/^[\t ]*/) || [''])[0]; const ind = (lead.match(/\t/g) || []).length + Math.floor((lead.match(/ /g) || []).length / 2); let s = line.slice(lead.length);
    if (!s.trim()) {gap++; continue}
    let color = null; const cm = s.match(/\s*\{color="([a-z_]+)"\}\s*$/); if (cm) {color = cm[1]; s = s.slice(0, cm.index)}
    if (/^```/.test(s)) {const st = i; let j = i + 1; while (j < L.length && !/^\s*```/.test(L[j])) j++; const body = L.slice(i + 1, j).map(x => x.slice(ind)).join('\n'); push({t: 'code', ind, lang: s.slice(3).trim(), text: body}, L.slice(st, Math.min(j, L.length - 1) + 1)); i = j; continue}
    const tm = s.match(/^<([a-z][\w-]*)/i);
    if (tm && BLOCK_TAGS.has(tm[1].toLowerCase())) {
      const tag = tm[1].toLowerCase(); const st = i;
      const opens = x => (x.match(new RegExp('<' + tag + '(?=[\\s>/])[^>]*?(?<!/)>', 'g')) || []).length;
      const closes = x => (x.match(new RegExp('</' + tag + '>', 'g')) || []).length;
      let depth = opens(s) - closes(s); let j = i;
      while (depth > 0 && j + 1 < L.length) {j++; depth += opens(L[j]) - closes(L[j])}
      const lines = L.slice(st, j + 1); i = j;
      if (lines.length === 1) {
        if (/^<(p|empty-block)\s*\/>$/.test(s)) {push({t: 'p', ind, text: ''}, lines); continue}
        const pm = s.match(/^<page\s+url="([^"]*)"[^>]*>([\s\S]*?)<\/page>$/) || s.match(/^<page\s+url="([^"]*)"[^>]*\/>$/);
        if (pm) {push({t: 'page', ind, pid: idOf(pm[1]), label: pm[2] || ''}, lines); continue}
      }
      const inner = lines.slice(1, -1).map(x => x.replace(/^\t+/, '')); const am = s.match(/\bcolor="([a-z_]+)"/); const ic = s.match(/\bicon="([^"]*)"/);
      const simple = inner.length >= 1 && inner.every(x => !/^\s*<\/?([a-z][\w-]*)/i.test(x) || !BLOCK_TAGS.has((x.match(/^\s*<\/?([a-z][\w-]*)/i) || [])[1]?.toLowerCase())) && inner.every(x => !/^\s*([-*+] |\d+\. |#|>|```|\|)/.test(x));
      if (tag === 'toggle' && lines.length > 2) {const inner2 = lines.slice(1, -1); const k = inner2.findIndex(x => x.trim()); const hd = s.match(/\bheading="(h[1-3])"/); const tb = {t: 'toggle', ind, text: k >= 0 ? inner2[k].trim() : '', head: hd ? hd[1] : null, color: am ? am[1] : null}; push(tb, lines); const kids = k >= 0 ? parseBlocks(inner2.slice(k + 1).join('\n')) : []; for (const c of kids) {c.ind = (c.ind || 0) + ind + 1; out.push(c)} tb.kids = kids; continue}
      if (lines.length > 2 && simple && /^(p|h1|h2|h3)$/.test(tag)) {push({t: tag, ind, text: inner.filter(x => x.trim()).map(x => x.trim()).join('<br>'), color: am ? am[1] : color}, lines); continue}
      if (lines.length > 2 && simple && tag === 'callout' && inner.filter(x => x.trim()).length === 1) {push({t: 'callout', ind, text: inner.find(x => x.trim()).trim(), icon: ic ? ic[1] : '💡', color: am ? am[1] : null}, lines); continue}
      push({t: 'raw', ind}, lines); continue;
    }
    if (s.trim() === '$$') {const st = i; let j = i + 1; while (j < L.length && L[j].trim() !== '$$') j++; if (j < L.length) {push({t: 'raw', ind}, L.slice(st, j + 1)); i = j; continue}}
    if (/^\|/.test(s)) {const st = i; while (i + 1 < L.length && /^\t*\|/.test(L[i + 1])) i++; push({t: 'raw', ind}, L.slice(st, i + 1)); continue}
    let m;
    if ((m = s.match(/^(#{1,6}) (.*)$/))) {push({t: 'h' + Math.min(3, m[1].length), ind, text: m[2], color}, [line]); continue}
    if ((m = s.match(/^[-*+] \[([ xX])\] ?(.*)$/))) {push({t: 'todo', ind, text: m[2], checked: m[1] !== ' ', color}, [line]); continue}
    if ((m = s.match(/^[-*+] (.*)$/))) {push({t: 'bul', ind, text: m[1], color}, [line]); continue}
    if ((m = s.match(/^\d+[.)] (.*)$/))) {push({t: 'num', ind, text: m[1], color}, [line]); continue}
    if ((m = s.match(/^> ?(.*)$/))) {push({t: 'quote', ind, text: m[1], color}, [line]); continue}
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(s.trim())) {push({t: 'hr', ind}, [line]); continue}
    push({t: 'p', ind, text: s, color}, [line]);
  }
  return out;
}
function serBlock(b, shift = 0) {
  const pre = '\n'.repeat(b.gap || 0);
  if (!b.dirty && b.raw != null) return pre + b.raw;
  const T = '\t'.repeat(Math.max(0, (b.ind || 0) - shift)), c = b.color ? ` {color="${b.color}"}` : '', tx = b.text || '';
  switch (b.t) {
    case 'p': return pre + T + (tx ? tx + c : '<empty-block/>');
    case 'h1': case 'h2': case 'h3': return pre + T + '#'.repeat(+b.t[1]) + ' ' + tx + c;
    case 'bul': return pre + T + '- ' + tx + c;
    case 'num': return pre + T + '1. ' + tx + c;
    case 'todo': return pre + T + `- [${b.checked ? 'x' : ' '}] ` + tx + c;
    case 'quote': return pre + T + '> ' + tx + c;
    case 'callout': return pre + T + `<callout icon="${(b.icon || '💡').replace(/"/g, '')}"${b.color ? ` color="${b.color}"` : ''}>\n${T}\t${tx}\n${T}</callout>`;
    case 'code': return pre + T + '```' + (b.lang || '') + '\n' + tx.split('\n').map(x => T + x).join('\n') + '\n' + T + '```';
    case 'hr': return pre + T + '---';
    case 'page': return pre + T + `<page url="https://app.notion.com/p/${b.pid}">${esc(titleOf(b.pid) || b.label || 'Untitled')}</page>`;
    default: return pre + (b.raw || '');
  }
}
function serRange(a, z, shift) {
  const out = [];
  for (let i = a; i < z; i++) {
    const b = E.blocks[i];
    if (b.t === 'toggle') {
      let j = i + 1; while (j < z && (E.blocks[j].ind || 0) > (b.ind || 0)) j++;
      const scope = E.blocks.slice(i + 1, j);
      const same = !b.dirty && b.raw != null && b.kids && scope.length === b.kids.length && scope.every((x, k) => x === b.kids[k] && !x.dirty);
      if (same) out.push('\n'.repeat(b.gap || 0) + b.raw);
      else {const T = '\t'.repeat(Math.max(0, (b.ind || 0) - shift)); out.push('\n'.repeat(b.gap || 0) + T + `<toggle${b.head ? ` heading="${b.head}"` : ''}${b.color ? ` color="${b.color}"` : ''}>\n` + T + (b.text || '') + (scope.length ? '\n' + serRange(i + 1, j, shift + 1) : '') + '\n' + T + '</toggle>')}
      i = j - 1; continue;
    }
    out.push(serBlock(b, shift));
  }
  return out.join('\n');
}
const serialize = () => serRange(0, E.blocks.length, 0);
function applyToggles() {const st = []; for (const b of E.blocks) {const d = b.ind || 0; while (st.length && d <= st[st.length - 1]) st.pop(); b.el?.classList.toggle('hid', st.length > 0); if (b.t === 'toggle' && !b.open) st.push(d)}}

/* inline markdown <-> editable HTML. Anything that cannot be edited as text (mentions, dates, odd tags) becomes an
   atomic chip that carries its exact source in data-raw, so it survives edits unchanged. */
const chip = (raw, html, cls) => `<span class="chip ${cls || ''}" contenteditable="false" data-raw="${esc(raw)}">${html}</span>`;
function inlineHtml(md) {
  let s = String(md || '')
    .replace(/<mention-(page|database)\s+url="([^"]*)"[^>]*?(?:\/>|>[\s\S]*?<\/mention-\1>)/g, (m, k, u) => {const id = idOf(u); return chip(m, id && kindOf(id) ? `<a data-nav="${id}">${esc(iconOf(id))} ${esc(titleOf(id))}</a>` : '📄 page', 'mp')})
    .replace(/<mention-user\s+url="([^"]*)"[^>]*?(?:\/>|>([\s\S]*?)<\/mention-user>)/g, (m, u, t) => chip(m, '@' + esc(String(t || userName(u)).replace(/<[^>]+>/g, '')), 'mu'))
    .replace(/<mention-date\s+([^>]*?)\/?>(?:<\/mention-date>)?/g, (m, a) => chip(m, esc('@' + attr(a, 'start') + (attr(a, 'end') ? ' → ' + attr(a, 'end') : '')), 'mdt'))
    .replace(/<mention\s+url="([^"]*)"[^>]*?(?:\/>|>([\s\S]*?)<\/mention>)/g, (m, u, t) => {const id = idOf(u); return chip(m, id && kindOf(id) ? `<a data-nav="${id}">${esc(iconOf(id))} ${esc(titleOf(id))}</a>` : esc(String(t || 'link').replace(/<[^>]+>/g, '')), 'mp')})
    .replace(MATH_RE, m => chip(m, `<span class="math">${texHtml(m.slice(1, -1))}</span>`, 'mth'))
    .replace(/<date\s[^>]*?\/>/g, m => chip(m, esc('@' + attr(m, 'start') + (attr(m, 'end') ? ' → ' + attr(m, 'end') : '')), 'mdt'))
    .replace(/<(unknown|link-preview)\s[^>]*?\/>/g, m => {const u = attr(m, 'url') || attr(m, 'source'); return chip(m, u.startsWith('https://') ? `<a href="${esc(u)}">🔗 ${esc(u.replace(/^https:\/\/(www\.)?/, '').slice(0, 40))}</a>` : '🔗', 'mp')})
    .replace(/<span\s+color="([a-z_]+)"\s+discussion-urls="[^"]*"\s*>/g, (_, c) => `<span class="c-${c}">`).replace(/<span\s+discussion-urls="[^"]*"\s*>/g, '<span>')
    .replace(/<span\s+color="([a-z_]+)"\s*>/g, (_, c) => `<span class="c-${c}">`)
    .replace(/<span\s+underline="true"\s*>([\s\S]*?)<\/span>/g, '<u>$1</u>')
    .replace(/<br\s*\/?>/g, '<br>');
  const f = DOMPurify.sanitize(marked.parseInline(s), {RETURN_DOM_FRAGMENT: true, ALLOWED_TAGS: ['b', 'strong', 'i', 'em', 'u', 's', 'del', 'code', 'a', 'span', 'br', 'sup', 'sub'], ALLOWED_ATTR: ['href', 'class', 'contenteditable', 'data-raw', 'data-nav']});
  for (const a of f.querySelectorAll('a[href]')) {const h = a.getAttribute('href'); const id = /notion\.(so|com)|^\/|^[0-9a-f-]{32,36}$/.test(h) ? idOf(h) : null; if (id && kindOf(id)) {a.dataset.nav = id; a.dataset.href = h} if (!/^https:\/\//.test(h) && !id) a.removeAttribute('href'); else if (!id) {a.target = '_blank'; a.rel = 'noopener'}}
  const d = document.createElement('div'); d.append(f); return d.innerHTML;
}
const wrapMd = (m, s) => {const a = s.match(/^\s*/)[0], z = s.match(/\s*$/)[0]; const core = s.trim(); return core ? a + m + core + m + z : s};
function domToMd(node) {
  let out = '';
  for (const n of node.childNodes) {
    if (n.nodeType === 3) {out += n.nodeValue.replace(/ /g, ' ').replace(/</g, '&lt;'); continue}
    if (n.nodeType !== 1) continue;
    if (n.dataset && n.dataset.raw != null) {out += n.dataset.raw; continue}
    const tag = n.tagName;
    if (tag === 'BR') {out += '<br>'; continue}
    const inner = domToMd(n);
    switch (tag) {
      case 'B': case 'STRONG': out += wrapMd('**', inner); break;
      case 'I': case 'EM': out += wrapMd('*', inner); break;
      case 'S': case 'DEL': case 'STRIKE': out += wrapMd('~~', inner); break;
      case 'U': out += inner.trim() ? '<u>' + inner + '</u>' : inner; break;
      case 'CODE': out += n.textContent ? '`' + n.textContent.replace(/`/g, '') + '`' : ''; break;
      case 'A': {const h = n.dataset.href || n.getAttribute('href'); out += h && inner.trim() ? `[${inner}](${h})` : inner; break}
      case 'SPAN': case 'FONT': {const c = [...n.classList].find(x => x.startsWith('c-')); out += c && inner.trim() ? `<span color="${c.slice(2)}">${inner}</span>` : inner; break}
      case 'DIV': case 'P': out += (out && !out.endsWith('<br>') ? '<br>' : '') + inner; break;
      default: out += inner;
    }
  }
  return out;
}
/* caret helpers */
const selRange = () => {const s = getSelection(); return s && s.rangeCount ? s.getRangeAt(0) : null};
function caretOff(el) {const r = selRange(); if (!r || !el.contains(r.startContainer)) return -1; const x = document.createRange(); x.selectNodeContents(el); x.setEnd(r.startContainer, r.startOffset); return x.toString().length}
function setCaret(el, off) {
  el.focus(); const s = getSelection(); const r = document.createRange();
  if (off == null || off < 0) {r.selectNodeContents(el); r.collapse(false)} else {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n, left = off, done = false;
    while ((n = w.nextNode())) {if (n.parentElement.closest('[contenteditable=false]')) continue; if (left <= n.length) {r.setStart(n, left); done = true; break} left -= n.length}
    if (!done) {r.selectNodeContents(el); r.collapse(false)} else r.collapse(true);
  }
  s.removeAllRanges(); s.addRange(r);
}
const atStart = el => {const r = selRange(); return r && r.collapsed && caretOff(el) === 0};
const atEnd = el => {const r = selRange(); if (!r || !r.collapsed) return false; const x = document.createRange(); x.selectNodeContents(el); x.setStart(r.endContainer, r.endOffset); return !x.toString().length && !x.cloneContents().querySelector('.chip,br:not(:last-child)')};
const onFirstLine = el => {const r = selRange(); if (!r) return true; const a = r.getClientRects()[0] || r.startContainer.parentElement?.getBoundingClientRect?.(); const b = el.getBoundingClientRect(); return !a || a.top - b.top < 18};
const onLastLine = el => {const r = selRange(); if (!r) return true; const rs = r.getClientRects(); const a = rs[rs.length - 1]; const b = el.getBoundingClientRect(); return !a || b.bottom - a.bottom < 18};

const PH = {p: "Type '/' for commands", h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', bul: 'List', num: 'List', todo: 'To-do', quote: 'Empty quote', callout: 'Type something…', code: '', toggle: 'Toggle'};
function blockEl(b) {
  const el = document.createElement('div'); el.className = 'blk b-' + b.t + (b.color ? ' ' + colorCls(b.color) : '') + (b.t === 'todo' && b.checked ? ' done' : ''); el.style.setProperty('--ind', b.ind || 0); el.__b = b; b.el = el;
  let h = `<div class="bh" contenteditable="false"><button class="bplus" data-e="plus" title="Click to add a block below" aria-label="Add block">＋</button><span class="bdrag" draggable="true" data-e="drag" title="Drag to move · click for options" role="button" aria-label="Block options">⋮⋮</span></div>`;
  if (TEXT_T.has(b.t)) {
    const pre = b.t === 'bul' ? `<span class="bm">${['•', '◦', '▪'][(b.ind || 0) % 3]}</span>` : b.t === 'num' ? '<span class="bm num"></span>' : b.t === 'todo' ? `<span class="bm"><button class="cbx${b.checked ? ' on' : ''}" data-e="check" aria-label="Done">${b.checked ? '✓' : ''}</button></span>` : b.t === 'toggle' ? `<span class="bm"><button class="tgl${b.open ? ' on' : ''}" data-e="tgl" aria-label="${b.open ? 'Collapse' : 'Expand'}">▶</button></span>` : b.t === 'callout' ? `<span class="bm cic"><button data-e="cicon" aria-label="Callout icon">${iconHtml(b.icon)}</button></span>` : '';
    const body = b.t === 'code' ? `<pre><code class="tx" contenteditable="true" spellcheck="false">${esc(b.text || '')}</code></pre>` : `<div class="tx${/^h/.test(b.t) ? ' ' + b.t : b.head ? ' ' + b.head : ''}" contenteditable="true" spellcheck="true" data-ph="${esc(PH[b.t] || '')}">${inlineHtml(b.text)}</div>`;
    h += `<div class="bc">${pre}${body}</div>`;
  } else if (b.t === 'hr') h += '<div class="bc"><hr></div>';
  else if (b.t === 'page') {const ok = b.pid && kindOf(b.pid); h += `<div class="bc"><div class="pl">${ok ? `<a data-nav="${b.pid}"><span class="li-ic">${esc(iconOf(b.pid))}</span><span class="li-t">${esc(titleOf(b.pid))}</span></a>` : `<span class="c-gray">📄 ${esc(String(b.label || 'Page not in this workspace').replace(/<[^>]+>/g, ''))}</span>`}</div></div>`}
  else h += `<div class="bc"><div class="rawh"></div><button class="rawe" data-e="src" title="Edit this block's source">‹/› Edit</button></div>`;
  h += '<button class="bcm" data-e="cm" hidden></button>';
  el.innerHTML = h;
  if (b.t === 'raw') renderContent(el.querySelector('.rawh'), b.raw);
  return el;
}
function renumber() {applyToggles(); let n = [], prev = null; for (const b of E.blocks) {if (b.t === 'num') {const d = b.ind || 0; if (!prev || prev.t !== 'num' && !(prev.ind > d)) n[d] = 0; n.length = d + 1; n[d] = (n[d] || 0) + 1; const m = b.el?.querySelector('.bm.num'); if (m) m.textContent = n[d] + '.'} else if (!(b.ind > 0)) n = []; prev = b}}
// text: show this instead of the stored text (a merge of yours and others' that is not saved yet).
function mountEditor(host, id, keepHist, text) {
  if (E.id !== id) {UNDO.stack = []; UNDO.redo = []; SEL.list = []}
  const p = page(id) || {}; E.id = id; E.last = text ?? p.content ?? ''; E.blocks = parseBlocks(E.last); if (!keepHist) E.histAt = 0; E.base = E.last; E.rev = p._rev || 0;
  host.innerHTML = ''; const w = document.createElement('div'); w.className = 'ct edr'; host.append(w); E.el = w;
  for (const b of E.blocks) w.append(blockEl(b));
  const tail = document.createElement('div'); tail.className = 'etail'; tail.dataset.e = 'tail'; tail.title = 'Click to add a block'; w.append(tail);
  renumber(); paintComments();
}
const bOf = el => el?.closest?.('.blk')?.__b;
const txOf = b => b.el?.querySelector('.tx');
function insertBlock(after, b, focus = true) {
  record('struct');
  const i = after ? E.blocks.indexOf(after) + 1 : E.blocks.length; E.blocks.splice(i, 0, b); b.dirty = true; b.gap = b.gap || 0;
  const el = blockEl(b); const ref = E.blocks[i + 1]?.el || E.el.querySelector('.etail'); E.el.insertBefore(el, ref);
  renumber(); changed(); if (focus && txOf(b)) setCaret(txOf(b), 0); return b;
}
function replaceBlock(b, caret) {const old = b.el; const off = caret === 'keep' && txOf(b) ? caretOff(txOf(b)) : caret; const el = blockEl(b); old.replaceWith(el); renumber(); if (caret != null && txOf(b)) setCaret(txOf(b), off); return el}
function removeBlock(b) {record('struct'); const i = E.blocks.indexOf(b); if (i < 0) return; E.blocks.splice(i, 1); b.el?.remove(); renumber(); changed()}
function readBlock(b) {const tx = txOf(b); if (!tx) return; const v = b.t === 'code' ? tx.innerText.replace(/\n$/, '') : domToMd(tx); if (v !== b.text) {b.text = v; b.dirty = true}}
function changed() {
  clearTimeout(E.saveT); E.saveT = setTimeout(flushSave, 700); setSaving('Saving…');
}
function flushSave() {
  clearTimeout(E.saveT); if (!E.id) return; const c = serialize(); if (c === E.last) {setSaving(''); return}
  const hist = Date.now() - E.histAt > 10 * 60e3; if (hist) E.histAt = Date.now();
  E.last = c; const id = E.id, base = E.base; E.base = c; E.inflight = (E.inflight || 0) + 1; let rev = 0;
  saveContent(id, c, hist, base, 0, r => {rev = r?.rev || 0}).then(t => {
    if (E.id !== id) return; E.inflight--;
    if (t == null) return; setSaving('Saved'); E.base = t; if (rev > (E.rev || 0)) E.rev = rev;
    // Others' changes were merged in: show the merged page, keeping your cursor where it was.
    if (t !== c && E.el?.isConnected) showMerged(t, true);
    liveMerge(); // anything others saved while this save was on its way
  }, () => {if (E.id === id) E.inflight--});
}
// Someone else saved the page you have open: their changes appear in place, merged with whatever you typed
// and have not saved yet. Your cursor stays in the block (and at the spot) where it was.
function liveMerge() {
  if (!E.id || !E.el?.isConnected || E.inflight > 0 || E.composing) return;
  const p = page(E.id); if (!p || p._rev == null || p._rev <= (E.rev || 0)) return;
  const theirs = p.content || ''; E.rev = p._rev;
  if (theirs === E.base) return;
  const mine = serialize(), {text} = window.Merge.merge3(E.base, mine, theirs);
  E.base = theirs;
  if (text !== mine) showMerged(text, false);
  E.last = text === theirs ? text : theirs;   // what is stored; your unsaved part still gets saved
  if (text !== theirs) changed();
}
function showMerged(text, saved) {
  UNDO.stack = []; UNDO.redo = []; SEL.list = [];
  const a = document.activeElement, cb = bOf(a), raw = cb ? (readBlock(cb), serBlock(cb, 0)) : null;
  const i = E.blocks.indexOf(cb), off = cb && txOf(cb) ? caretOff(txOf(cb)) : -1, top = $('#scroll')?.scrollTop;
  const host = E.el.parentElement, id = E.id, rev = E.rev, base = E.base, inflight = E.inflight;
  mountEditor(host, id, true, text);
  E.rev = rev; E.base = saved ? text : base; E.last = saved ? text : E.last; E.inflight = inflight;
  if ($('#scroll') && top != null) $('#scroll').scrollTop = top;
  if (i < 0) return;
  // The same block is the one with the same text nearest to where it was; else the block now at that place.
  let best = -1, dist = 1e9; E.blocks.forEach((b, k) => {if (serBlock(b, 0) === raw && Math.abs(k - i) < dist) {best = k; dist = Math.abs(k - i)}});
  const b = E.blocks[best >= 0 ? best : Math.min(i, E.blocks.length - 1)];
  if (b && txOf(b)) setCaret(txOf(b), Math.min(Math.max(off, 0), (txOf(b).textContent || '').length));
}
const setSaving = t => {const e = $('#edited'); if (e && t) e.textContent = t};
addEventListener('pagehide', () => E.id && flushSave());

/* ---- typing, keys and markdown shortcuts ---- */
const SHORT = [[/^#\s$/, 'h1'], [/^##\s$/, 'h2'], [/^###\s$/, 'h3'], [/^[-*+]\s$/, 'bul'], [/^1[.)]\s$/, 'num'], [/^\[\]\s$/, 'todo'], [/^\[ \]\s$/, 'todo'], [/^>\s$/, 'toggle'], [/^"\s$/, 'quote']];
function onInput(e) {
  const tx = e.target.closest?.('.tx'); const b = bOf(tx); if (!b) return;
  if (b.t !== 'code') {
    const t = tx.textContent.replace(/ /g, ' ');
    if (b.t === 'p' || b.t === 'bul') for (const [re, nt] of SHORT) if (re.test(t.slice(0, caretOff(tx)))) {const rest = domToMd(tx).replace(/^\S+\s/, ''); if (nt === b.t) break; b.t = nt; b.text = rest; b.dirty = true; replaceBlock(b, 0); changed(); return}
    if (b.t === 'p' && /^```$/.test(t)) {b.t = 'code'; b.text = ''; b.dirty = true; replaceBlock(b, 0); changed(); return}
    if (b.t === 'p' && /^---$/.test(t)) {b.t = 'hr'; b.text = ''; b.dirty = true; replaceBlock(b); insertBlock(b, {t: 'p', ind: b.ind, text: ''}); changed(); return}
    slashCheck(tx, b); mentionCheck(tx, b);
  }
  readBlock(b); changed();
}
function splitAtCaret(tx) {
  const r = selRange(); r.deleteContents(); const x = document.createRange(); x.selectNodeContents(tx); x.setStart(r.startContainer, r.startOffset);
  const d = document.createElement('div'); d.append(x.extractContents()); return domToMd(d);
}
function onKey(e) {
  if (menu.open && menu.key(e)) return;
  const tx = e.target.closest?.('.tx'); const b = bOf(tx); if (!b) return;
  const mod = e.metaKey || e.ctrlKey; const k = e.key;
  if (mod && (k.toLowerCase() === 'z' || k.toLowerCase() === 'y')) {e.preventDefault(); undoEd(k.toLowerCase() === 'y' || e.shiftKey); return}
  if (e.shiftKey && !mod && ((k === 'ArrowUp' && onFirstLine(tx)) || (k === 'ArrowDown' && onLastLine(tx))) && (k === 'ArrowUp' ? atStart(tx) || !tx.textContent : atEnd(tx) || !tx.textContent)) {const i = E.blocks.indexOf(b) + (k === 'ArrowUp' ? -1 : 1); if (E.blocks[i]) {e.preventDefault(); readBlock(b); selectRange(b, E.blocks[i])} return}
  if (k === 'Enter' || k === 'Tab' || (k === 'Backspace' && atStart(tx)) || (k === 'Delete' && atEnd(tx)) || (mod && /^[biuek]$/i.test(k))) record('struct');
  if (mod && !e.shiftKey && 'biu'.includes(k.toLowerCase()) && k.length === 1) {e.preventDefault(); document.execCommand({b: 'bold', i: 'italic', u: 'underline'}[k.toLowerCase()]); readBlock(b); changed(); return}
  if (mod && e.shiftKey && k.toLowerCase() === 's') {e.preventDefault(); document.execCommand('strikeThrough'); readBlock(b); changed(); return}
  if (mod && k.toLowerCase() === 'e') {e.preventDefault(); fmtCode(b); return}
  if (mod && k.toLowerCase() === 'k' && !selRange()?.collapsed) {e.preventDefault(); e.stopPropagation(); fmtLink(tx, b); return}
  if (mod && k.toLowerCase() === 's') {e.preventDefault(); flushSave(); return}
  if (b.t === 'code') {
    if (k === 'Tab') {e.preventDefault(); document.execCommand('insertText', false, '  ')}
    else if (k === 'Enter' && !e.shiftKey) {e.preventDefault(); if (atEnd(tx) && tx.textContent.endsWith('\n\n')) {tx.textContent = tx.textContent.replace(/\n+$/, ''); readBlock(b); insertBlock(b, {t: 'p', ind: b.ind, text: ''}); return} document.execCommand('insertText', false, '\n')}
    else if (k === 'Backspace' && !tx.textContent && !(b.ind > 0)) {e.preventDefault(); b.t = 'p'; b.dirty = true; replaceBlock(b, 0); changed()}
    return;
  }
  if (k === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (/^(bul|num|todo|quote|toggle)$/.test(b.t) && !tx.textContent.trim() && !tx.querySelector('.chip')) {if (b.ind > 0) b.ind--; else b.t = 'p'; b.dirty = true; replaceBlock(b, 0); changed(); return}
    const tail = splitAtCaret(tx); readBlock(b); b.dirty = true;
    if (b.t === 'toggle') {let nb; if (b.open) nb = insertBlock(b, {t: 'p', ind: (b.ind || 0) + 1, text: tail}); else {let i = E.blocks.indexOf(b), j = i; while (E.blocks[j + 1] && (E.blocks[j + 1].ind || 0) > (b.ind || 0)) j++; nb = insertBlock(E.blocks[j], {t: 'toggle', ind: b.ind, text: tail})} setCaret(txOf(nb), 0); return}
    const nt = /^(bul|num|todo)$/.test(b.t) ? b.t : 'p';
    if (b.t !== 'p' && /^h/.test(b.t) === false && b.t !== nt && b.t !== 'quote' && b.t !== 'callout') {}
    const nb = insertBlock(b, {t: nt, ind: b.ind, text: tail}); if (!tail && tx.textContent === '' && b.t === 'p') {}
    setCaret(txOf(nb), 0); return;
  }
  if (k === 'Enter' && e.shiftKey) {e.preventDefault(); document.execCommand('insertLineBreak'); readBlock(b); changed(); return}
  if (k === 'Backspace' && atStart(tx)) {
    e.preventDefault();
    if (b.t !== 'p') {b.t = 'p'; b.dirty = true; replaceBlock(b, 0); changed(); return}
    if (b.ind > 0) {b.ind--; b.dirty = true; replaceBlock(b, 0); changed(); return}
    const i = E.blocks.indexOf(b); const prev = E.blocks[i - 1]; if (!prev) return;
    const ptx = txOf(prev);
    if (ptx && prev.t !== 'code') {const at = ptx.textContent.length; readBlock(b); prev.text = (prev.text || '') + (b.text || ''); prev.dirty = true; removeBlock(b); replaceBlock(prev); setCaret(txOf(prev), at); changed(); return}
    if (!tx.textContent && !tx.querySelector('.chip')) {removeBlock(b); focusNear(i - 1, -1, true); return}
    selectBlock(prev); return;
  }
  if (k === 'Delete' && atEnd(tx)) {const i = E.blocks.indexOf(b); const nx = E.blocks[i + 1]; if (nx && txOf(nx) && nx.t !== 'code') {e.preventDefault(); const at = tx.textContent.length; readBlock(b); readBlock(nx); b.text = (b.text || '') + (nx.text || ''); b.dirty = true; removeBlock(nx); replaceBlock(b); setCaret(txOf(b), at); changed()} return}
  if (k === 'Tab') {e.preventDefault(); const i = E.blocks.indexOf(b); const prev = E.blocks[i - 1]; readBlock(b); if (e.shiftKey) {if (!(b.ind > 0)) return; b.ind--} else {if (!prev || (b.ind || 0) > (prev.ind || 0)) return; b.ind = (b.ind || 0) + 1} b.dirty = true; replaceBlock(b, 'keep'); changed(); return}
  if (k === 'ArrowUp' && onFirstLine(tx)) {const i = E.blocks.indexOf(b); if (focusNear(i - 1, -1)) e.preventDefault(); return}
  if (k === 'ArrowDown' && onLastLine(tx)) {const i = E.blocks.indexOf(b); if (focusNear(i + 1, 1, false, true)) e.preventDefault(); return}
}
function focusNear(i, dir, end = true, start = false) {for (let j = i; j >= 0 && j < E.blocks.length; j += dir) {const t = txOf(E.blocks[j]); if (t) {setCaret(t, start ? 0 : end ? null : 0); return true}} return false}
function selectBlock(b) {b.el.classList.add('picked'); b.el.scrollIntoView({block: 'nearest'}); setTimeout(() => b.el?.classList.remove('picked'), 900)}
function onPaste(e) {
  const tx = e.target.closest?.('.tx'); const b = bOf(tx); if (!b) return;
  const text = e.clipboardData.getData('text/plain'); if (text == null) return; e.preventDefault(); record('struct');
  if (b.t === 'code' || !text.includes('\n')) {document.execCommand('insertText', false, b.t === 'code' ? text : text.replace(/\n/g, ' ')); readBlock(b); changed(); return}
  const nb = parseBlocks(text); if (!nb.length) return; const first = nb.shift();
  if (TEXT_T.has(first.t) && first.t !== 'code') document.execCommand('insertText', false, ''), (() => {const tail = splitAtCaret(tx); readBlock(b); b.text = (b.text || '') + (first.text || ''); b.dirty = true; replaceBlock(b); let at = b; for (const x of nb) at = insertBlock(at, {...x, ind: (x.ind || 0) + (b.ind || 0)}, false); if (tail) at = insertBlock(at, {t: 'p', ind: b.ind, text: tail}, false); if (txOf(at)) setCaret(txOf(at), null)})();
  else {let at = b; for (const x of [first, ...nb]) at = insertBlock(at, x, false)}
  changed();
}
function fmtCode(b) {const r = selRange(); if (!r || r.collapsed) return; const c = document.createElement('code'); c.textContent = r.toString(); r.deleteContents(); r.insertNode(c); readBlock(b); changed()}
function fmtLink(tx, b) {
  const r = selRange(); if (!r || r.collapsed) return; const saved = r.cloneRange();
  openPop(r, `<div class="ph">Link to a web page or a workspace page</div><input type="text" placeholder="https://… or search pages" aria-label="Link"><div class="ol"></div>`);
  const inp = pop.querySelector('input'); const draw = () => {const q = inp.value.trim(); pop.querySelector('.ol').innerHTML = /^https:\/\//.test(q) ? `<button class="opt" data-u="${esc(q)}">🔗 Link to ${esc(q.slice(0, 50))}</button>` : searchAll(q, 8).map(x => `<button class="opt" data-p="${x.id}">${esc(iconOf(x.id))} ${esc(titleOf(x.id))}</button>`).join('')};
  draw(); inp.oninput = draw;
  const apply = href => {closePop(); const s = getSelection(); s.removeAllRanges(); s.addRange(saved); document.execCommand('createLink', false, href); readBlock(b); replaceBlock(b); changed()};
  inp.onkeydown = e => {if (e.key === 'Enter') {e.preventDefault(); const f = pop.querySelector('.opt'); f && f.click()}};
  pop.querySelector('.ol').onclick = e => {const o = e.target.closest('.opt'); if (!o) return; apply(o.dataset.u || 'https://app.notion.com/p/' + o.dataset.p)};
}

/* ---- slash and @ menus ---- */
const menu = {open: false, items: [], sel: 0, start: 0, tx: null, b: null, kind: '',
  key(e) {if (e.key === 'ArrowDown') {this.sel = (this.sel + 1) % Math.max(1, this.items.length); this.draw(); e.preventDefault(); return true} if (e.key === 'ArrowUp') {this.sel = (this.sel - 1 + this.items.length) % Math.max(1, this.items.length); this.draw(); e.preventDefault(); return true} if (e.key === 'Enter' || e.key === 'Tab') {if (this.items[this.sel]) {e.preventDefault(); this.pick(this.items[this.sel]); return true}} if (e.key === 'Escape') {this.close(); e.preventDefault(); return true} return false},
  close() {if (!this.open) return; this.open = false; $('#smenu').style.display = 'none'},
  draw() {const m = $('#smenu'); if (!this.items.length) {m.innerHTML = '<div class="ph">No results</div>'; return} let g = ''; m.innerHTML = this.items.map((it, i) => (it.g !== g ? `<div class="ph">${esc(g = it.g)}</div>` : '') + `<button class="opt${i === this.sel ? ' sel' : ''}" data-i="${i}"><span class="si">${esc(it.ic)}</span><span><b>${esc(it.n)}</b>${it.d ? `<small>${esc(it.d)}</small>` : ''}</span></button>`).join(''); m.querySelector('.sel')?.scrollIntoView({block: 'nearest'})},
  show(tx, b, kind, start) {this.open = true; this.tx = tx; this.b = b; this.kind = kind; this.start = start; this.sel = 0; const m = $('#smenu'); m.style.display = 'block'; const r = selRange(); const rc = (r && r.getClientRects()[0]) || tx.getBoundingClientRect(); m.style.left = Math.max(8, Math.min(innerWidth - 330, rc.left)) + 'px'; m.style.top = (rc.bottom + 320 < innerHeight ? rc.bottom + 6 : Math.max(8, rc.top - 326)) + 'px'},
  query() {const t = this.tx.textContent.replace(/ /g, ' '); const c = caretOff(this.tx); return c < this.start ? null : t.slice(this.start, c)},
  stripQuery() {const c = caretOff(this.tx); const r = document.createRange(); const w = document.createTreeWalker(this.tx, NodeFilter.SHOW_TEXT); let n, pos = 0, s = null, en = null; while ((n = w.nextNode())) {const L = n.length; if (!s && this.start - 1 <= pos + L) s = [n, this.start - 1 - pos]; if (!en && c <= pos + L) {en = [n, c - pos]; break} pos += L} if (s && en) {r.setStart(...s); r.setEnd(...en); r.deleteContents(); getSelection().removeAllRanges(); getSelection().addRange(r)}},
  pick(it) {const tx = this.tx, b = this.b; this.stripQuery(); this.close(); readBlock(b); it.run(tx, b); changed()}
};
const SLASH = [
  ['Basic blocks', '¶', 'Text', 'Just start writing with plain text', 'text', b => b.t = 'p'],
  ['Basic blocks', 'H1', 'Heading 1', 'Big section heading', 'h1 #', b => b.t = 'h1'],
  ['Basic blocks', 'H2', 'Heading 2', 'Medium section heading', 'h2 ##', b => b.t = 'h2'],
  ['Basic blocks', 'H3', 'Heading 3', 'Small section heading', 'h3 ###', b => b.t = 'h3'],
  ['Basic blocks', '•', 'Bulleted list', 'Create a simple bulleted list', 'bullet ul -', b => b.t = 'bul'],
  ['Basic blocks', '1.', 'Numbered list', 'Create a list with numbering', 'numbered ol', b => b.t = 'num'],
  ['Basic blocks', '☑', 'To-do list', 'Track tasks with a to-do list', 'todo checkbox task', b => {b.t = 'todo'; b.checked = false}],
  ['Basic blocks', '❝', 'Quote', 'Capture a quote', 'quote blockquote', b => b.t = 'quote'],
  ['Basic blocks', '💡', 'Callout', 'Make writing stand out', 'callout note', b => {b.t = 'callout'; b.icon = '💡'; b.color = 'gray_bg'}],
  ['Basic blocks', '‹›', 'Code', 'Capture a code snippet', 'code snippet', b => {b.t = 'code'; b.text = (b.text || '').replace(/<br>/g, '\n')}],
  ['Basic blocks', '—', 'Divider', 'Visually divide blocks', 'divider hr line', 'hr'],
  ['Basic blocks', '▸', 'Toggle list', 'Hide content inside a toggle', 'toggle collapse details', b => {b.t = 'toggle'; b.open = true}],
  ['Pages', '📄', 'Page', 'Embed a sub-page inside this page', 'page subpage new', 'page'],
  ['Pages', '↗', 'Link to page', 'Link to an existing page', 'link page mention', 'linkpage'],
  ['Pages', '🗃️', 'Database – Inline', 'Add an inline table database', 'database table inline', 'db'],
  ['Media', '⧉', 'Embed', 'Video, design, document, map or form from a link', 'embed video youtube vimeo loom figma google docs sheets slides maps spotify codepen miro airtable typeform calendly canva', 'embed'],
  ['Media', '🖼', 'Image', 'Upload a picture', 'image picture photo upload', 'image'],
  ['Media', '📎', 'File', 'Upload any file as an attachment', 'file attachment upload pdf document', 'file'],
  ['Inline', '@', 'Mention a person or page', 'Type @ in the text too', 'mention person @', 'mention'],
  ['Inline', '📅', 'Date or reminder', "Insert today's date", 'date today', 'date']
];
function slashCheck(tx, b) {
  if (menu.open) {const q = menu.query(); if (q == null || /\s\s/.test(q) || q.length > 24) return menu.close(); menu.items = menu.kind === '/' ? slashItems(q) : mentionItems(q); if (!menu.items.length && q.length > 3) return menu.close(); menu.sel = Math.min(menu.sel, Math.max(0, menu.items.length - 1)); menu.draw(); return}
  const c = caretOff(tx); const t = tx.textContent.replace(/ /g, ' ');
  if (t[c - 1] === '/' && (c === 1 || /\s/.test(t[c - 2]))) {menu.show(tx, b, '/', c); menu.items = slashItems(''); menu.draw()}
}
function mentionCheck(tx, b) {if (menu.open) return; const c = caretOff(tx); const t = tx.textContent.replace(/ /g, ' '); if (t[c - 1] === '@' && (c === 1 || /\s/.test(t[c - 2]))) {menu.show(tx, b, '@', c); menu.items = mentionItems(''); menu.draw()}}
function slashItems(q) {
  q = q.toLowerCase();
  return SLASH.filter(s => (canUpload() || (s[5] !== 'image' && s[5] !== 'file')) && (!q || s[2].toLowerCase().includes(q) || s[4].includes(q))).map(([g, ic, n, d, , act]) => ({g, ic, n, d, run: (tx, b) => slashRun(act, b)}));
}
function slashRun(act, b) {
  record('struct');
  if (typeof act === 'function') {
    const empty = !b.text?.trim();
    if (empty || b.t === 'p') {act(b); b.dirty = true; replaceBlock(b, null); if (txOf(b)) setCaret(txOf(b), null)}
    else {const nb = {t: 'p', ind: b.ind, text: ''}; act(nb); insertBlock(b, nb)}
    return;
  }
  const after = !b.text?.trim() && b.t === 'p' ? (() => {const i = E.blocks.indexOf(b); removeBlock(b); return E.blocks[i - 1] || null})() : b;
  const add = nb => {const x = insertBlock(after, nb, false); return x};
  if (act === 'hr') {add({t: 'hr', ind: 0}); focusNear(E.blocks.indexOf(after) + 2, 1, false, true) || insertBlock(E.blocks[E.blocks.indexOf(after) + 1], {t: 'p', ind: 0, text: ''})}
  else if (act === 'toggle') {const nb = add({t: 'raw', ind: 0, raw: '<toggle>\n<b>Toggle</b>\n\n- \n</toggle>'}); editSource(nb)}
  else if (act === 'page') {const id = newId(); savePage(id, {title: '', parent: E.id, parentType: isDb(E.id) ? 'database' : 'page', content: '', icon: '', deleted: false}); add({t: 'page', ind: 0, pid: id}); flushSave(); go(id); setTimeout(() => $('#ttl')?.focus(), 150)}
  else if (act === 'linkpage') pickPage(after?.el || E.el, 'Link to page…', pid => {if (pid) {add({t: 'page', ind: 0, pid}); flushSave()}});
  else if (act === 'db') {const id = newId(); write('dbs', id, {title: 'Untitled database', icon: '🗃️', parent: E.id, inline: true, deleted: false, sources: JSON.stringify([{name: 'Main', schema: {Name: {type: 'title'}, Status: {type: 'status', options: [{name: 'Not started', color: 'gray'}, {name: 'In progress', color: 'blue'}, {name: 'Done', color: 'green'}]}, Owner: {type: 'person'}, Date: {type: 'date'}, Tags: {type: 'multi_select', options: []}}, views: [{name: 'Table', type: 'table'}, {name: 'Board', type: 'board', groupBy: 'Status'}]}])}); add({t: 'raw', ind: 0, raw: `<database url="https://app.notion.com/p/${id}" inline="true">Untitled database</database>`}); flushSave()}
  else if (act === 'image' || act === 'file') {
    const pid = E.id;
    uploadFor(pid, act === 'image' ? 'image/png,image/jpeg,image/gif,image/webp,image/avif' : '').then(r => {
      if (!r || E.id !== pid) return; const name = r.name.replace(/[<>"]/g, '');
      add({t: 'raw', ind: 0, raw: act === 'image' && r.type.startsWith('image/') ? `<image source="${r.url}">${name}</image>` : `<file source="${r.url}">${name}</file>`}); flushSave();
    });
  }
  else if (act === 'embed') {
    const at = after?.el || E.el;
    openPop(at, `<div class="ph">Paste a link to embed</div><input type="text" placeholder="https://…" aria-label="Link"><p class="hint" style="padding:6px 8px 2px">${window.NO_EMBEDS ? 'The link is added as a link card.' : 'Shown in place: ' + LIB.EMBEDS.map(x => x[0]).join(', ') + '. Any other link becomes a link card.'}</p>`);
    const ein = pop.querySelector('input'); setTimeout(() => ein.focus(), 80);
    ein.onkeydown = ev => {if (ev.key !== 'Enter') return; const u = ev.target.value.trim(); if (!/^https:\/\/\S+$/.test(u)) {toast('Enter a link that starts with https://'); return} closePop(); add({t: 'raw', ind: 0, raw: `<embed source="${u.replace(/"/g, '%22')}">${u.replace(/[<>]/g, '')}</embed>`}); flushSave()};
  }
  else if (act === 'mention') {const nb = (after === b) ? b : add({t: 'p', ind: 0, text: ''}); const tx = txOf(nb); setCaret(tx, null); document.execCommand('insertText', false, '@'); mentionCheck(tx, nb)}
  else if (act === 'date') {const nb = (after === b) ? b : add({t: 'p', ind: 0, text: ''}); const tx = txOf(nb); setCaret(tx, null); insertChip(tx, nb, `<mention-date start="${today()}"/>`, '@' + today(), 'mdt')}
}
function mentionItems(q) {
  q = q.toLowerCase(); const ppl = Object.entries(S.users).filter(([, n]) => String(n).toLowerCase().includes(q)).slice(0, 6).map(([id, n]) => ({g: 'People', ic: '👤', n, run: (tx, b) => insertChip(tx, b, `<mention-user url="user://${id}"/>`, '@' + n, 'mu')}));
  const pgs = searchAll(q || ' ', 8).filter(x => !q || titleOf(x.id).toLowerCase().includes(q)).slice(0, 8).map(x => ({g: 'Link to page', ic: iconOf(x.id), n: titleOf(x.id), d: pathOf(x.id), run: (tx, b) => insertChip(tx, b, `<mention-page url="https://app.notion.com/p/${x.id}"/>`, `<a data-nav="${x.id}">${esc(iconOf(x.id))} ${esc(titleOf(x.id))}</a>`, 'mp', true)}));
  const dt = 'today'.startsWith(q) || 'date'.startsWith(q) ? [{g: 'Date', ic: '📅', n: 'Today', d: today(), run: (tx, b) => insertChip(tx, b, `<mention-date start="${today()}"/>`, '@' + today(), 'mdt')}] : [];
  return [...ppl, ...dt, ...pgs];
}
function insertChip(tx, b, raw, html, cls, isHtml) {
  record('struct');
  const r = selRange(); if (!r) return; const t = document.createElement('template'); t.innerHTML = chip(raw, isHtml ? html : esc(html), cls) + ' ';
  const frag = t.content; const last = frag.lastChild; r.deleteContents(); r.insertNode(frag); const s = getSelection(); const nr = document.createRange(); nr.setStartAfter(last); nr.collapse(true); s.removeAllRanges(); s.addRange(nr);
  readBlock(b); changed();
}

/* ---- block menu, drag and drop, source editing ---- */
function blockMenu(anchor, b) {
  const conv = TEXT_T.has(b.t) ? [['p', 'Text'], ['toggle', 'Toggle list'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['bul', 'Bulleted list'], ['num', 'Numbered list'], ['todo', 'To-do list'], ['quote', 'Quote'], ['callout', 'Callout'], ['code', 'Code']] : [];
  const COLORS = ['', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
  openPop(anchor, `<button class="opt" data-x="del">🗑 Delete</button><button class="opt" data-x="dup">⧉ Duplicate</button><button class="opt" data-x="cm">💬 Comment</button>${b.t !== 'page' ? '<button class="opt" data-x="src">‹/› Edit source</button>' : ''}<button class="opt" data-x="up">↑ Move up</button><button class="opt" data-x="down">↓ Move down</button>${conv.length ? '<div class="ph">Turn into</div>' + conv.map(([t, n]) => `<button class="opt${b.t === t ? ' sel' : ''}" data-t="${t}">${n}</button>`).join('') + '<div class="ph">Color</div><div class="cgrid">' + COLORS.map(c => `<button data-c="${c}" class="${c ? 'c-' + c : ''}" title="${c || 'Default'}">A</button>`).join('') + COLORS.slice(1).map(c => `<button data-c="${c}_bg" class="bgc c-${c}_bg" title="${c} background">A</button>`).join('') + '</div>' : ''}`);
  pop.onclick = e => {
    const o = e.target.closest('[data-x],[data-t],[data-c]'); if (!o) return; closePop(); pop.onclick = null; readBlock(b); record('struct');
    const i = E.blocks.indexOf(b); const d = o.dataset;
    // With several blocks selected, Delete and Duplicate act on all of them.
    if (SEL.list.length > 1 && SEL.list.includes(b) && (d.x === 'del' || d.x === 'dup')) {selKey({key: d.x === 'del' ? 'Delete' : 'd', metaKey: d.x === 'dup', ctrlKey: false, shiftKey: false}); return}
    if (d.x === 'del') {if (b.t === 'toggle') {const kids = []; for (let k = i + 1; E.blocks[k] && (E.blocks[k].ind || 0) > (b.ind || 0); k++) kids.push(E.blocks[k]); for (const x of kids) removeBlock(x)} removeBlock(b); return}
    if (d.x === 'dup') {const c = {...b, el: null, raw: b.dirty ? null : b.raw, gap: 0}; if (!b.dirty) c.raw = b.raw; insertBlock(b, c, false); return}
    if (d.x === 'cm') {openComments({quote: plainOf(b).slice(0, 120)}); return}
    if (d.x === 'src') {editSource(b); return}
    if (d.x === 'up' || d.x === 'down') {const j = d.x === 'up' ? i - 1 : i + 1; if (j < 0 || j >= E.blocks.length) return; moveBlock(b, d.x === 'up' ? E.blocks[j] : E.blocks[j], d.x === 'down'); return}
    if (d.t) {b.t = d.t; if (d.t === 'code') b.text = (b.text || '').replace(/<br>/g, '\n'); if (d.t === 'callout') b.icon = b.icon || '💡'; b.dirty = true; replaceBlock(b, null); changed(); return}
    if (d.c != null) {b.color = d.c || null; b.dirty = true; replaceBlock(b); changed()}
  };
}
function moveBlock(b, target, after) {
  record('struct');
  const i = E.blocks.indexOf(b); let n = 1; if (b.t === 'toggle') while (E.blocks[i + n] && (E.blocks[i + n].ind || 0) > (b.ind || 0)) n++;
  const grp = E.blocks.splice(i, n); if (grp.includes(target)) {E.blocks.splice(i, 0, ...grp); return}
  if (after && target.t === 'toggle') {let k = E.blocks.indexOf(target); while (E.blocks[k + 1] && (E.blocks[k + 1].ind || 0) > (target.ind || 0)) k++; target = E.blocks[k]}
  let j = E.blocks.indexOf(target); if (after) j++; const d = (target.ind || 0) - (b.ind || 0); for (const x of grp) {x.ind = Math.max(0, (x.ind || 0) + (after && target.t === 'toggle' && target.open ? 0 : d)); x.dirty = true}
  b.gap = 0; E.blocks.splice(j, 0, ...grp); const ref = E.blocks[j + grp.length]?.el || E.el.querySelector('.etail'); for (const x of grp) {const el = blockEl(x); x.el && x.el.remove(); E.el.insertBefore(el, ref)} renumber(); changed();
}
function editSource(b) {
  readBlock(b); const src = b.dirty || b.raw == null ? serBlock({...b, gap: 0}) : b.raw;
  const bc = b.el.querySelector('.bc'); bc.innerHTML = `<textarea class="srced" spellcheck="false" aria-label="Block source">${esc(src)}</textarea><div class="bar show"><button class="btn pri" data-e="srcok">Done</button><button class="btn" data-e="srcno">Cancel</button><span class="hint">Notion-flavoured Markdown for this block</span></div>`;
  const ta = bc.querySelector('textarea'); const fit = () => {ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 4 + 'px'}; ta.oninput = fit; fit(); ta.focus();
  ta.onkeydown = e => {if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {e.preventDefault(); bc.querySelector('[data-e=srcok]').click()} if (e.key === 'Escape') bc.querySelector('[data-e=srcno]').click()};
  b.srcDone = ok => {
    if (!ok) {replaceBlock(b); return}
    const nb = parseBlocks(ta.value); const i = E.blocks.indexOf(b); b.el.remove(); E.blocks.splice(i, 1);
    const ref = E.blocks[i]?.el || E.el.querySelector('.etail');
    nb.forEach((x, k) => {x.dirty = false; x.gap = k ? x.gap : 0; E.blocks.splice(i + k, 0, x); E.el.insertBefore(blockEl(x), ref)});
    renumber(); changed(); paintComments();
  };
}
// Undo and redo for the whole page: each command (a burst of typing, Enter, a paste, a move, a delete, a turn-into)
// is one step, with the block and caret it happened in. Others' merged changes start a fresh history.
const UNDO = {stack: [], redo: [], at: 0, blk: null, hold: false};
function edSnap() {
  const a = document.activeElement, b = bOf(a); if (b) readBlock(b); const tx = b && txOf(b);
  return {text: serialize(), i: b ? E.blocks.indexOf(b) : (UNDO.selI ?? 0), off: tx && tx.contains(a) && selRange() ? caretOff(tx) : 0};
}
function record(kind) {
  if (!E.el || UNDO.hold || UNDO.busy) return;
  const now = Date.now(), b = bOf(document.activeElement);
  if (kind === 'type' && UNDO.blk === b && now - UNDO.at < 1200) {UNDO.at = now; return}
  const sn = edSnap(); const top = UNDO.stack[UNDO.stack.length - 1];
  if (!top || top.text !== sn.text) {UNDO.stack.push(sn); if (UNDO.stack.length > 200) UNDO.stack.shift()}
  UNDO.redo = []; UNDO.at = now; UNDO.blk = kind === 'type' ? b : null;
  if (kind !== 'type') {UNDO.hold = true; setTimeout(() => {UNDO.hold = false})}
}
function undoEd(redo) {
  if (!E.el) return; const from = redo ? UNDO.redo : UNDO.stack, to = redo ? UNDO.stack : UNDO.redo;
  const cur = edSnap(); let sn; while ((sn = from.pop()) && sn.text === cur.text);
  if (!sn) {toast(redo ? 'Nothing to redo' : 'Nothing to undo', 1200); return}
  to.push(cur); UNDO.busy = true; clearSel();
  const host = E.el.parentElement, rev = E.rev, base = E.base, last = E.last, inflight = E.inflight;
  mountEditor(host, E.id, true, sn.text); E.rev = rev; E.base = base; E.last = last; E.inflight = inflight;
  const b = E.blocks[Math.min(Math.max(sn.i, 0), E.blocks.length - 1)]; if (b && txOf(b)) setCaret(txOf(b), Math.min(sn.off, (txOf(b).textContent || '').length));
  UNDO.blk = null; UNDO.busy = false; changed();
}

// Several blocks at once: Shift+click, drag across blocks, or Shift+Arrow at a block's edge; then Delete, copy, cut,
// duplicate (Cmd/Ctrl+D) or drag them together. Escape or a plain click ends the selection.
const SEL = {list: [], anchor: null, down: null};
function paintSel() {for (const b of E.blocks || []) b.el?.classList.toggle('sel', SEL.list.includes(b))}
function clearSel() {if (!SEL.list.length) return; SEL.list = []; paintSel()}
function selectRange(a, z) {
  const i = E.blocks.indexOf(a), j = E.blocks.indexOf(z); if (i < 0 || j < 0) return;
  SEL.anchor = a; SEL.list = E.blocks.slice(Math.min(i, j), Math.max(i, j) + 1).filter(b => !b.el?.classList.contains('hid')); UNDO.selI = Math.min(i, j);
  document.activeElement?.blur?.(); getSelection().removeAllRanges(); paintSel();
}
function selKey(e) {
  if (!SEL.list.length || !E.el) return false; const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
  const sorted = () => SEL.list.slice().sort((a, b) => E.blocks.indexOf(a) - E.blocks.indexOf(b));
  const md = () => {const l = sorted(); const a = E.blocks.indexOf(l[0]), z = E.blocks.indexOf(l[l.length - 1]) + 1; const shift = Math.min(...l.map(b => b.ind || 0)); for (const b of l) readBlock(b); return serRange(a, z, shift)};
  if (k === 'escape') {clearSel(); return true}
  if (k === 'backspace' || k === 'delete') {record('struct'); const l = sorted(); const at = E.blocks.indexOf(l[0]); SEL.list = []; for (const b of l) removeBlock(b); if (!E.blocks.length) insertBlock(null, {t: 'p', text: ''}); focusNear(Math.min(at, E.blocks.length - 1), -1); return true}
  if (mod && (k === 'c' || k === 'x')) {navigator.clipboard?.writeText(md()).then(() => toast(k === 'x' ? 'Cut' : 'Copied', 900), () => {}); if (k === 'x') {record('struct'); const l = sorted(); SEL.list = []; for (const b of l) removeBlock(b); if (!E.blocks.length) insertBlock(null, {t: 'p', text: ''})} return true}
  if (mod && k === 'd') {record('struct'); const l = sorted(); let after = l[l.length - 1]; const copies = []; for (const b of l) {readBlock(b); const c = {...b, el: null, gap: 0, raw: b.dirty ? null : b.raw}; after = insertBlock(after, c, false); copies.push(c)} SEL.list = copies; paintSel(); return true}
  if (mod && k === 'a') return false;
  if (e.key.length === 1 && !mod) {clearSel(); return false}
  if (k === 'arrowup' || k === 'arrowdown') {if (!e.shiftKey) {const l = sorted(); clearSel(); focusNear(E.blocks.indexOf(k === 'arrowup' ? l[0] : l[l.length - 1]), k === 'arrowup' ? -1 : 1); return true}
    const l = sorted(); const edge = SEL.anchor === l[0] ? l[l.length - 1] : l[0]; const j = E.blocks.indexOf(edge) + (k === 'arrowup' ? -1 : 1); if (E.blocks[j]) selectRange(SEL.anchor, E.blocks[j]); return true}
  return false;
}
const plainOf = b => b.el?.querySelector('.tx')?.textContent || b.el?.querySelector('.bc')?.textContent || '';
let dragB = null;
function edClick(e) {
  if (e.target.closest?.('[data-e]') && !e.target.closest?.('[data-e=drag]')) record('struct');
  const t = e.composedPath()[0]; const x = t.closest?.('[data-e]'); if (!x || !E.el?.contains(x)) return false;
  const b = bOf(x); const k = x.dataset.e;
  if (k === 'tail') {const last = E.blocks[E.blocks.length - 1]; if (last && last.t === 'p' && !last.text) setCaret(txOf(last), 0); else insertBlock(last || null, {t: 'p', ind: 0, text: ''}); return true}
  if (!b) return false;
  if (k === 'plus') {const nb = insertBlock(b, {t: 'p', ind: 0, text: ''}); const tx = txOf(nb); document.execCommand('insertText', false, '/'); slashCheck(tx, nb); return true}
  if (k === 'drag') {blockMenu(x, b); return true}
  if (k === 'tgl') {b.open = !b.open; x.classList.toggle('on', b.open); applyToggles(); if (b.open) {const i = E.blocks.indexOf(b); const nx = E.blocks[i + 1]; if (!nx || (nx.ind || 0) <= (b.ind || 0)) insertBlock(b, {t: 'p', ind: (b.ind || 0) + 1, text: ''})} return true}
  if (k === 'check') {readBlock(b); b.checked = !b.checked; b.dirty = true; replaceBlock(b); changed(); return true}
  if (k === 'cicon') {iconPickFn(x, ic => {b.icon = ic; b.dirty = true; replaceBlock(b); changed()}); return true}
  if (k === 'src') {editSource(b); return true}
  if (k === 'srcok') {b.srcDone?.(true); return true}
  if (k === 'srcno') {b.srcDone?.(false); return true}
  if (k === 'cm') {openComments({focusBlock: b}); return true}
  return false;
}
function iconPickFn(anchor, cb) {
  const EM = '💡 📌 ⚠️ ❗ ✅ ❓ 📣 🔥 ⭐ 🧠 💰 📅 🔒 👉 ℹ️ 🚀'.split(' ');
  openPop(anchor, `<div style="display:flex;flex-wrap:wrap;gap:2px">${EM.map(e => `<button class="opt" style="width:auto" data-e2="${e}">${e}</button>`).join('')}</div><input type="text" placeholder="Or paste an emoji" maxlength="8" aria-label="Emoji">`);
  pop.onclick = e => {const o = e.target.closest('[data-e2]'); if (o) {closePop(); pop.onclick = null; cb(o.dataset.e2)}};
  pop.querySelector('input').onkeydown = e => {if (e.key === 'Enter' && e.target.value.trim()) {closePop(); pop.onclick = null; cb(e.target.value.trim())}};
}
function wireEditor() {
  const v = $('#view');
  v.addEventListener('input', e => {if (E.el?.contains(e.target) && e.target.closest('.tx')) onInput(e)});
  v.addEventListener('beforeinput', e => {if (E.el?.contains(e.target) && e.target.closest('.tx')) record(/^(insertText|insertCompositionText|deleteContentBackward|deleteContentForward)$/.test(e.inputType) ? 'type' : 'struct')});
  // Selecting blocks with the mouse: Shift+click extends from the caret's block; a press in one block and release in another selects the run.
  v.addEventListener('mousedown', e => {
    const b = E.el?.contains(e.target) ? bOf(e.target) : null; if (!b) {if (!e.target.closest?.('.pop')) clearSel(); return}
    if (e.shiftKey) {const from = SEL.anchor && E.blocks.includes(SEL.anchor) && SEL.list.length ? SEL.anchor : bOf(document.activeElement); if (from && from !== b) {e.preventDefault(); selectRange(from, b); return}}
    if (!e.target.closest('.bdrag') || !SEL.list.includes(b)) clearSel(); SEL.down = b;
  });
  v.addEventListener('mouseup', e => {const a = SEL.down; SEL.down = null; const b = E.el?.contains(e.target) ? bOf(e.target) : null; if (a && b && a !== b && !e.shiftKey && !dragB) selectRange(a, b)});
  document.addEventListener('keydown', e => {
    if (!E.el?.isConnected) return;
    if (SEL.list.length && selKey(e)) {e.preventDefault(); return}
    // Undo also works when the caret is not in a block (after deleting or moving blocks with the mouse).
    const t = e.target; if ((e.metaKey || e.ctrlKey) && /^[zy]$/i.test(e.key) && !t.closest?.('.tx') && !/INPUT|TEXTAREA|SELECT/.test(t.tagName || '') && !t.isContentEditable) {e.preventDefault(); undoEd(e.key.toLowerCase() === 'y' || e.shiftKey)}
  }, true);
  // While an input method is composing a character, a live merge waits (redrawing would break the composition).
  v.addEventListener('compositionstart', () => {E.composing = true});
  v.addEventListener('compositionend', () => {E.composing = false; liveMerge()});
  v.addEventListener('keydown', e => {if (E.el?.contains(e.target) && e.target.closest('.tx')) onKey(e)});
  v.addEventListener('paste', e => {if (E.el?.contains(e.target) && e.target.closest('.tx')) onPaste(e)});
  v.addEventListener('focusout', e => {const tx = e.target.closest?.('.tx'); const b = bOf(tx); if (!b || b.t === 'code') return; setTimeout(() => {if (document.activeElement === tx || !b.el?.isConnected) return; readBlock(b); if (/\*|_|`|~~|\[/.test(b.text || '')) {const h = inlineHtml(b.text); if (tx.innerHTML !== h) tx.innerHTML = h} flushSave(); if (E.id && (page(E.id)?.content || '') !== E.last && !E.el?.contains(document.activeElement)) render(true)}, 150)});
  v.addEventListener('dragstart', e => {const d = e.target.closest?.('.bdrag'); if (!d) return; dragB = bOf(d); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-block', '1'); dragB.el.classList.add('dragging')});
  v.addEventListener('dragover', e => {if (!dragB) return; const el = e.target.closest?.('.blk'); if (!el || !E.el.contains(el)) return; e.preventDefault(); const r = el.getBoundingClientRect(); for (const x of E.el.querySelectorAll('.dropb,.dropa')) x.classList.remove('dropb', 'dropa'); el.classList.add(e.clientY < r.top + r.height / 2 ? 'dropb' : 'dropa')});
  v.addEventListener('drop', e => {if (!dragB) return; const el = e.target.closest?.('.blk'); e.preventDefault(); const tb = bOf(el); const after = el?.classList.contains('dropa'); for (const x of E.el.querySelectorAll('.dropb,.dropa')) x.classList.remove('dropb', 'dropa'); if (tb && tb !== dragB) {if (SEL.list.length > 1 && SEL.list.includes(dragB) && !SEL.list.includes(tb)) {const l = SEL.list.slice().sort((x, y) => E.blocks.indexOf(x) - E.blocks.indexOf(y)); record('struct'); UNDO.hold = true; let t = tb, a = after; for (const x of l) {moveBlock(x, t, a); t = x; a = true} paintSel()} else moveBlock(dragB, tb, after)} dragB.el?.classList.remove('dragging'); dragB = null});
  v.addEventListener('dragend', () => {dragB?.el?.classList.remove('dragging'); dragB = null; for (const x of E.el?.querySelectorAll('.dropb,.dropa') || []) x.classList.remove('dropb', 'dropa')});
  $('#smenu').addEventListener('mousedown', e => e.preventDefault());
  $('#smenu').addEventListener('click', e => {const o = e.target.closest('.opt'); if (o) menu.pick(menu.items[+o.dataset.i])});
  /* floating format toolbar */
  const ftb = $('#ftb'); ftb.addEventListener('mousedown', e => e.preventDefault());
  document.addEventListener('selectionchange', () => {
    const r = selRange(); const tx = r && !r.collapsed && r.startContainer.parentElement?.closest?.('.tx'); const b = bOf(tx);
    if (!b || b.t === 'code' || !tx.contains(r.endContainer)) {ftb.style.display = 'none'; return}
    const rc = r.getBoundingClientRect(); ftb.style.display = 'flex'; ftb.style.left = Math.max(8, Math.min(innerWidth - ftb.offsetWidth - 8, rc.left + rc.width / 2 - ftb.offsetWidth / 2)) + 'px'; ftb.style.top = Math.max(50, rc.top - 42) + 'px'; ftb.__b = b; ftb.__tx = tx;
  });
  ftb.addEventListener('click', e => {
    const o = e.target.closest('[data-f]'); if (!o) return; const b = ftb.__b, tx = ftb.__tx; if (!b) return; const f = o.dataset.f;
    if (f === 'code') fmtCode(b); else if (f === 'link') fmtLink(tx, b); else if (f === 'cm') {const q = selRange()?.toString().trim(); ftb.style.display = 'none'; openComments({quote: q.slice(0, 300)})}
    else if (f === 'color') {const r = selRange().cloneRange(); openPop(o, `<div class="ph">Text color</div><div class="cgrid">${['', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'].map(c => `<button data-c="${c}" class="${c ? 'c-' + c : ''}">A</button>`).join('')}</div>`); pop.onclick = ev => {const c = ev.target.closest('[data-c]'); if (!c) return; closePop(); pop.onclick = null; const s = getSelection(); s.removeAllRanges(); s.addRange(r); const sp = document.createElement('span'); if (c.dataset.c) sp.className = 'c-' + c.dataset.c; sp.append(r.extractContents()); r.insertNode(sp); readBlock(b); changed()}}
    else {document.execCommand(f); readBlock(b); changed()}
  });
}

/* ---------- comments and discussions ----------
   comments/<id>: {page, root (thread's first comment id, null on the first), quote (text the thread is about, '' for the page), text, by, name, at, resolved, deleted, edited} */
S.comments = new Map(); S.myName = ''; S.recentAt = LS.get('recentAt', {});
const CM = {showResolved: false, draft: null};
const threadsOf = pid => {
  const all = [...S.comments.values()].filter(c => c.page === pid && !c.deleted);
  const roots = all.filter(c => !c.root).sort((a, b) => a.at - b.at);
  return roots.map(r => ({r, items: [r, ...all.filter(c => c.root === r.id).sort((a, b) => a.at - b.at)]}));
};
const openCount = pid => threadsOf(pid).filter(t => !t.r.resolved).length;
function cmHtml(t) {
  const s = esc(t).replace(/(^|\s)@([\p{L}][\p{L}.'-]*(?: [\p{Lu}][\p{L}.'-]*)?)/gu, '$1<b class="at">@$2</b>').replace(/https:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
  return s.replace(/\n/g, '<br>');
}
function cmWrite(id, data) {
  if (!S.db) {toast('Not saved: sign in to comment.'); return}
  const doc = {...(S.comments.get(id) || {}), ...data}; delete doc.id; S.comments.set(id, {...doc, id}); drawComments(); paintComments(); updCmBtn();
  const loc = locOf(doc.page), at = loc === 'mine' && !S.me ? 'owner' : loc; S.cmLoc.set(id, at); return S.db.doc(colPath('comments', at) + '/' + id).set(doc).catch(e => toast('Could not save the comment: ' + (e && e.message || 'refused') + '. You may only have view access.'));
}
function addComment(text, quote, root) {
  text = text.trim(); if (!text) return; const id = newId();
  cmWrite(id, {page: S.cur, root: root || null, quote: root ? '' : (quote || ''), text, by: S.me || null, name: S.myName || 'Someone', at: Date.now(), resolved: false, deleted: false});
}
function openComments(opt = {}) {
  if (!S.cur || !kindOf(S.cur)) return;
  $('#cp').classList.add('on'); $('#app').classList.add('cpon');
  if (opt.quote != null) CM.draft = {quote: opt.quote};
  drawComments();
  if (opt.focusBlock) {const txt = plainOf(opt.focusBlock); const th = [...$('#cp').querySelectorAll('.thr')].find(x => x.dataset.q && txt.includes(x.dataset.q)); th?.scrollIntoView({block: 'center'}); th?.classList.add('flash')}
  setTimeout(() => $('#cp .new textarea')?.focus(), 30);
}
const closeComments = () => {$('#cp').classList.remove('on'); $('#app').classList.remove('cpon'); CM.draft = null};
function drawComments() {
  const cp = $('#cp'); if (!cp.classList.contains('on')) return;
  const keep = {}; for (const ta of cp.querySelectorAll('textarea')) if (ta.value) keep[ta.dataset.k] = ta.value; const focusK = document.activeElement?.dataset?.k;
  const th = threadsOf(S.cur); const open = th.filter(t => !t.r.resolved), done = th.filter(t => t.r.resolved);
  const one = t => `<div class="thr${t.r.resolved ? ' res' : ''}" data-q="${esc(t.r.quote || '')}">${t.r.quote ? `<div class="q" data-cq="${esc(t.r.quote)}">${esc(t.r.quote)}</div>` : ''}${t.items.map(c => `<div class="cm"><div class="ch"><span class="av">${esc((c.name || '?')[0])}</span><b>${esc(c.name || 'Someone')}</b><span class="hint">${ago(c.at)}${c.edited ? ' · edited' : ''}</span>${c === t.r ? `<button class="cx" data-c="res" data-id="${c.id}" title="${t.r.resolved ? 'Re-open' : 'Resolve'}">${t.r.resolved ? '↺' : '✓'}</button>` : ''}${c.by && c.by === S.me ? `<button class="cx" data-c="del" data-id="${c.id}" title="Delete comment">🗑</button>` : ''}</div><div class="cb">${cmHtml(c.text)}</div></div>`).join('')}${t.r.resolved ? '' : `<div class="rep"><textarea rows="1" data-k="r-${t.r.id}" placeholder="Reply…" aria-label="Reply"></textarea><button class="btn pri" data-c="reply" data-id="${t.r.id}">↑</button></div>`}</div>`;
  cp.innerHTML = `<header><b>Comments</b><span class="hint">${open.length} open</span><button data-c="close" aria-label="Close comments">✕</button></header>
  <div class="cl">${CM.draft ? '' : ''}<div class="thr new">${CM.draft?.quote ? `<div class="q">${esc(CM.draft.quote)}</div>` : '<div class="hint" style="padding:0 2px 6px">Comment on this page</div>'}<div class="rep"><textarea rows="2" data-k="new" placeholder="Add a comment… (@ to mention)" aria-label="New comment"></textarea><button class="btn pri" data-c="add">↑</button></div>${CM.draft?.quote ? '<button class="hint" data-c="unq" style="padding:2px">✕ comment on the whole page instead</button>' : ''}</div>
  ${open.map(one).join('') || '<p class="hint" style="padding:8px 4px">No open comments on this page.</p>'}
  ${done.length ? `<button class="hint" data-c="tog" style="padding:6px 4px">${CM.showResolved ? '▾' : '▸'} ${done.length} resolved</button>${CM.showResolved ? done.map(one).join('') : ''}` : ''}</div>`;
  for (const ta of cp.querySelectorAll('textarea')) {if (keep[ta.dataset.k]) ta.value = keep[ta.dataset.k]; if (ta.dataset.k === focusK) {ta.focus(); ta.selectionStart = ta.value.length}}
}
function cpClick(e) {
  const o = e.target.closest('[data-c],[data-cq]'); if (!o) return; const d = o.dataset;
  if (d.cq != null) {const b = E.blocks.find(x => plainOf(x).includes(d.cq)); if (b) {b.el.scrollIntoView({block: 'center', behavior: 'smooth'}); selectBlock(b)} else toast('That text is no longer on the page'); return}
  switch (d.c) {
    case 'close': closeComments(); return;
    case 'tog': CM.showResolved = !CM.showResolved; drawComments(); return;
    case 'unq': CM.draft = null; drawComments(); return;
    case 'add': {const ta = $('#cp [data-k=new]'); const v = ta.value; ta.value = ''; addComment(v, CM.draft?.quote); CM.draft = null; drawComments(); return}
    case 'reply': {const ta = o.parentElement.querySelector('textarea'); const v = ta.value; ta.value = ''; addComment(v, '', d.id); return}
    case 'res': {const c = S.comments.get(d.id); cmWrite(d.id, {resolved: !c.resolved}); return}
    case 'del': cmWrite(d.id, {deleted: true, text: ''}); return;
  }
}
function cpKey(e) {
  const ta = e.target.closest('textarea'); if (!ta) return;
  if (e.key === 'Enter' && !e.shiftKey && !cmMention.open) {e.preventDefault(); ta.parentElement.querySelector('button')?.click(); return}
  if (cmMention.open) {if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {e.preventDefault(); cmMention.sel = (cmMention.sel + (e.key === 'ArrowDown' ? 1 : -1) + cmMention.list.length) % cmMention.list.length; cmMention.draw()} else if (e.key === 'Enter' || e.key === 'Tab') {e.preventDefault(); cmMention.pick(cmMention.list[cmMention.sel])} else if (e.key === 'Escape') {e.stopPropagation(); cmMention.close()}}
}
const cmMention = {open: false, list: [], sel: 0, ta: null, at: 0,
  close() {this.open = false; $('#smenu').style.display = 'none'; $('#smenu').onclick = null},
  draw() {const m = $('#smenu'); m.innerHTML = '<div class="ph">People</div>' + this.list.map((n, i) => `<button class="opt${i === this.sel ? ' sel' : ''}" data-n="${i}"><span class="si">👤</span><b>${esc(n)}</b></button>`).join('')},
  pick(n) {const ta = this.ta; const v = ta.value; ta.value = v.slice(0, this.at) + '@' + n + ' ' + v.slice(ta.selectionStart); ta.selectionStart = ta.selectionEnd = this.at + n.length + 2; this.close(); ta.focus()}
};
function cpInput(e) {
  const ta = e.target.closest('textarea'); if (!ta) return; ta.style.height = 'auto'; ta.style.height = Math.min(200, ta.scrollHeight + 2) + 'px';
  const v = ta.value.slice(0, ta.selectionStart); const m = v.match(/(^|\s)@([\p{L} ]{0,20})$/u);
  if (!m) return cmMention.close();
  const q = m[2].toLowerCase(); cmMention.list = Object.values(S.users).filter((n, i, a) => a.indexOf(n) === i && String(n).toLowerCase().includes(q)).slice(0, 8);
  if (!cmMention.list.length) return cmMention.close();
  cmMention.open = true; cmMention.ta = ta; cmMention.at = v.length - m[2].length - 1; cmMention.sel = 0; const sm = $('#smenu'); sm.style.display = 'block'; const r = ta.getBoundingClientRect(); sm.style.left = Math.max(8, r.left) + 'px'; sm.style.top = Math.min(innerHeight - 330, r.bottom + 4) + 'px'; cmMention.draw();
  sm.onclick = ev => {const o = ev.target.closest('[data-n]'); if (o) cmMention.pick(cmMention.list[+o.dataset.n])};
}
/* highlights in the page text and a 💬 badge beside commented blocks */
function paintComments() {
  if (!E.el || !E.el.isConnected || E.id !== S.cur) return;
  const th = threadsOf(S.cur).filter(t => !t.r.resolved && t.r.quote); const ranges = [];
  for (const b of E.blocks) {const btn = b.el?.querySelector(':scope > .bcm'); if (btn) btn.hidden = true}
  const per = new Map();
  for (const t of th) {
    const b = E.blocks.find(x => plainOf(x).includes(t.r.quote)) || E.blocks.find(x => t.r.quote.includes(plainOf(x).trim()) && plainOf(x).trim().length > 8); if (!b) continue;
    per.set(b, (per.get(b) || 0) + 1);
    const tx = b.el.querySelector('.tx'); if (tx && window.Highlight) {const w = document.createTreeWalker(tx, NodeFilter.SHOW_TEXT); let n, acc = '', nodes = []; while ((n = w.nextNode())) {nodes.push([n, acc.length]); acc += n.nodeValue} const at = acc.indexOf(t.r.quote); if (at >= 0) {const end = at + t.r.quote.length; const r = document.createRange(); for (const [nn, off] of nodes) {if (at >= off && at <= off + nn.length) r.setStart(nn, at - off); if (end >= off && end <= off + nn.length) {r.setEnd(nn, end - off); break}} ranges.push(r)}}
  }
  for (const [b, n] of per) {const btn = b.el.querySelector(':scope > .bcm'); if (btn) {btn.hidden = false; btn.textContent = '💬 ' + n}}
  try {if (window.CSS?.highlights) CSS.highlights.set('cmt', new Highlight(...ranges))} catch {}
}
function updCmBtn() {const b = $('#bCm'); if (!b) return; const ok = S.cur && kindOf(S.cur) && !isDb(S.cur); b.hidden = !ok; if (ok) {const n = openCount(S.cur); b.textContent = n ? '💬 ' + n : '💬'}}

/* ---------- database menus ---------- */
const label = (n, s) => (s && s.label) || n;
// Settings for a formula, rollup or relation property.
const allDbs = () => allIds().filter(id => isDb(id) && !dbMeta(id).deleted && !gone(id));
const schemaUnion = dbId => Object.assign({}, ...(dbMeta(dbId)?.sources || []).map(x => x.schema || {}));
function propSettings(anchor, dbId, key) {
  const st = vsOf(dbId); const sch = dbMeta(dbId).sources[st.src].schema; const s = sch[key]; if (!s) return;
  const save = mut => saveDb(dbId, x => mut(x.sources[st.src].schema[key], x.sources[st.src].schema));
  if (s.type === 'formula') {
    const sample = rowsOf(dbId, st.src)[0];
    const others = Object.entries(sch).filter(([n, x]) => n !== key && !x.hidden);
    openPop(anchor, `<div class="ph">Formula for ${esc(label(key, s))}</div><textarea id="fx" class="fxin" rows="4" spellcheck="false" aria-label="Formula">${esc(s.expression || '')}</textarea>
      <div id="fxout" class="fxout"></div><div class="ph">Properties</div><div class="fxchips">${others.map(([n, x]) => `<button class="tag" data-ins="${esc(label(n, x))}">${esc(label(n, x))}</button>`).join('')}</div>
      <div class="hint">Examples: <code>prop("Price") * prop("Qty")</code> · <code>dateBetween(prop("Due"), now(), "days")</code> · <code>if(prop("Done"), "✓", "")</code></div>
      <details class="hint"><summary>Functions</summary>${FX.FUNCTIONS.map(f => `<code>${f}</code>`).join(' ')}</details>
      <button class="btn pri" id="fxok" style="margin-top:8px;width:100%">Save</button>`);
    const ta = pop.querySelector('#fx'), out = pop.querySelector('#fxout');
    const preview = () => {
      const src = ta.value.trim(); if (!src) {out.textContent = ''; return}
      const c = FX.compile(src); if (!c.ok) {out.innerHTML = `<span class="fxerr">⚠ ${esc(c.error)}</span>`; return}
      if (!sample) {out.textContent = 'Looks right. Add a row to see a result.'; return}
      const r = FX.evaluate(src, {self: sample.id, prop: propValue});
      out.innerHTML = r.error ? `<span class="fxerr">⚠ ${esc(r.error)}</span>` : `For “${esc(sample.title || 'Untitled')}”: <b>${fmtComputed(r.value) || '<span class="empty">Empty</span>'}</b>`;
    };
    ta.oninput = preview; preview();
    pop.querySelector('.fxchips').onclick = e => {const b = e.target.closest('[data-ins]'); if (!b) return; const t = `prop("${b.dataset.ins.replace(/"/g, '\\"')}")`; const a = ta.selectionStart, z = ta.selectionEnd; ta.value = ta.value.slice(0, a) + t + ta.value.slice(z); ta.focus(); ta.selectionStart = ta.selectionEnd = a + t.length; preview()};
    pop.querySelector('#fxok').onclick = () => {const v = ta.value.trim(); if (v && !FX.compile(v).ok) {preview(); return} save(p => {p.expression = v || undefined}); closePop(); redrawDb(dbId)};
    ta.onkeydown = e => {if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) pop.querySelector('#fxok').click()};
    return;
  }
  if (s.type === 'rollup') {
    const rels = Object.entries(sch).filter(([, x]) => x.type === 'relation' && !x.hidden);
    if (!rels.length) {openPop(anchor, '<p class="hint">Add a relation property first: a rollup sums up values from related rows.</p>'); return}
    openPop(anchor, `<div class="ph">Relation</div><select id="rr" aria-label="Relation">${rels.map(([n, x]) => `<option value="${esc(n)}"${s.relation === n ? ' selected' : ''}>${esc(label(n, x))}</option>`).join('')}</select>
      <div class="ph">Property</div><select id="rp" aria-label="Property"></select><div class="ph">Calculate</div><select id="rf" aria-label="Calculation">${Object.entries(FX.ROLLUPS).map(([k, v]) => `<option value="${k}"${(s.fn || 'show_original') === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
      <button class="btn pri" id="rok" style="margin-top:8px;width:100%">Save</button>`);
    const rr = pop.querySelector('#rr'), rp = pop.querySelector('#rp');
    const fill = () => {const t = sch[rr.value]?.target; const ts = t && isDb(t) ? schemaUnion(t) : {}; rp.innerHTML = Object.entries(ts).filter(([, x]) => !x.hidden).map(([n, x]) => `<option value="${esc(x.type === 'title' ? '' : n)}"${(s.target || '') === (x.type === 'title' ? '' : n) ? ' selected' : ''}>${esc(x.type === 'title' ? 'Title' : label(n, x))}</option>`).join('') || '<option value="">Title</option>'};
    rr.onchange = fill; fill();
    pop.querySelector('#rok').onclick = () => {save(p => {p.relation = rr.value; p.target = rp.value || undefined; p.fn = pop.querySelector('#rf').value}); closePop(); redrawDb(dbId)};
    return;
  }
  if (s.type === 'relation') {
    const dbs = allDbs().sort((a, b) => titleOf(a).localeCompare(titleOf(b)));
    const tgt = s.target && isDb(s.target) ? s.target : dbId;
    openPop(anchor, `<div class="ph">Related to</div><select id="rt" aria-label="Database">${dbs.map(id => `<option value="${id}"${id === tgt ? ' selected' : ''}>${esc(titleOf(id))}${id === dbId ? ' (this database)' : ''}</option>`).join('')}</select>
      <label class="hint" style="display:flex;gap:6px;align-items:center;margin-top:8px"><input type="checkbox" id="r2"${s.twoWay ? ' checked' : ''}> Show on the related database too</label>
      <input type="text" id="r2n" placeholder="Name there" aria-label="Name on the related database" value="${esc(s.twoWay || dbMeta(dbId).title || 'Related')}">
      <button class="btn pri" id="rok" style="margin-top:8px;width:100%">Save</button>`);
    pop.querySelector('#rok').onclick = () => {
      const target = pop.querySelector('#rt').value, two = pop.querySelector('#r2').checked; let back = pop.querySelector('#r2n').value.trim() || 'Related';
      if (two && !(target === dbId && back === key)) {
        const tsch = dbMeta(target).sources[0].schema; if (!s.twoWay || s.target !== target) while (tsch[back] && !(tsch[back].type === 'relation' && tsch[back].target === dbId)) back += ' 2';
        const links = rowsOf(dbId, st.src).flatMap(r => relIds(r.props?.[key]).map(id => [id, r.id]));
        if (target === dbId) save((p, all) => {p.target = target; p.twoWay = back; all[back] = {...(all[back] || {}), type: 'relation', target: dbId, twoWay: key}});
        else {save(p => {p.target = target; p.twoWay = back}); saveDb(target, x => {x.sources[0].schema[back] = {...(x.sources[0].schema[back] || {}), type: 'relation', target: dbId, twoWay: key}})}
        // Fill in the other side for links made before this was two-way.
        const by = new Map(); for (const [id, from] of links) by.set(id, [...(by.get(id) || []), from]);
        for (const [id, from] of by) {const o = row(id); if (o && o.db === target) {const cur = relIds(o.props?.[back]); const add = from.filter(x => !cur.includes(x)); if (add.length) saveRow(id, {props: {[back]: [...cur, ...add]}})}}
      } else save(p => {p.target = target; delete p.twoWay});
      closePop(); redrawDb(dbId); if (target !== dbId) redrawDb(target);
    };
  }
}
// Columns of the open view: which it hides (that the database still has), and changing which it shows.
function curView(dbId) {const st = vsOf(dbId); const vv = dbMeta(dbId).sources[st.src].views || []; const i = Math.min(Math.max(st.v | 0, 0), Math.max(vv.length - 1, 0)); return {st, i, view: vv[i]}}
function hiddenHere(dbId) {
  const {st, view} = curView(dbId); const sch = dbMeta(dbId).sources[st.src].schema;
  return Array.isArray(view?.props) ? Object.keys(sch).filter(n => sch[n].type !== 'title' && !sch[n].hidden && !view.props.includes(n)) : [];
}
function setViewProps(dbId, fn) {
  const {st, i} = curView(dbId);
  saveDb(dbId, d => {const src = d.sources[st.src]; if (!src.views?.length) src.views = [{name: 'Table', type: 'table'}]; const v = src.views[i] || src.views[0];
    const all = Object.keys(src.schema).filter(n => src.schema[n].type !== 'title' && !src.schema[n].hidden);
    v.props = fn(Array.isArray(v.props) ? v.props.filter(n => src.schema[n]) : all)});
}
// What would break or change if a property went away: formulas, rollups here and in related databases, view settings.
function propDeps(dbId, src, key) {
  const s = dbMeta(dbId).sources[src]; const lab = label(key, s.schema[key]); const out = [];
  const refs = ex => typeof ex === 'string' && (ex.includes(`prop("${key}")`) || ex.includes(`prop("${lab}")`));
  for (const [n, p] of Object.entries(s.schema)) if (n !== key && !p.hidden) {
    if (p.type === 'formula' && refs(p.expression)) out.push(`The formula “${label(n, p)}” uses it and will show an error.`);
    if (p.type === 'rollup' && p.relation === key) out.push(`The rollup “${label(n, p)}” reads through it and will show an error.`);
  }
  for (const v of s.views || []) {
    if (v.groupBy === key) out.push(`The view “${v.name || v.type}” is grouped by it; the grouping is removed.`);
    if (v.filter?.rules?.some(f => f.p === key)) out.push(`The view “${v.name || v.type}” filters on it; that rule is removed.`);
  }
  for (const other of allDbs()) for (const s2 of dbMeta(other).sources || []) for (const [n, p] of Object.entries(s2.schema || {})) {
    if (p.type === 'rollup' && p.target === key && s2.schema[p.relation]?.target === dbId) out.push(`The rollup “${label(n, p)}” in “${titleOf(other)}” shows it and will show an error.`);
  }
  if (s.schema[key]?.type === 'relation' && s.schema[key]?.twoWay) out.push(`The other side of this relation (“${s.schema[key].twoWay}”) stays, but no longer updates.`);
  return out;
}
function colMenu(anchor, dbId, p) {
  const st = vsOf(dbId); const sch = dbMeta(dbId).sources[st.src].schema; const isT = p === '__title'; const key = isT ? Object.keys(sch).find(k => sch[k].type === 'title') : p; const s = sch[key] || {type: 'title'};
  openPop(anchor, `<input type="text" id="cn" value="${esc(label(key || 'Name', s))}" aria-label="Property name"><div class="ph">${esc(s.type.replace(/_/g, ' '))}</div><button class="opt" data-x="asc">↑ Sort ascending</button><button class="opt" data-x="desc">↓ Sort descending</button>${st.sort ? '<button class="opt" data-x="nosort">✕ Remove sort</button>' : ''}<button class="opt" data-x="filter">⚲ Filter by this property</button>${({formula: '<button class="opt" data-x="cfg">ƒ Edit formula</button>', rollup: '<button class="opt" data-x="cfg">⚙ Edit rollup</button>', relation: '<button class="opt" data-x="cfg">⚙ Relation settings</button>'})[s.type] || (isT || /^(files|created_time|last_edited_time|created_by|last_edited_by)$/.test(s.type) ? '' : '<button class="opt" data-x="tofx">ƒ Turn into formula</button>')}${isT ? '' : '<button class="opt" data-x="vhide">◌ Hide in this view</button>' + (/^(select|status|multi_select|person|people|checkbox)$/.test(s.type) && (curView(dbId).view?.type || 'table') === 'table' ? (curView(dbId).view?.groupBy === key ? '<button class="opt" data-x="ungrp">▤ Remove grouping</button>' : '<button class="opt" data-x="grp">▤ Group by this</button>') : '') + hiddenHere(dbId).map(n => `<button class="opt" data-x="vshow" data-n="${esc(n)}">◉ Show “${esc(label(n, sch[n]))}”</button>`).join('') + '<button class="opt" data-x="hide">🗑 Delete property</button>'}`);
  const inp = pop.querySelector('#cn'); const rename = () => {const v = inp.value.trim(); if (v && key && v !== label(key, s)) saveDb(dbId, x => {x.sources[st.src].schema[key].label = v})};
  inp.onkeydown = e => {if (e.key === 'Enter') {rename(); closePop()}}; pop.onclose = rename;
  pop.onclick = e => {const o = e.target.closest('[data-x]'); if (!o) return; const x = o.dataset.x; pop.onclick = null; closePop();
    if (x === 'cfg') {propSettings(anchor, dbId, key); return}
    if (x === 'vhide' || x === 'vshow') {setViewProps(dbId, list => x === 'vhide' ? list.filter(n => n !== key) : [...list, o.dataset.n]); return}
    // The stored values stay and show until a formula is saved, so an imported column can be made live without losing anything.
    if (x === 'tofx') {saveDb(dbId, d => {const c = d.sources[st.src].schema[key]; d.sources[st.src].schema[key] = {type: 'formula', ...(c.label ? {label: c.label} : {}), was: c.type}}); setTimeout(() => propSettings([...document.querySelectorAll(`th[data-db="${dbId}"]`)].find(th => th.dataset.p === key) || anchor, dbId, key), 60); return}
    if (x === 'asc' || x === 'desc') st.sort = {p, dir: x === 'asc' ? 1 : -1}; if (x === 'nosort') st.sort = null;
    if (x === 'filter') {setTimeout(() => filterPop(document.querySelector(`.dbw [data-a=filter][data-db="${dbId}"]`) || anchor, dbId, p), 50); return}
    if (x === 'grp' || x === 'ungrp') {const {i} = curView(dbId); saveDb(dbId, d => {const src = d.sources[st.src]; if (!src.views?.length) src.views = [{name: 'Table', type: 'table'}]; const v = src.views[i] || src.views[0]; if (x === 'grp') v.groupBy = key; else delete v.groupBy}); setTimeout(() => redrawDb(dbId), 30); return}
    if (x === 'hide') {
      const deps = propDeps(dbId, st.src, key);
      if (confirm(`Delete the property "${label(key, s)}"? Its values stay in the data and can be restored later.` + (deps.length ? '\n\nThis also affects:\n• ' + deps.join('\n• ') : '\n\nNothing else uses it.'))) saveDb(dbId, d => {
        const src = d.sources[st.src]; src.schema[key].hidden = true;
        for (const v of src.views || []) {
          if (Array.isArray(v.props)) v.props = v.props.filter(n => n !== key);
          if (v.groupBy === key) delete v.groupBy;
          if (v.filter?.rules) {v.filter.rules = v.filter.rules.filter(f => f.p !== key); if (!v.filter.rules.length) delete v.filter}
        }
      });
    }
    LS.set('vs', S.vs); redrawDb(dbId)};
}
const redrawDb = dbId => {for (const m of mounted) if (m.el.isConnected && m.dbId === dbId) {m.drawTabs?.(); m.draw()}};
// Saved filters: view.filter = {mode: 'and' | 'or', rules: [{p, op, v}]}, applied in every layout, for everyone.
const FOPS = {
  text: [['contains', 'contains'], ['ncontains', 'does not contain'], ['is', 'is'], ['isnot', 'is not'], ['empty', 'is empty'], ['nempty', 'is not empty']],
  number: [['eq', '='], ['ne', '≠'], ['gt', '>'], ['lt', '<'], ['ge', '≥'], ['le', '≤'], ['empty', 'is empty'], ['nempty', 'is not empty']],
  date: [['is', 'is'], ['before', 'is before'], ['after', 'is after'], ['empty', 'is empty'], ['nempty', 'is not empty']],
  checkbox: [['checked', 'is checked'], ['unchecked', 'is not checked']],
  select: [['is', 'is'], ['isnot', 'is not'], ['empty', 'is empty'], ['nempty', 'is not empty']],
  multi: [['contains', 'contains'], ['ncontains', 'does not contain'], ['empty', 'is empty'], ['nempty', 'is not empty']]
};
const fkind = s => !s ? 'text' : s.type === 'number' ? 'number' : /^(date|created_time|last_edited_time)$/.test(s.type) ? 'date' : s.type === 'checkbox' ? 'checkbox' : /^(select|status)$/.test(s.type) ? 'select' : /^(multi_select|person|people|relation)$/.test(s.type) ? 'multi' : 'text';
const isYes = v => v === true || v === 'true' || v === '__YES__';
function ruleOk(r, f, sch) {
  const s = f.p === '__title' ? {type: 'title'} : sch[f.p]; const k = fkind(s);
  let v = f.p === '__title' ? r.title : plainValue(r, f.p, s);
  if (s && /^(person|people)$/.test(s.type)) v = (Array.isArray(v) ? v : [v]).filter(Boolean).map(userName);
  const empty = v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !v.start);
  if (f.op === 'empty') return k === 'checkbox' ? !isYes(v) : empty;
  if (f.op === 'nempty') return k === 'checkbox' ? isYes(v) : !empty;
  if (k === 'checkbox') return f.op === 'checked' ? isYes(v) : !isYes(v);
  if (k === 'number') {if (f.v === '' || f.v == null) return true; const n = Number(v), x = Number(f.v); if (empty || Number.isNaN(n)) return false; return {eq: n === x, ne: n !== x, gt: n > x, lt: n < x, ge: n >= x, le: n <= x}[f.op] ?? true}
  if (k === 'date') {const d = String(v && typeof v === 'object' ? v.start || '' : v || '').slice(0, 10); if (!f.v) return true; if (!d) return false; const x = String(f.v).slice(0, 10); return f.op === 'is' ? d === x : f.op === 'before' ? d < x : d > x}
  const q = String(f.v ?? '').trim().toLowerCase(); if (!q) return true;
  const list = Array.isArray(v) ? v.map(x => String(x && typeof x === 'object' ? x.name ?? JSON.stringify(x) : x).toLowerCase()) : null;
  const t = list ? list.join(', ') : String(v && typeof v === 'object' ? JSON.stringify(v) : v ?? '').toLowerCase();
  if (f.op === 'contains') return list ? list.some(x => x.includes(q)) : t.includes(q);
  if (f.op === 'ncontains') return list ? !list.some(x => x.includes(q)) : !t.includes(q);
  if (f.op === 'is') return list ? list.includes(q) : t === q;
  if (f.op === 'isnot') return list ? !list.includes(q) : t !== q;
  return true;
}
const viewFilter = (rows, view, sch) => {const fl = view?.filter; if (!fl?.rules?.length) return rows; return rows.filter(r => fl.mode === 'or' ? fl.rules.some(f => ruleOk(r, f, sch)) : fl.rules.every(f => ruleOk(r, f, sch)))};
function filterPop(anchor, dbId, addP) {
  const st = vsOf(dbId); const sch = dbMeta(dbId).sources[st.src].schema; const {i, view} = curView(dbId);
  const fl = JSON.parse(JSON.stringify(view?.filter || {mode: 'and', rules: []}));
  if (st.f?.q && !fl.rules.length) fl.rules.push({p: st.f.p === '__any' ? '__title' : st.f.p, op: 'contains', v: st.f.q});
  const kindOfP = p => fkind(p === '__title' ? {type: 'title'} : sch[p]);
  if (addP) fl.rules.push({p: addP, op: FOPS[kindOfP(addP)][0][0], v: ''});
  if (!fl.rules.length) fl.rules.push({p: '__title', op: 'contains', v: ''});
  const props = [['__title', 'Title'], ...Object.entries(sch).filter(([, s]) => s.type !== 'title' && !s.hidden).map(([n, s]) => [n, label(n, s)])];
  const opts = (cur, list) => list.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const save = filter => {
    st.f = null; LS.set('vs', S.vs); closePop();
    saveDb(dbId, d => {const src = d.sources[st.src]; if (!src.views?.length) src.views = [{name: 'Table', type: 'table'}]; const v = src.views[i] || src.views[0]; if (filter) v.filter = filter; else delete v.filter});
    setTimeout(() => redrawDb(dbId), 30);
  };
  const draw = () => {
    openPop(anchor, `<div class="ph">Show rows where</div>${fl.rules.map((f, k) => {
      const kind = kindOfP(f.p); const noVal = /empty|checked/.test(f.op);
      return `<div class="frule" data-k="${k}">${k ? `<select data-f="mode" aria-label="And or">${opts(fl.mode, [['and', 'and'], ['or', 'or']])}</select>` : '<span class="hint fwhere">Where</span>'}<select data-f="p" aria-label="Property">${opts(f.p, props)}</select><select data-f="op" aria-label="Condition">${opts(f.op, FOPS[kind])}</select>${noVal ? '' : `<input data-f="v" type="${kind === 'number' ? 'number' : kind === 'date' ? 'date' : 'text'}" value="${esc(f.v ?? '')}" aria-label="Value">`}<button class="btn" data-f="rm" title="Remove rule" aria-label="Remove rule">✕</button></div>`;
    }).join('')}<div class="frow"><button class="btn" data-f="add">＋ Add rule</button><span style="flex:1"></span><button class="btn" data-f="clear">Clear</button><button class="btn pri" data-f="ok">Save to view</button></div><div class="hint" style="margin-top:6px">Saved filters apply to this view for everyone.</div>`);
    pop.querySelector('input[data-f=v]')?.focus(); wire();
  };
  const field = e => {const row = e.target.closest?.('.frule'); return row ? [fl.rules[+row.dataset.k], e.target.dataset.f] : [null, e.target.dataset?.f]};
  const wire = () => {
  pop.onclose = () => {pop.oninput = pop.onchange = pop.onkeydown = null};
  pop.oninput = e => {const [f, w] = field(e); if (f && w === 'v') f.v = e.target.value};
  pop.onchange = e => {const [f, w] = field(e); if (!f) return; if (w === 'mode') fl.mode = e.target.value; else if (w === 'p') {f.p = e.target.value; f.op = FOPS[kindOfP(f.p)][0][0]; f.v = ''; draw()} else if (w === 'op') {f.op = e.target.value; draw()}};
  pop.onkeydown = e => {if (e.key === 'Enter' && e.target.dataset?.f === 'v') {e.preventDefault(); pop.querySelector('[data-f=ok]').click()}};
  pop.onclick = e => {
    const b = e.target.closest?.('button[data-f]'); if (!b) return; const w = b.dataset.f;
    if (w === 'rm') {fl.rules.splice(+b.closest('.frule').dataset.k, 1); if (!fl.rules.length) return save(null); draw()}
    else if (w === 'add') {fl.rules.push({p: '__title', op: 'contains', v: ''}); draw()}
    else if (w === 'clear') save(null);
    else if (w === 'ok') {const rules = fl.rules.filter(f => /empty|checked/.test(f.op) || String(f.v ?? '').trim() !== ''); save(rules.length ? {mode: fl.mode, rules} : null)}
  };
  };
  draw();
}
function rowMenu(anchor, id) {
  const r = row(id); if (!r) return;
  openPop(anchor, `<button class="opt" data-x="open">⤢ Open</button><button class="opt" data-x="dup">⧉ Duplicate</button><button class="opt" data-x="cm">💬 Comment</button><button class="opt" data-x="del">🗑 Delete</button>`);
  pop.onclick = e => {const o = e.target.closest('[data-x]'); if (!o) return; pop.onclick = null; closePop(); const x = o.dataset.x;
    if (x === 'open') go(id);
    if (x === 'cm') {go(id); setTimeout(() => openComments(), 200)}
    if (x === 'del') {saveRow(id, {deleted: true}); toast('Row moved to Trash')}
    if (x === 'dup') {const nid = newId(); saveRow(nid, {db: r.db, src: r.src | 0, title: (r.title || 'Untitled') + ' (copy)', icon: r.icon, props: {...r.props}}); const pc = page(id)?.content; if (pc) savePage(nid, {content: pc}); toast('Duplicated')}};
}
async function dupPage(id) {
  const p = page(id); if (!p) return; const nid = newId();
  // A sibling of a selected root might be workspace-wide; make the copy private instead.
  try {if (await limitedPage(id)) {savePage(nid,{title:(p.title || 'Untitled') + ' (copy)',icon:p.icon || '',content:p.content || '',parent:null,parentType:null,space:'Private'}); go(nid); return}} catch (e) {return toast(e.message)}
 if (S.loc.has(id)) S.loc.set(nid, S.loc.get(id));
  savePage(nid, {title: (p.title || 'Untitled') + ' (copy)', icon: p.icon || '', parent: p.parent || null, parentType: p.parentType || null, content: p.content || '', deleted: false, ...(p.space ? {space: p.space} : {})}); go(nid); toast('Duplicated');
}
/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const t = e.composedPath()[0]; if (!t || !t.closest) return;
  if (pop.style.display === 'block' && !e.composedPath().includes(pop)) {closePop(); if (!t.closest('[data-a="pv"]')) return}
  if ($('#ov').style.display === 'flex' && t === $('#ov')) {closeOv(); return}
  if (edClick(e)) {e.preventDefault(); return}
  const a = t.closest('[data-a]'); const nav = t.closest('[data-nav]');
  if (a && (!nav || nav.contains(a))) {
    e.preventDefault(); e.stopPropagation(); const d = a.dataset;
    switch (d.a) {
      case 'tw': S.open.has(d.id) ? S.open.delete(d.id) : S.open.add(d.id); LS.set('open', [...S.open]); drawTree(); return;
      case 'addsub': newPage(d.id, isDb(d.id) ? 'database' : 'page'); return;
      case 'newpriv': newPage(null, 'page', 'Private'); return;
      case 'hcal': calMenu(a); return;
      case 'cev': calOpen(a); return;
      case 'calallow': {const c = myCals().find(k => k.id === d.id); if (c) {CALX.data.delete(c.id); await loadCalendars(true, c.id)} return}
      case 'agent': openAi(); return;
      case 'lib': location.hash = 'library/teamspaces'; return;
      case 'libsp': {S.libOpen.has(d.id) ? S.libOpen.delete(d.id) : S.libOpen.add(d.id); render(true); return}
      case 'tsrc': dbChooser(a, 'taskSrc', true); return;
      case 'hview': dbChooser(a, 'homeView', false); return;
      case 'tnew': {const db = [].concat(LS.get('taskSrc', [])).find(id => isDb(id) && !gone(id)); if (db) newRow(db); return}
      case 'htpl': {const t = LIB.TEMPLATES[+d.id]; if (!t) return; const id = newPage(null, 'page', 'Private'); savePage(id, {content: t.content(), title: t.name, icon: t.icon, cover: t.cover || null}); return}
      case 'newteam': newPage(null, 'page', d.id); return;
      case 'tsp': {S.closed = S.closed || new Set(); S.closed.has(d.id) ? S.closed.delete(d.id) : S.closed.add(d.id); drawTree(); return}
      case 'pv': editProp(a, d.row, d.prop); return;
      case 'addrow': {const ex = {}; if (d.gp && d.gv) ex[d.gp] = d.gv; newRow(d.db, ex); return}
      case 'view': {vsOf(d.db).v = +d.v; LS.set('vs', S.vs); const el = a.closest('.dbw'); if (el) mountDb(el, d.db, {inline: !!el.closest('.ct')}); return}
      case 'sort': {const st = vsOf(d.db); st.sort = st.sort && st.sort.p === d.p ? (st.sort.dir > 0 ? {p: d.p, dir: -1} : null) : {p: d.p, dir: 1}; a.closest('.dbw').__m.draw(); return}
      case 'mon': {const st = vsOf(d.db); if (+d.d === 0) st.month = today().slice(0, 7); else {const [y, m] = st.month.split('-').map(Number); const n = new Date(y, m - 1 + +d.d, 1); st.month = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0')} a.closest('.dbw').__m.draw(); return}
      case 'edit': startEdit(d.id); return;
      case 'save': saveEdit(); return;
      case 'cancel': S.editing = null; hot(); render(); return;
      case 'linkpage': pickPage(a, 'Insert a link to…', id => {const ed = $('#ed'); if (!ed || !id) return; const s = `\n<page url="https://app.notion.com/p/${id}">${titleOf(id)}</page>\n`; ed.setRangeText(s, ed.selectionStart, ed.selectionEnd, 'end'); ed.dispatchEvent(new Event('input')); ed.focus()}); return;
      case 'icon': iconPick(a, d.id); return;
      case 'del': delItem(d.id); return;
      case 'restore': restore(d.id); return;
      case 'move': moveItem(a, d.id); return;
      case 'hist': history(a, d.id); return;
      case 'newdb': dbPick(a, d.id); return;
      case 'cover': coverPick(a, d.id); return;
      case 'uncover': savePage(d.id, {cover: null}); return;
      case 'tpl': tplPick(a, d.id); return;
      case 'addprop': addProp(a, d.db); return;
      case 'addview': addView(a, d.db); return;
      case 'ask': openAi(); return;
      case 'cmt': openComments(); return;
      case 'colmenu': colMenu(a, d.db, d.p); return;
      case 'rowmenu': rowMenu(a, d.row); return;
      case 'filter': filterPop(a, d.db); return;
      case 'grptog': {const st = vsOf(d.db); st.closed = st.closed || {}; const l = new Set(st.closed[st.v] || []); l.has(d.k) ? l.delete(d.k) : l.add(d.k); st.closed[st.v] = [...l]; LS.set('vs', S.vs); redrawDb(d.db); return}
    }
  }
  if (nav) {e.preventDefault(); closeOv(); go(nav.dataset.nav)}
});
document.addEventListener('dragstart', e => {const c = e.composedPath()[0]?.closest?.('[data-drag]'); if (c) e.dataTransfer.setData('text/plain', c.dataset.drag)});
document.addEventListener('dragover', e => {const c = e.composedPath()[0]?.closest?.('[data-drop]'); if (c) {e.preventDefault(); c.classList.add('drop')}});
document.addEventListener('dragleave', e => {e.composedPath()[0]?.closest?.('[data-drop]')?.classList.remove('drop')});
document.addEventListener('drop', e => {const c = e.composedPath()[0]?.closest?.('[data-drop]'); if (!c) return; e.preventDefault(); c.classList.remove('drop'); const id = e.dataTransfer.getData('text/plain'); if (id && row(id)) saveRow(id, {props: {[c.dataset.g]: c.dataset.drop || null}})});
document.addEventListener('keydown', e => {if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {e.preventDefault(); openSearch()} if (e.key === 'Escape') {closePop(); closeOv(); menu.close()}});
addEventListener('hashchange', route);
$('#bSearch').onclick = openSearch; $('#bHome').onclick = () => go('');
$('#bLib').onclick = () => {location.hash = 'library/teamspaces'};
$('#bChat').onclick = () => openAi(); $('#bCal').onclick = e => {e.stopPropagation(); calMenu(e.currentTarget)};
$('#bCollapse').onclick = () => $('#app').classList.add('nosb');
// Inbox: comments that @mention you or answer a thread you wrote in, and pages that mention you. Built from what you
// can already open, so it never shows anything you cannot see. Read marks stay on this device.
const INBOX = {read: new Set(LS.get('inboxRead', [])), since: LS.get('inboxSince', 0) || (() => {const t = Date.now(); LS.set('inboxSince', t); return t})()};
function inboxItems() {
  if (!S.me) return [];
  const me = S.me, myName = String(S.myName || S.users?.[me] || '').trim(), out = [];
  const nameRe = myName ? new RegExp('(^|[^\\p{L}])@' + myName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}])', 'iu') : null;
  const all = [...S.comments.values()].filter(c => !c.deleted && !c.moved && c.page && kindOf(c.page));
  const mine = new Set(all.filter(c => c.by === me).map(c => c.root || c.id));
  for (const c of all) {
    if (c.by === me) continue;
    const text = String(c.text || ''); const tagged = (nameRe && nameRe.test(text)) || text.includes('user://' + me);
    const reply = c.root && mine.has(c.root);
    if (tagged || reply) out.push({id: 'c:' + c.id, page: c.page, at: c.at || 0, who: c.name || userName(c.by), what: tagged ? 'mentioned you' : 'replied', text: text.replace(/<[^>]+>/g, '').slice(0, 90)});
  }
  // You can be mentioned under your own id or, in imported pages, under the id your name had where they came from.
  const myIds = [me, ...Object.entries(S.users || {}).filter(([, n]) => myName && String(n).trim().toLowerCase() === myName.toLowerCase()).map(([i]) => i)];
  for (const id of allIds()) {
    const p = page(id); if (!p || p.deleted || gone(id) || !p.content || !p.by || !p.updatedAt || p.by === me) continue;
    if (myIds.some(m => String(p.content).includes('user://' + m))) out.push({id: 'p:' + id + ':' + (p.updatedAt || 0), page: id, at: p.updatedAt || 0, who: userName(p.by), what: 'mentioned you in the page', text: ''});
  }
  return out.sort((a, b) => b.at - a.at).slice(0, 60);
}
const unread = x => !INBOX.read.has(x.id) && x.at > INBOX.since - 14 * 864e5;
function updInbox() {clearTimeout(updInbox.t); updInbox.t = setTimeout(() => {const n = inboxItems().filter(unread).length; const el = $('#inboxN'); if (el) {el.hidden = !n; el.textContent = n > 9 ? '9+' : n}}, 400)}
function markRead(ids) {for (const id of ids) INBOX.read.add(id); LS.set('inboxRead', [...INBOX.read].slice(-500)); updInbox()}
$('#bInbox').onclick = e => {
  e.stopPropagation(); const list = inboxItems(); const n = list.filter(unread).length;
  openPop(e.currentTarget, `<div class="ph">Inbox${n ? ` · ${n} new` : ''}</div>${list.length ? list.map(x => `<button class="opt inb${unread(x) ? ' new' : ''}" data-go="${x.page}" data-id="${esc(x.id)}"><span>${esc(iconOf(x.page))}</span><span class="inbt"><b>${esc(x.who)}</b> ${esc(x.what)} · ${esc(titleOf(x.page))}${x.text ? `<br><span class="hint">${esc(x.text)}</span>` : ''}</span></button>`).join('') + (n ? '<button class="opt" data-all="1">✓ Mark all as read</button>' : '') : '<div class="hint" style="padding:6px 10px">Nothing new. Mentions of you and replies to your comments show up here.</div>'}`);
  pop.onclick = ev => {const b = ev.target.closest('[data-go],[data-all]'); if (!b) return; if (b.dataset.all) {markRead(list.map(x => x.id)); closePop(); return} markRead([b.dataset.id]); closePop(); go(b.dataset.go); if (b.dataset.id.startsWith('c:')) setTimeout(() => openComments(), 300)};
};
// A small popup asking for one line of text. Resolves to the text, or null when closed.
function askText(anchor, label, value, action) {
  return new Promise(res => {
    openPop(anchor, `<div class="ph">${esc(label)}</div><div style="padding:4px 8px;display:flex;gap:6px"><input type="text" aria-label="${esc(label)}" value="${esc(value || '')}" style="flex:1"><button class="btn pri">${esc(action)}</button></div>`);
    const inp = pop.querySelector('input'); inp.focus(); pop.onclose = () => res(null);
    const done = () => {const v = inp.value.trim(); if (!v) return; pop.onclose = null; closePop(); res(v)};
    pop.querySelector('button').onclick = done; inp.onkeydown = e => {if (e.key === 'Enter') {e.preventDefault(); done()}};
  });
}
// Workspace menu: the workspaces you belong to (each tab shows one), start a new one, join one, share this one.
$('#bWs').onclick = async e => {
  e.stopPropagation(); const anchor = e.currentTarget; const W = await window.claude?.use?.('workspaces');
  const [cur, list] = W ? await Promise.all([W.current().catch(() => null), W.list().catch(() => [])]) : [null, []];
  const role = r => r === 'owner' ? 'Owner' : r === 'viewer' ? 'Can view' : 'Can edit';
  openPop(anchor, `<div class="ph">${esc(cur?.name || WSNAME())}</div>
    ${list.length > 1 ? list.map(w => `<button class="opt" data-ws="${esc(w.id)}"${w.id === cur?.id ? ' aria-current="true"' : ''}><span class="cic"><span class="tsl">${esc((w.name || '?')[0].toUpperCase())}</span></span>${esc(w.name)} <small class="hint">${role(w.role)}</small>${w.id === cur?.id ? ' ✓' : ''}</button>`).join('') + '<hr>' : ''}
    ${W ? `<button class="opt" data-w="new">＋ New workspace</button>${cur?.local ? '' : `${cur?.role === 'owner' ? '<button class="opt" data-w="share">⇪ Share this workspace</button>' : ''}<button class="opt" data-w="join">⤓ Join with an invite</button>`}<hr>` : ''}
    <button class="opt" data-w="lib">▦ Library</button><button class="opt" data-w="trash">🗑 Trash</button><button class="opt" data-w="settings">⚙ Settings</button>`);
  pop.onclick = async ev => {
    const ws = ev.target.closest('[data-ws]'); if (ws) {closePop(); if (ws.dataset.ws !== cur?.id) {flushSave(); W.open(ws.dataset.ws)} return}
    const b = ev.target.closest('[data-w]'); if (!b) return; closePop(); const w = b.dataset.w;
    if (w === 'settings' || w === 'share') {location.href = '/settings.html' + (w === 'share' ? '#share' : ''); return}
    if (w === 'new') {
      const name = await askText(anchor, 'Name of the new workspace', '', 'Create'); if (!name) return;
      try {flushSave(); await W.create(name); location.href = '/'} catch (x) {toast('Could not create it: ' + x.message)}
      return;
    }
    if (w === 'join') {
      const code = await askText(anchor, 'Invite code or link', '', 'Join'); if (!code) return;
      try {const j = await W.join(String(code).trim().replace(/^.*[?&]invite=([^&#]+).*$/, '$1')); toast('Joined ' + (j.name || 'the workspace')); flushSave(); setTimeout(() => {location.href = '/'}, 600)} catch (x) {toast(x.message)}
      return;
    }
    location.hash = w === 'trash' ? 'trash' : 'library/teamspaces';
  };
};
$('#bHelp').onclick = () => toast('Help: see README.md and the docs folder that come with the app.');
function shareCol(id) {
  const col = isRow(id) ? 'rows' : isDb(id) ? 'dbs' : 'pages';
  return colPath(col,LOCC.get(col + '/' + id) || locOf(id));
}
async function limitedPage(id) {
  if (isPrivate(id)) return true;
  const a = await window.claude.sharing(shareCol(id),id); return a.private || a.inherited || a.members !== null;
}
$('#bShare').onclick = async e => {
  e.stopPropagation(); const anchor = e.currentTarget, id = S.cur;
  openPop(anchor,'<div class="ph" data-share-loading>Loading access…</div>');
  try {
    // In particular, wait for a just-created page to acquire its server-side creator.
    await PEND.get('pages/' + id);
    const col = shareCol(id), [a, people] = await Promise.all([window.claude.sharing(col,id), window.claude.people()]);
    if (id !== S.cur || !pop.querySelector('[data-share-loading]')) return;
    const summary = a.private ? 'Only you can see this page.' : a.inherited ? 'Access is limited by a parent page.' : a.members === null ? 'Everyone in this workspace can open this page.' : a.members.length ? 'Only the author and selected members can open this page.' : 'Only the author can open this page.';
    const onlyMe = a.private || a.members?.length === 0, choose = !onlyMe && a.members !== null;
    const checks = people.filter(p => p.id !== a.author).map(p => `<label class="opt"><input type="checkbox" value="${esc(p.id)}" ${a.members?.includes(p.id) ? 'checked' : ''}> ${esc(p.name)} <small>${esc(p.role)}</small></label>`).join('');
    openPop(anchor,`<div class="ph">Share</div><div class="hint" style="padding:4px 10px;max-width:280px">${summary}</div>${a.canManage ? `<label class="opt">Access <select aria-label="Page access"><option value="private" ${onlyMe ? 'selected' : ''}>Only me</option><option value="selected" ${choose ? 'selected' : ''}>Selected people</option>${a.private ? '' : `<option value="all" ${choose || onlyMe ? '' : 'selected'}>${a.inherited ? 'Inherit from parent' : 'Everyone in workspace'}</option>`}</select></label><div data-people style="max-height:34vh;overflow:auto" ${choose ? '' : 'hidden'}><div class="hint">The author keeps access. Uncheck a person to remove them.</div>${checks}</div><button class="btn pri" data-save>Save access</button>` : ''}<button class="opt" data-copy>🔗 Copy link</button>`);
    const mode = pop.querySelector('select'); if (mode) mode.onchange = () => {pop.querySelector('[data-people]').hidden = mode.value !== 'selected'};
    pop.onclick = async ev => {
      if (ev.target.closest('[data-copy]')) {closePop(); $('#bLink').click(); return}
      const save = ev.target.closest('[data-save]'); if (!save) return;
      if (mode.value === 'private' && a.private) {closePop(); return}
      const members = mode.value === 'all' ? null : mode.value === 'private' ? [] : [...pop.querySelectorAll('input:checked')].map(el => el.value);
      if (members === null && a.members !== null && !confirm('Remove this page’s sharing restriction? Its contents will be visible to everyone with access to its parent.')) return;
      save.disabled = true;
      try {await window.claude.sharing(col,id,members); closePop(); toast('Sharing updated')} catch (err) {save.disabled = false; toast(err.message)}
    };
  } catch (err) {if (id === S.cur && pop.querySelector('[data-share-loading]')) {closePop(); toast(err.message || 'Could not load sharing.')}}
};
$('#bLink').onclick = () => {const u = location.href.split('#')[0] + '#p-' + S.cur; navigator.clipboard?.writeText(u).then(() => toast('Copied link to this page'), () => toast(u))};
wireEditor(); $('#cp').addEventListener('click', cpClick); $('#cp').addEventListener('keydown', cpKey); $('#cp').addEventListener('input', cpInput); $('#bCm').onclick = () => $('#cp').classList.contains('on') ? closeComments() : openComments();
$('#bNew').onclick = () => newPage(null, 'page', 'Private');
$('#menu').onclick = () => {if ($('#app').classList.contains('nosb')) $('#app').classList.remove('nosb'); else $('#app').classList.toggle('open')};
$('#bFav').onclick = () => {if (!S.cur || S.cur === 'trash') return; S.favs = S.favs.includes(S.cur) ? S.favs.filter(x => x !== S.cur) : [S.cur, ...S.favs]; LS.set('favs', S.favs); drawTree(); crumbs()};
$('#bMore').onclick = e => {const id = S.cur; if (!id || !kindOf(id)) return; e.stopPropagation(); openPop(e.currentTarget, `<button class="opt" data-x="copy">🔗 Copy link to this page</button><button class="opt" data-x="md">⧉ Copy page as Markdown</button><button class="opt" data-x="id">#️⃣ Copy page id</button>${isDb(id) ? '' : '<button class="opt" data-x="cmts">💬 Comments</button><button class="opt" data-x="mdedit">⌗ Edit as Markdown</button><button class="opt" data-x="wide">↔ ' + (page(id)?.full ? 'Normal width' : 'Full width') + '</button><button class="opt" data-x="dupl">⧉ Duplicate page</button>' + (kindOf(id) === 'page' ? '<button class="opt" data-x="font">𝐀 Font</button><button class="opt" data-x="small">ᴀ ' + (page(id)?.small ? 'Normal text' : 'Small text') + '</button>' + (S.libOk ? '<button class="opt" data-x="savetpl">▤ Save as template</button>' : '') : '')}`); const more = e.currentTarget; pop.onclick = async ev => {const b = ev.target.closest('[data-x]'); if (!b) return; const x = b.dataset.x; if (x === 'font') {fontPick(more, id); return} if (x === 'savetpl') {closePop(); pop.onclick = null; saveAsTemplate(id); return} if (x === 'small') {closePop(); pop.onclick = null; savePage(id, {small: !page(id)?.small}); return} if (x === 'cmts' || x === 'mdedit' || x === 'wide' || x === 'dupl') {closePop(); pop.onclick = null; if (x === 'cmts') openComments(); if (x === 'mdedit') startEdit(id); if (x === 'wide') savePage(id, {full: !page(id)?.full}); if (x === 'dupl') dupPage(id); return} const txt = x === 'id' ? id : x === 'md' ? '# ' + titleOf(id) + '\n\n' + (page(id)?.content || '') : location.href; try {await navigator.clipboard.writeText(txt); toast('Copied')} catch {toast('Copy was blocked by the browser')} closePop(); pop.onclick = null}};
const openAi = () => {$('#ai').style.display = 'flex'; $('#fab').style.display = 'none'; $('#aiQ').focus()};
$('#fab').onclick = openAi; $('#aiX').onclick = () => {$('#ai').style.display = 'none'; $('#fab').style.display = ''};
$('#aiF').addEventListener('submit', e => {e.preventDefault(); ask()});
$('#aiQ').addEventListener('keydown', e => {if (e.key === 'Enter' && !e.shiftKey) {e.preventDefault(); ask()}});
addEventListener('claude:export', e => {const m = mounted[0]; if (m && m.rows) e.detail.setRows('.tbl table', m.rows.map(r => ({Title: r.title, ...Object.fromEntries(Object.entries(r.props || {}).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')]))})))});

/* ---------- page images: packed into a few bundle files (img/pk/<n>.json) ---------- */
const PK = {idx: null, bins: new Map()};
async function packImg(n) {
  const pack = async p => fetch(await (window.claude?.workspaceUrl?.(p) || p),{cache:'no-store'});
  PK.idx = PK.idx || pack('img/pk/index.json').then(r => r.json());
  const b = (await PK.idx)[n]; if (b == null) return null;
  if (!PK.bins.has(b)) PK.bins.set(b, pack('img/pk/' + b + '.json').then(r => {if (!r.ok) throw new Error('bundle ' + b); return r.json()}));
  return (await PK.bins.get(b))[n] || null;
}

addEventListener('folio:access-changing', e => {flushSave(); e.detail.waitFor(Promise.allSettled([...PEND.values()]))});

/* ---------- boot ---------- */
async function load(url, part, of) {
  const res = await fetch(await (window.claude?.workspaceUrl?.(url) || url), {cache: 'no-store'}); if (!res.ok) throw new Error(url + ' ' + res.status);
  const rd = res.body?.getReader?.(); if (!rd) return res.json();
  const chunks = []; let n = 0; for (;;) {const {done, value} = await rd.read(); if (done) break; chunks.push(value); n += value.length; $('#pbt').textContent = `${(n / 1e6).toFixed(1)} MB received`; $('#pbi').style.width = Math.min(100, (part / of) * 100 + 30 / of) + '%'}
  return JSON.parse(new TextDecoder().decode(await new Blob(chunks).arrayBuffer()));
}
async function boot(saved) {
  try {
    const [pages, dbs, users] = [await load('data/pages.json', 0, 3), await load('data/dbs.json', 1, 3), await load('data/users.json', 2, 3).catch(() => ({}))];
    S.users = users || {};
    for (const p of pages) if (!(!p.title && /^<callout icon="🔒">This page was not readable/.test(p.content || ''))) S.seedPages.set(p.id, p);
    for (const d of dbs) {S.seedDbs.set(d.id, d); d.sources.forEach((s, i) => s.rows.forEach((r, j) => {r.title = plainTitle(r.title); S.seedRows.set(r.id, {...r, db: d.id, src: i, order: j})}))}
  } catch (e) {$('#view').innerHTML = `<div class="pg"><h1 class="ttl">Could not load the workspace</h1><p class="hint">${esc(e.message)}</p></div>`; return}
  route();
  if (saved?.editing && kindOf(saved.editing.id)) {location.hash = 'p-' + saved.editing.id; route(); startEdit(saved.editing.id); $('#ed').value = saved.editing.text; $('#ed').dispatchEvent(new Event('input'))}
  connect();
}
window.claude?.hot?.ready ? window.claude.hot.ready(boot) : boot(window.claude?.hot?.data ?? {});
}
