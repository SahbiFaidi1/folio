// The formula language: parsing, every function family, rollups, and the limits that keep a formula from hanging a page.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const ctx = {Date, Math, Number, String, Array, Object, Map, Set, JSON, Error, TypeError, RegExp, isFinite};
ctx.globalThis = ctx;
vm.runInNewContext(readFileSync(new URL('../web/formula.js', import.meta.url), 'utf8'), ctx);
const F = ctx.Formula;

// A tiny database: rows with stored values and their schema.
const schema = {Name: 'title', Price: 'number', Qty: 'number', Done: 'checkbox', Due: 'date', Tags: 'multi_select', Items: 'relation', Status: 'select'};
const rows = {
  a: {Name: 'Order A', Price: 12.5, Qty: 4, Done: '__YES__', Due: {start: '2026-03-10'}, Tags: ['red', 'blue'], Items: ['i1', 'i2'], Status: 'Open'},
  i1: {Name: 'Pen', Price: 2, Qty: 3},
  i2: {Name: 'Pad', Price: 5, Qty: 1},
};
const prop = (id, n) => {const r = rows[id]; if (!r || !(n in schema)) throw new Error('no ' + n); return F.fromStored(r[n], schema[n])};
const run = (src, self = 'a') => {const r = F.evaluate(src, {self, prop}); if (r.error) throw new Error(r.error); return r.value};
const err = src => F.evaluate(src, {self: 'a', prop}).error;

test('arithmetic, precedence and properties', () => {
  assert.equal(run('prop("Price") * prop("Qty")'), 50);
  assert.equal(run('1 + 2 * 3 ^ 2'), 19);
  assert.equal(run('2 ^ 3 ^ 2'), 512, 'powers group from the right');
  assert.equal(run('-(4 - 10) % 4'), 2);
  assert.equal(run('round(10 / 3, 2)'), 3.33);
  assert.equal(run('"Total: " + prop("Price") * prop("Qty")'), 'Total: 50');
  assert.equal(run('prop("Done") ? "✓" : "…"'), '✓');
  assert.equal(run('if(prop("Qty") > 3 and not prop("Done"), "x", "y")'), 'y');
  assert.equal(run('prop("Qty") >= 4 && prop("Price") != 0'), true);
  assert.equal(run('ifs(prop("Qty") < 2, "few", prop("Qty") < 5, "some", "many")'), 'some');
  assert.equal(run('/* a note */ 1'), 1);
});

test('text functions and methods', () => {
  assert.equal(run('upper(prop("Name"))'), 'ORDER A');
  assert.equal(run('prop("Name").lower().replaceAll(" ", "-")'), 'order-a');
  assert.equal(run('concat("a", "b", 3)'), 'ab3');
  assert.equal(run('prop("Name").length()'), 7);
  assert.equal(run('contains(prop("Name"), "der")'), true);
  assert.equal(run('"a,b,c".split(",").at(1)'), 'b');
  assert.equal(run('format(prop("Qty")) + "x"'), '4x');
  assert.equal(run('toNumber("1,250.5")'), 1250.5);
  assert.equal(run('"7".padStart(3, "0")'), '007');
});

test('lists, let and the current item', () => {
  assert.equal(run('prop("Tags").length()'), 2);
  assert.equal(run('prop("Tags").join(" / ")'), 'red / blue');
  assert.equal(run('prop("Tags").map(upper(current)).join("")'), 'REDBLUE');
  assert.equal(run('[3, 1, 2].sort().first()'), 1);
  assert.equal(run('[1, 2, 3, 4].filter(current % 2 == 0).sum()'), 6);
  assert.equal(run('sum([1, 2], 3)'), 6);
  assert.equal(run('let(x, prop("Qty") * 2, x + 1)'), 9);
  assert.equal(run('lets(a, 2, b, a * 10, a + b)'), 22);
  assert.equal(run('contains(prop("Tags"), "blue")'), true);
  assert.equal(run('empty(prop("Status"))'), false);
  assert.equal(run('[1, 2, 2, 3].unique().length()'), 3);
});

