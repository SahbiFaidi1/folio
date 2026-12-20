// Formulas and rollups for database properties.
// The language follows the familiar formula syntax: prop("Name"), + - * / % ^, comparisons, and/or/not, a ? b : c,
// functions (if, ifs, let, concat, dateAdd, …) and method calls (prop("Tags").length(), current.prop("Due")).
// It is parsed and run here, never handed to eval: a formula can only call the functions listed below,
// and each run has a step budget, so a formula cannot hang a page or reach anything outside its row.
// Used by the web app (window.Formula) and by the server for exports (globalThis.Formula).
(function (root) {
  'use strict';
  const MAX_STEPS = 200000, MAX_DEPTH = 120, MAX_TEXT = 100000, MAX_LIST = 10000;
  class FormulaError extends Error {}
  const err = m => {throw new FormulaError(m)};
  // Names are looked up only as own keys, so "constructor" or "__proto__" never reach JavaScript's built-ins.
  const own = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
  const scope = (base, add) => Object.assign(Object.create(null), base, add);

  /* ---------- values ---------- */
  // Dates are {__date: ms, end: ms|null, time: boolean}; pages (rows) are {__page: id}.
  const isDate = v => v && typeof v === 'object' && '__date' in v;
  const isPage = v => v && typeof v === 'object' && '__page' in v;
  const mkDate = (ms, end = null, time = false) => ({__date: ms, end, time});
  const parseDay = s => {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/); if (!m) return null;
    return {ms: new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)).getTime(), time: !!m[4]};
  };
  // A stored property value, as a formula sees it.
  function fromStored(v, type) {
    if (v == null || v === '') return type === 'checkbox' ? false : type === 'multi_select' || type === 'relation' || type === 'person' || type === 'people' ? [] : null;
    switch (type) {
      case 'number': {const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.eE+-]/g, '')); return Number.isFinite(n) ? n : null}
      case 'checkbox': return v === true || v === '__YES__' || v === 'Yes' || v === 'true';
      case 'date': case 'created_time': case 'last_edited_time': {
        const o = typeof v === 'object' ? v : {start: v}; const a = parseDay(o.start); if (!a) return null; const b = parseDay(o.end);
        return mkDate(a.ms, b ? b.ms : null, a.time);
      }
      case 'multi_select': case 'person': case 'people': return (Array.isArray(v) ? v : [v]).map(String);
      case 'relation': return (Array.isArray(v) ? v : [v]).map(x => ({__page: String(x).replace(/^.*\//, '').replace(/-/g, '')}));
      default: return Array.isArray(v) ? v.map(String) : typeof v === 'object' && !isDate(v) && !isPage(v) ? JSON.stringify(v) : v;
    }
  }

  /* ---------- tokens ---------- */
  function tokenize(src) {
    const out = []; let i = 0; const s = String(src);
    if (s.length > 20000) err('The formula is too long.');
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) {i++; continue}
      if (c === '/' && s[i + 1] === '*') {const j = s.indexOf('*/', i + 2); if (j < 0) err('A comment is not closed.'); i = j + 2; continue}
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(s[i + 1]))) {const m = s.slice(i).match(/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i); out.push({t: 'num', v: Number(m[0]), at: i}); i += m[0].length; continue}
      if (c === '"' || c === "'" || c === '“' || c === '”') {
        const close = c === '“' ? '”' : c; let j = i + 1, v = '';
        while (j < s.length && s[j] !== close && !(c === '“' && s[j] === '"')) {if (s[j] === '\\' && j + 1 < s.length) {const n = s[++j]; v += n === 'n' ? '\n' : n === 't' ? '\t' : n} else v += s[j]; j++}
        if (j >= s.length) err('A text value is missing its closing quote.'); out.push({t: 'str', v, at: i}); i = j + 1; continue;
      }
      if (/[A-Za-z_\u00C0-\uFFFF]/.test(c)) {const m = s.slice(i).match(/^[A-Za-z_\u00C0-\uFFFF][\w\u00C0-\uFFFF]*/); out.push({t: 'id', v: m[0], at: i}); i += m[0].length; continue}
      const two = s.slice(i, i + 3) === '===' || s.slice(i, i + 3) === '!==' ? s.slice(i, i + 3) : s.slice(i, i + 2);
      if (['===', '!==', '==', '!=', '<=', '>=', '&&', '||'].includes(two)) {out.push({t: 'op', v: two.length === 3 ? two.slice(0, 2) : two, at: i}); i += two.length; continue}
      if ('+-*/%^<>!?:(),.[]'.includes(c)) {out.push({t: 'op', v: c, at: i}); i++; continue}
      err(`Unexpected "${c}" at position ${i + 1}.`);
    }
    out.push({t: 'end', at: s.length}); return out;
  }

  /* ---------- parser (precedence climbing) ---------- */
  function parse(src) {
    const tk = tokenize(src); let p = 0, depth = 0;
    const peek = () => tk[p], next = () => tk[p++];
    const isOp = (v, t = tk[p]) => t.t === 'op' && t.v === v;
    const isWord = (v, t = tk[p]) => t.t === 'id' && t.v === v;
    const expect = v => {if (!isOp(v)) err(`Expected "${v}" at position ${peek().at + 1}.`); next()};
    const deeper = f => {if (++depth > MAX_DEPTH) err('The formula is nested too deeply.'); try {return f()} finally {depth--}};
    const expr = () => deeper(ternary);
    function ternary() {
      const c = or(); if (!isOp('?')) return c; next();
      const a = expr(); expect(':'); const b = expr(); return {k: 'if', c, a, b};
    }
    function or() {let l = and(); while (isOp('||') || isWord('or')) {next(); l = {k: 'or', l, r: and()}} return l}
    function and() {let l = not(); while (isOp('&&') || isWord('and')) {next(); l = {k: 'and', l, r: not()}} return l}
    function not() {if (isOp('!') || isWord('not')) {next(); return {k: 'not', x: deeper(not)}} return cmp()}
    function cmp() {
      let l = add();
      while (['==', '!=', '<', '<=', '>', '>='].some(o => isOp(o))) {const o = next().v; l = {k: 'bin', o, l, r: add()}}
      return l;
    }
    function add() {let l = mul(); while (isOp('+') || isOp('-')) {const o = next().v; l = {k: 'bin', o, l, r: mul()}} return l}
    function mul() {let l = pow(); while (isOp('*') || isOp('/') || isOp('%')) {const o = next().v; l = {k: 'bin', o, l, r: pow()}} return l}
    function pow() {const l = unary(); if (isOp('^')) {next(); return {k: 'bin', o: '^', l, r: deeper(pow)}} return l}
    function unary() {if (isOp('-')) {next(); return {k: 'neg', x: deeper(unary)}} if (isOp('+')) {next(); return deeper(unary)} return postfix()}
    function args() {expect('('); const a = []; if (!isOp(')')) {a.push(expr()); while (isOp(',')) {next(); a.push(expr())}} expect(')'); return a}
    function postfix() {
      let x = primary();
      for (;;) {
        if (isOp('.')) {next(); const n = next(); if (n.t !== 'id') err(`Expected a function name after "." at position ${n.at + 1}.`); x = {k: 'call', f: n.v, a: [x, ...(isOp('(') ? args() : [])]}; continue}
        if (isOp('[')) {next(); const i = expr(); expect(']'); x = {k: 'call', f: 'at', a: [x, i]}; continue}
        return x;
      }
    }
    function primary() {
      const t = next();
      if (t.t === 'num') return {k: 'lit', v: t.v};
      if (t.t === 'str') return {k: 'lit', v: t.v};
      if (t.t === 'op' && t.v === '(') {const e = expr(); expect(')'); return e}
      if (t.t === 'op' && t.v === '[') {const a = []; if (!isOp(']')) {a.push(expr()); while (isOp(',')) {next(); a.push(expr())}} expect(']'); return {k: 'list', a}}
      if (t.t === 'id') {
        if (t.v === 'true' || t.v === 'false') return {k: 'lit', v: t.v === 'true'};
        if (isOp('(')) return {k: 'call', f: t.v, a: args()};
        return {k: 'var', n: t.v};
      }
      err(t.t === 'end' ? 'The formula ends too early.' : `Unexpected "${t.v}" at position ${t.at + 1}.`);
    }
    const tree = expr(); if (peek().t !== 'end') err(`Unexpected "${peek().v}" at position ${peek().at + 1}.`);
    return tree;
  }

  /* ---------- helpers ---------- */
  const text = v => {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10);
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (isDate(v)) return fmtDate(v, v.time ? 'MMMM D, YYYY h:mm A' : 'MMMM D, YYYY') + (v.end != null ? ' → ' + fmtDate(mkDate(v.end, null, v.time), v.time ? 'MMMM D, YYYY h:mm A' : 'MMMM D, YYYY') : '');
    if (isPage(v)) return v.title ?? v.__page;
    if (Array.isArray(v)) return v.map(text).join(', ');
    return String(v);
  };
  const num = (v, what = 'a number') => {
    if (typeof v === 'number') return v; if (typeof v === 'boolean') return v ? 1 : 0; if (v == null || v === '') return 0;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
    err(`Expected ${what}, got ${typeLabel(v)}.`);
  };
  const typeLabel = v => v == null ? 'nothing' : Array.isArray(v) ? 'a list' : isDate(v) ? 'a date' : isPage(v) ? 'a page' : typeof v === 'string' ? 'text' : typeof v === 'number' ? 'a number' : typeof v === 'boolean' ? 'true/false' : 'a value';
  const list = v => Array.isArray(v) ? v : v == null ? [] : [v];
  const date = (v, what = 'a date') => {if (isDate(v)) return v; if (typeof v === 'string') {const d = parseDay(v); if (d) return mkDate(d.ms, null, d.time)} err(`Expected ${what}, got ${typeLabel(v)}.`)};
  const truthy = v => !(v == null || v === false || v === 0 || v === '' || (Array.isArray(v) && !v.length));
  const capText = s => {if (s.length > MAX_TEXT) err('The text grew too long.'); return s};
  const capList = a => {if (a.length > MAX_LIST) err('The list grew too long.'); return a};
  function equal(a, b) {
    if (isDate(a) && isDate(b)) return a.__date === b.__date && (a.end ?? null) === (b.end ?? null);
    if (isPage(a) && isPage(b)) return a.__page === b.__page;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
    return a === b;
  }
  const compare = (a, b) => {
    if (isDate(a) || isDate(b)) return date(a).__date - date(b).__date;
    if (typeof a === 'string' || typeof b === 'string') return text(a).localeCompare(text(b));
    return num(a) - num(b);
  };

  /* ---------- dates ---------- */
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  function fmtDate(v, f) {
    const d = new Date(v.__date); const h = d.getHours();
    const map = {YYYY: d.getFullYear(), YY: pad(d.getFullYear() % 100), MMMM: MONTHS[d.getMonth()], MMM: MONTHS[d.getMonth()].slice(0, 3), MM: pad(d.getMonth() + 1), M: d.getMonth() + 1,
      DD: pad(d.getDate()), Do: d.getDate() + (['th', 'st', 'nd', 'rd'][(d.getDate() % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][d.getDate() % 100] || 'th'), D: d.getDate(),
      dddd: DAYS[d.getDay()], ddd: DAYS[d.getDay()].slice(0, 3), HH: pad(h), H: h, hh: pad(h % 12 || 12), h: h % 12 || 12, mm: pad(d.getMinutes()), ss: pad(d.getSeconds()), A: h < 12 ? 'AM' : 'PM', a: h < 12 ? 'am' : 'pm', Q: Math.floor(d.getMonth() / 3) + 1, W: isoWeek(d)};
    return String(f).replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|Do|M|DD|D|dddd|ddd|HH|H|hh|h|mm|ss|A|a|Q|W/g, (m, lit) => lit != null ? lit : map[m]);
  }
  function isoWeek(d) {const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - y) / 864e5 + 1) / 7)}
  const UNITS = {year: 'years', years: 'years', y: 'years', quarter: 'quarters', quarters: 'quarters', Q: 'quarters', month: 'months', months: 'months', M: 'months', week: 'weeks', weeks: 'weeks', w: 'weeks', day: 'days', days: 'days', d: 'days', hour: 'hours', hours: 'hours', h: 'hours', minute: 'minutes', minutes: 'minutes', m: 'minutes'};
  const unit = u => UNITS[u] || err(`Unknown unit "${text(u)}". Use years, quarters, months, weeks, days, hours or minutes.`);
  function shift(ms, n, u) {
    const d = new Date(ms); n = Math.trunc(n);
    switch (unit(u)) {
      case 'years': d.setFullYear(d.getFullYear() + n); break;
      case 'quarters': d.setMonth(d.getMonth() + 3 * n); break;
      case 'months': d.setMonth(d.getMonth() + n); break;
      case 'weeks': d.setDate(d.getDate() + 7 * n); break;
      case 'days': d.setDate(d.getDate() + n); break;
      case 'hours': return ms + n * 36e5;
      case 'minutes': return ms + n * 6e4;
    }
    return d.getTime();
  }
  function between(a, b, u) {
    const x = new Date(a), y = new Date(b);
    const months = (x.getFullYear() - y.getFullYear()) * 12 + (x.getMonth() - y.getMonth()) - (a >= b ? (x.getDate() < y.getDate() || (x.getDate() === y.getDate() && x.getTime() % 864e5 < y.getTime() % 864e5) ? 1 : 0) : (x.getDate() > y.getDate() ? -1 : 0));
    switch (unit(u)) {
      case 'years': return Math.trunc(months / 12);
      case 'quarters': return Math.trunc(months / 3);
      case 'months': return months;
      case 'weeks': return Math.trunc((a - b) / 6048e5);
      case 'days': return Math.trunc((a - b) / 864e5);
      case 'hours': return Math.trunc((a - b) / 36e5);
      case 'minutes': return Math.trunc((a - b) / 6e4);
    }
  }

  /* ---------- functions ---------- */
  // Each takes already-computed arguments, except those in LAZY, which get (nodes, run) so they can skip work or bind names.
  const F = {
    // logic
    empty: v => v == null || v === '' || (Array.isArray(v) && !v.length),
    // text
    concat: (...a) => a.every(Array.isArray) && a.length ? capList(a.flat()) : capText(a.map(text).join('')),
    join: (l, sep = '') => capText(list(l).map(text).join(text(sep))),
    length: v => Array.isArray(v) ? v.length : text(v).length,
    contains: (v, x) => Array.isArray(v) ? v.some(y => equal(y, x) || text(y) === text(x)) : text(v).includes(text(x)),
    includes: (v, x) => F.contains(v, x),
    test: (v, x) => text(v).toLowerCase().includes(text(x).toLowerCase()),
    replace: (v, a, b = '') => text(v).replace(text(a), () => text(b)),
    replaceAll: (v, a, b = '') => capText(text(v).split(text(a)).join(text(b))),
    lower: v => text(v).toLowerCase(), upper: v => text(v).toUpperCase(), trim: v => text(v).trim(),
    split: (v, sep = '') => capList(text(v).split(text(sep))),
    slice: (v, a = 0, b) => Array.isArray(v) ? v.slice(num(a), b == null ? undefined : num(b)) : text(v).slice(num(a), b == null ? undefined : num(b)),
    substring: (v, a = 0, b) => F.slice(v, a, b),
    repeat: (v, n) => {n = Math.max(0, Math.trunc(num(n))); const t = text(v); if (t.length * n > MAX_TEXT) err('The text grew too long.'); return t.repeat(n)},
    padStart: (v, n, c = ' ') => {if (num(n) > MAX_TEXT) err('The text grew too long.'); return text(v).padStart(num(n), text(c))},
    padEnd: (v, n, c = ' ') => {if (num(n) > MAX_TEXT) err('The text grew too long.'); return text(v).padEnd(num(n), text(c))},
    format: v => text(v),
    link: (label, url) => text(label), style: v => text(v), unstyle: v => text(v),
    toNumber: v => {if (isDate(v)) return v.__date; if (typeof v === 'boolean') return v ? 1 : 0; const n = Number(text(v).replace(/,/g, '')); return text(v).trim() === '' || !Number.isFinite(n) ? null : n},
    // numbers
    add: (a, b) => num(a) + num(b), subtract: (a, b) => num(a) - num(b), multiply: (a, b) => num(a) * num(b), divide: (a, b) => num(a) / num(b),
    mod: (a, b) => num(a) % num(b), pow: (a, b) => Math.pow(num(a), num(b)),
    abs: a => Math.abs(num(a)), sqrt: a => Math.sqrt(num(a)), cbrt: a => Math.cbrt(num(a)), exp: a => Math.exp(num(a)), ln: a => Math.log(num(a)), log10: a => Math.log10(num(a)), log2: a => Math.log2(num(a)), sign: a => Math.sign(num(a)),
    ceil: a => Math.ceil(num(a)), floor: a => Math.floor(num(a)),
    round: (a, places = 0) => {const f = Math.pow(10, Math.trunc(num(places))); return Math.round(num(a) * f) / f},
    sum: (...a) => a.flat().reduce((s, x) => s + (x == null ? 0 : num(x)), 0),
    min: (...a) => {const l = a.flat().filter(x => x != null); return l.length ? l.reduce((m, x) => compare(x, m) < 0 ? x : m) : null},
    max: (...a) => {const l = a.flat().filter(x => x != null); return l.length ? l.reduce((m, x) => compare(x, m) > 0 ? x : m) : null},
    mean: (...a) => {const l = a.flat().filter(x => x != null).map(x => num(x)); return l.length ? l.reduce((s, x) => s + x, 0) / l.length : null},
    average: (...a) => F.mean(...a),
    median: (...a) => {const l = a.flat().filter(x => x != null).map(x => num(x)).sort((x, y) => x - y); if (!l.length) return null; const m = l.length >> 1; return l.length % 2 ? l[m] : (l[m - 1] + l[m]) / 2},
    pi: () => Math.PI, e: () => Math.E,
    // dates
    now: () => mkDate(Date.now(), null, true),
    today: () => {const d = new Date(); return mkDate(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime())},
    dateAdd: (d, n, u) => {d = date(d); return mkDate(shift(d.__date, num(n), u), d.end != null ? shift(d.end, num(n), u) : null, d.time || /^(hours?|minutes?|h|m)$/.test(u))},
    dateSubtract: (d, n, u) => F.dateAdd(d, -num(n), u),
    dateBetween: (a, b, u) => between(date(a).__date, date(b).__date, u),
    dateRange: (a, b) => mkDate(date(a).__date, date(b).__date, date(a).time),
    dateStart: d => mkDate(date(d).__date, null, date(d).time), start: d => F.dateStart(d),
    dateEnd: d => {d = date(d); return mkDate(d.end ?? d.__date, null, d.time)}, end: d => F.dateEnd(d),
    formatDate: (d, f = 'MMMM D, YYYY') => fmtDate(date(d), text(f)),
    parseDate: s => {const d = parseDay(text(s)); if (d) return mkDate(d.ms, null, d.time); const ms = Date.parse(text(s)); return Number.isFinite(ms) ? mkDate(ms) : null},
    fromTimestamp: n => mkDate(num(n), null, true), timestamp: d => date(d).__date,
    year: d => new Date(date(d).__date).getFullYear(), month: d => new Date(date(d).__date).getMonth() + 1, date: d => new Date(date(d).__date).getDate(),
    day: d => new Date(date(d).__date).getDay(), week: d => isoWeek(new Date(date(d).__date)),
    hour: d => new Date(date(d).__date).getHours(), minute: d => new Date(date(d).__date).getMinutes(),
    // lists
    at: (l, i) => {i = Math.trunc(num(i)); const a = list(l); return a[i < 0 ? a.length + i : i] ?? null},
    first: l => list(l)[0] ?? null, last: l => {const a = list(l); return a[a.length - 1] ?? null},
    reverse: l => Array.isArray(l) ? l.slice().reverse() : [...text(l)].reverse().join(''),
    sort: l => list(l).slice().sort(compare),
    unique: l => list(l).filter((x, i, a) => a.findIndex(y => equal(x, y)) === i),
    flat: l => capList(list(l).flat()),
    count: l => list(l).length,
  };
  const LAZY = {
    if: (a, run) => truthy(run(a[0])) ? run(a[1]) : a.length > 2 ? run(a[2]) : null,
    ifs: (a, run) => {for (let i = 0; i + 1 < a.length; i += 2) if (truthy(run(a[i]))) return run(a[i + 1]); return a.length % 2 ? run(a[a.length - 1]) : null},
    and: (a, run) => a.every(x => truthy(run(x))), or: (a, run) => a.some(x => truthy(run(x))),
    not: (a, run) => !truthy(run(a[0])),
    let: (a, run, env) => {if (a.length !== 3 || a[0].k !== 'var') err('let(name, value, result) needs a name, a value and a result.'); return run(a[2], scope(env.vars, {[a[0].n]: run(a[1])}))},
    lets: (a, run, env) => {if (a.length < 3 || a.length % 2 === 0) err('lets(name, value, …, result) needs pairs and a result.'); const vars = scope(env.vars); for (let i = 0; i + 1 < a.length; i += 2) {if (a[i].k !== 'var') err('lets needs names.'); vars[a[i].n] = run(a[i + 1], vars)} return run(a[a.length - 1], vars)},
    map: (a, run, env) => capList(list(run(a[0])).map((c, i) => run(a[1], scope(env.vars, {current: c, index: i})))),
    filter: (a, run, env) => list(run(a[0])).filter((c, i) => truthy(run(a[1], scope(env.vars, {current: c, index: i})))),
    find: (a, run, env) => list(run(a[0])).find((c, i) => truthy(run(a[1], scope(env.vars, {current: c, index: i})))) ?? null,
    findIndex: (a, run, env) => list(run(a[0])).findIndex((c, i) => truthy(run(a[1], scope(env.vars, {current: c, index: i})))),
    some: (a, run, env) => list(run(a[0])).some((c, i) => truthy(run(a[1], scope(env.vars, {current: c, index: i})))),
    every: (a, run, env) => list(run(a[0])).every((c, i) => truthy(run(a[1], scope(env.vars, {current: c, index: i})))),
    // prop("Name") on this row, or page.prop("Name") on a related row
    prop: (a, run, env) => {
      if (a.length === 1) return env.prop(env.self, text(run(a[0])));
      const p = run(a[0]); const name = text(run(a[1]));
      if (Array.isArray(p)) return capList(p.map(x => isPage(x) ? env.prop(x.__page, name) : null));
      if (!isPage(p)) err(`".prop()" needs a page, got ${typeLabel(p)}.`);
      return env.prop(p.__page, name);
    },
    id: (a, run, env) => a.length ? (isPage(run(a[0])) ? run(a[0]).__page : null) : env.self,
  };
  const FUNCTIONS = [...Object.keys(F), ...Object.keys(LAZY)].sort();

  /* ---------- running ---------- */
  function run(tree, env) {
    let steps = 0;
    const ev = (n, vars) => {
      if (++steps > MAX_STEPS) err('The formula does too much work.');
      const e = vars ? {...env, vars} : env;
      switch (n.k) {
        case 'lit': return n.v;
        case 'list': return capList(n.a.map(x => ev(x, e.vars)));
        case 'var': {
          if (own(e.vars, n.n)) return e.vars[n.n];
          if (n.n === 'pi') return Math.PI; if (n.n === 'e') return Math.E;
          return err(`Unknown name "${n.n}". To use a property, write prop("${n.n}").`);
        }
        case 'if': return truthy(ev(n.c, e.vars)) ? ev(n.a, e.vars) : ev(n.b, e.vars);
        case 'and': return truthy(ev(n.l, e.vars)) && truthy(ev(n.r, e.vars));
        case 'or': return truthy(ev(n.l, e.vars)) || truthy(ev(n.r, e.vars));
        case 'not': return !truthy(ev(n.x, e.vars));
        case 'neg': return -num(ev(n.x, e.vars));
        case 'bin': {
          const a = ev(n.l, e.vars), b = ev(n.r, e.vars);
          switch (n.o) {
            case '+': if (typeof a === 'string' || typeof b === 'string') return capText(text(a) + text(b)); if (Array.isArray(a) && Array.isArray(b)) return capList(a.concat(b)); return num(a) + num(b);
            case '-': if (isDate(a) && isDate(b)) return a.__date - b.__date; return num(a) - num(b);
            case '*': return num(a) * num(b);
            case '/': return num(a) / num(b);
            case '%': return num(a) % num(b);
            case '^': return Math.pow(num(a), num(b));
            case '==': return equal(a, b);
            case '!=': return !equal(a, b);
            case '<': return compare(a, b) < 0; case '<=': return compare(a, b) <= 0;
            case '>': return compare(a, b) > 0; case '>=': return compare(a, b) >= 0;
          }
          break;
        }
        case 'call': {
          if (own(LAZY, n.f)) return LAZY[n.f](n.a, (x, vars) => ev(x, vars ?? e.vars), e);
          if (!own(F, n.f)) return err(`Unknown function "${n.f}".`); const f = F[n.f];
          return f(...n.a.map(x => ev(x, e.vars)));
        }
      }
      return err('Could not read this formula.');
    };
    const v = ev(tree, scope(env.vars));
    return typeof v === 'number' && !Number.isFinite(v) ? (Number.isNaN(v) ? null : v) : v;
  }

  const cache = new Map();
  function compile(src) {
    const key = String(src ?? '');
    if (cache.has(key)) return cache.get(key);
    let out; try {out = {ok: true, tree: parse(key)}} catch (e) {out = {ok: false, error: e instanceof FormulaError ? e.message : 'Could not read this formula.'}}
    if (cache.size > 500) cache.clear(); cache.set(key, out); return out;
  }
  // Runs a formula for one row. prop(rowId, name) returns a value already converted with fromStored (or another formula's result).
  function evaluate(src, {self, prop}) {
    const c = compile(src); if (!c.ok) return {error: c.error};
    try {return {value: run(c.tree, {self, prop, vars: scope()})}} catch (e) {return {error: e instanceof FormulaError ? e.message : 'The formula failed: ' + String(e && e.message || e).slice(0, 120)}}
  }

  /* ---------- rollups ---------- */
  const ROLLUPS = {
    show_original: 'Show original', show_unique: 'Show unique values', count: 'Count all', count_values: 'Count values', count_unique_values: 'Count unique values',
    count_empty: 'Count empty', count_not_empty: 'Count not empty', percent_empty: 'Percent empty', percent_not_empty: 'Percent not empty',
    sum: 'Sum', average: 'Average', median: 'Median', min: 'Min', max: 'Max', range: 'Range',
    earliest_date: 'Earliest date', latest_date: 'Latest date', date_range: 'Date range',
    checked: 'Checked', unchecked: 'Unchecked', percent_checked: 'Percent checked', percent_unchecked: 'Percent unchecked',
  };
  // values: one entry per related row (each a formula-style value, possibly a list).
  function rollup(values, fn) {
    const flat = values.flatMap(v => Array.isArray(v) ? (v.length ? v : [null]) : [v]);
    const filled = flat.filter(v => v != null && v !== '' && v !== false);
    const nums = flat.filter(v => v != null && v !== '').map(v => typeof v === 'number' ? v : Number(v)).filter(Number.isFinite);
    const dates = flat.filter(isDate);
    const pct = (a, b) => b ? Math.round(a / b * 1000) / 10 : 0;
    switch (fn || 'show_original') {
      case 'show_original': return flat.filter(v => v != null && v !== '');
      case 'show_unique': return F.unique(flat.filter(v => v != null && v !== ''));
      case 'count': return values.length;
      case 'count_values': return filled.length;
      case 'count_unique_values': return F.unique(filled).length;
      case 'count_empty': return flat.length - filled.length;
      case 'count_not_empty': return filled.length;
      case 'percent_empty': return pct(flat.length - filled.length, flat.length);
      case 'percent_not_empty': return pct(filled.length, flat.length);
      case 'sum': return nums.reduce((s, x) => s + x, 0);
      case 'average': return nums.length ? nums.reduce((s, x) => s + x, 0) / nums.length : null;
      case 'median': return F.median(nums);
      case 'min': return nums.length ? Math.min(...nums) : null;
      case 'max': return nums.length ? Math.max(...nums) : null;
      case 'range': return nums.length ? Math.max(...nums) - Math.min(...nums) : null;
      case 'earliest_date': return dates.length ? dates.reduce((m, d) => d.__date < m.__date ? d : m) : null;
      case 'latest_date': return dates.length ? dates.reduce((m, d) => (d.end ?? d.__date) > (m.end ?? m.__date) ? d : m) : null;
      case 'date_range': {if (!dates.length) return null; const a = Math.min(...dates.map(d => d.__date)), b = Math.max(...dates.map(d => d.end ?? d.__date)); return Math.round((b - a) / 864e5)}
      case 'checked': return flat.filter(v => v === true).length;
      case 'unchecked': return flat.filter(v => v !== true).length;
      case 'percent_checked': return pct(flat.filter(v => v === true).length, flat.length);
      case 'percent_unchecked': return pct(flat.filter(v => v !== true).length, flat.length);
    }
    return null;
  }

  root.Formula = {compile, evaluate, rollup, fromStored, text, isDate, isPage, fmtDate, mkDate, ROLLUPS, FUNCTIONS, FormulaError};
})(typeof window !== 'undefined' ? window : globalThis);
