// The ready-made libraries are plain data. These tests keep the lists consistent so a new entry cannot break a picker.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const window = {};
vm.runInNewContext(readFileSync(new URL('../web/library.js', import.meta.url), 'utf8'), {window, Date, encodeURIComponent});
const L = window.LIB;
const VIEW_TYPES = ['table', 'board', 'list', 'gallery', 'calendar', 'timeline'];

test('fonts: unique keys, default first, no downloads', () => {
  const keys = L.FONTS.map(f => f[0]);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(keys[0], 'default');
  for (const [, , css] of L.FONTS) assert.ok(!/url\(|@import|[;{}<>]/.test(css));
  assert.equal(L.fontCss('nope'), '');
});

test('covers: unique keys, and only listed keys ever become CSS', () => {
  const all = L.COVERS.flatMap(([, l]) => l);
  assert.equal(new Set(all.map(c => c[0])).size, all.length);
  for (const [k, , css] of all) {assert.equal(L.coverCss('css:' + k), css); assert.ok(!/url\(|[;{}<>]/.test(css), k)}
  assert.equal(L.coverCss('css:red;background:url(x)'), '');
  assert.equal(L.coverCss('img/covers/a.jpg'), '');
});

test('icons: every entry has an emoji and search words; search finds them', () => {
  for (const [, list] of L.ICONS) for (const [e, w] of list) assert.ok(e && w, e);
  assert.ok(L.searchIcons('rocket').includes('🚀'));
  assert.deepEqual([...L.searchIcons('')], []);
});

test('page templates produce content', () => {
  for (const t of L.TEMPLATES) {assert.ok(t.name && t.icon && t.about); assert.ok(t.content().length > 20, t.name); assert.ok(L.coverCss(t.cover), t.name)}
});

test('ready-made databases: views and example rows match their properties', () => {
  for (const d of L.DATABASES) {
    assert.equal(Object.values(d.schema).filter(p => p.type === 'title').length, 1, d.name);
    for (const v of d.views) {
      assert.ok(VIEW_TYPES.includes(v.type), d.name);
      if (v.groupBy) assert.ok(['status', 'select'].includes(d.schema[v.groupBy]?.type), `${d.name}: ${v.groupBy}`);
      if (v.type === 'calendar' || v.type === 'timeline') assert.ok(Object.values(d.schema).some(p => p.type === 'date'), d.name);
    }
    for (const [title, props] of d.rows()) {
      assert.ok(title);
      for (const [k, val] of Object.entries(props)) {
        const p = d.schema[k]; assert.ok(p, `${d.name}: ${k}`);
        if (p.type === 'status' || p.type === 'select') assert.ok(p.options.some(o => o.name === val), `${d.name}: ${k}=${val}`);
        if (p.type === 'date') assert.match(val.start, /^\d{4}-\d\d-\d\d$/);
      }
    }
  }
});

test('embeds: known services become frame addresses on https; anything else stays a link', () => {
  assert.equal(L.embedSrc('https://www.youtube.com/watch?v=abcdefghijk'), 'https://www.youtube-nocookie.com/embed/abcdefghijk');
  assert.equal(L.embedSrc('https://youtu.be/abcdefghijk'), 'https://www.youtube-nocookie.com/embed/abcdefghijk');
  assert.equal(L.embedSrc('https://vimeo.com/12345'), 'https://player.vimeo.com/video/12345');
  assert.match(L.embedSrc('https://www.figma.com/design/abc/Name'), /^https:\/\/www\.figma\.com\/embed\?/);
  for (const bad of ['https://example.com/x', 'http://www.youtube.com/watch?v=abcdefghijk', 'javascript:alert(1)', 'https://evil.example/?u=https://vimeo.com/1', null])
    assert.equal(L.embedSrc(bad), '', String(bad));
  for (const [name, re, to] of L.EMBEDS) assert.ok(name && re.source.startsWith('^https:'), name);
});