test('dates', () => {
  assert.equal(run('formatDate(prop("Due"), "YYYY-MM-DD")'), '2026-03-10');
  assert.equal(run('formatDate(dateAdd(prop("Due"), 1, "months"), "MMM D")'), 'Apr 10');
  assert.equal(run('dateBetween(dateAdd(prop("Due"), 10, "days"), prop("Due"), "days")'), 10);
  assert.equal(run('dateBetween(parseDate("2027-03-09"), prop("Due"), "years")'), 0);
  assert.equal(run('dateBetween(parseDate("2027-03-10"), prop("Due"), "years")'), 1);
  assert.equal(run('year(prop("Due")) * 100 + month(prop("Due"))'), 202603);
  assert.equal(run('prop("Due") < parseDate("2026-04-01")'), true);
  assert.equal(run('formatDate(prop("Due"), "dddd [the] Do")'), 'Tuesday the 10th');
  assert.equal(typeof run('timestamp(now())'), 'number');
});

test('related rows through a relation', () => {
  assert.deepEqual(run('prop("Items").map(current.prop("Name"))'), ['Pen', 'Pad']);
  assert.equal(run('prop("Items").map(current.prop("Price") * current.prop("Qty")).sum()'), 11);
  assert.equal(run('prop("Items").filter(current.prop("Price") > 3).length()'), 1);
  assert.equal(run('id()'), 'a');
});

test('errors are messages, never crashes', () => {
  assert.match(err('prop("Price") +'), /ends too early/);
  assert.match(err('foo(1)'), /Unknown function "foo"/);
  assert.match(err('Price * 2'), /prop\("Price"\)/);
  assert.match(err('"open'), /closing quote/);
  assert.match(err('1 + @'), /Unexpected "@"/);
  assert.match(err('prop("Name") * 2'), /Expected a number, got text/);
  assert.match(err('prop("Nope")'), /failed|no Nope/);
  assert.equal(run('1 / 0'), Infinity);
  assert.equal(run('0 / 0'), null);
});

test('a formula cannot hang the page or reach outside its row', () => {
  assert.match(err('"x".repeat(1000000000)'), /too long/);
  assert.match(err('[1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map([1,2,3,4,5,6,7,8,9,10].map(current)))))'), /too much work|too long/);
  assert.match(err('('.repeat(500) + '1' + ')'.repeat(500)), /nested too deeply/);
  for (const src of ['constructor', 'this', 'globalThis', '__proto__', 'eval("1")', 'Function("return 1")()', 'prop("Name").constructor', '"".constructor("x")'])
    assert.ok(err(src), `${src} must be refused`);
  assert.equal(F.compile('1 +').ok, false);
  assert.equal(F.compile('1 + 1').ok, true);
});

test('rollups over related values', () => {
  const v = [3, 5, null, 10];
  assert.equal(F.rollup(v, 'sum'), 18);
  assert.equal(F.rollup(v, 'average'), 6);
  assert.equal(F.rollup(v, 'median'), 5);
  assert.equal(F.rollup(v, 'count'), 4);
  assert.equal(F.rollup(v, 'count_values'), 3);
  assert.equal(F.rollup(v, 'count_empty'), 1);
  assert.equal(F.rollup(v, 'percent_not_empty'), 75);
  assert.equal(F.rollup(v, 'range'), 7);
  assert.deepEqual(F.rollup([['a', 'b'], ['b']], 'show_unique'), ['a', 'b']);
  assert.equal(F.rollup([true, false, true], 'percent_checked'), 66.7);
  const d = s => F.fromStored(s, 'date');
  assert.equal(F.rollup([d('2026-01-05'), d('2026-01-01')], 'date_range'), 4);
  assert.equal(F.text(F.rollup([d('2026-01-05'), d('2026-01-01')], 'earliest_date')), 'January 1, 2026');
  assert.equal(Object.keys(F.ROLLUPS).length, 22);
});
