import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const ctx = {}; vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../web/merge.js', import.meta.url), 'utf8'), ctx);
const {merge3} = ctx.Merge;
const L = (...x) => x.join('\n');

test('edits to different lines are combined', () => {
  const base = L('# Plan', 'one', 'two', 'three', 'four');
  const r = merge3(base, L('# Plan', 'ONE', 'two', 'three', 'four'), L('# Plan', 'one', 'two', 'three', 'FOUR'));
  assert.equal(r.text, L('# Plan', 'ONE', 'two', 'three', 'FOUR')); assert.equal(r.clash, false);
});
test('additions in different places and the same place are all kept', () => {
  const base = L('a', 'b', 'c');
  assert.equal(merge3(base, L('a', 'x', 'b', 'c'), L('a', 'b', 'c', 'y')).text, L('a', 'x', 'b', 'c', 'y'));
  const r = merge3(base, L('a', 'b', 'mine', 'c'), L('a', 'b', 'theirs', 'c'));
  assert.equal(r.text, L('a', 'b', 'mine', 'theirs', 'c')); assert.equal(r.clash, false);
});
test('one side deleting while the other edits elsewhere', () => {
  const base = L('a', 'b', 'c', 'd');
  assert.equal(merge3(base, L('a', 'c', 'd'), L('a', 'b', 'c', 'D')).text, L('a', 'c', 'D'));
});
test('the same line changed differently: mine wins and it is flagged', () => {
  const r = merge3(L('a', 'b', 'c'), L('a', 'mine', 'c'), L('a', 'theirs', 'c'));
  assert.equal(r.text, L('a', 'mine', 'c')); assert.equal(r.clash, true);
});
test('identical changes, unchanged sides and empty pages', () => {
  assert.deepEqual({...merge3('a\nb', 'a\nB', 'a\nB')}, {text: 'a\nB', clash: false});
  assert.equal(merge3('a', 'a', 'z').text, 'z');
  assert.equal(merge3('a', 'z', 'a').text, 'z');
  assert.equal(merge3('', 'mine', 'theirs').text, 'mine\ntheirs');
});
test('a long page merges quickly', () => {
  const base = Array.from({length: 3000}, (_, i) => 'line ' + i);
  const m = base.slice(); m[10] = 'mine'; const t = base.slice(); t[2900] = 'theirs';
  const t0 = Date.now(); const r = merge3(base.join('\n'), m.join('\n'), t.join('\n'));
  assert.ok(Date.now() - t0 < 500); assert.ok(r.text.includes('mine') && r.text.includes('theirs')); assert.equal(r.clash, false);
});
