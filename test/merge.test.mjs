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
test('two people editing different words of the same paragraph both keep their edits', () => {
  const base = L('# Plan', 'We launch the beta on Monday with three customers.', 'end');
  const r = merge3(base, L('# Plan', 'We launch the public beta on Monday with three customers.', 'end'), L('# Plan', 'We launch the beta on Friday with three customers.', 'end'));
  assert.deepEqual({...r}, {text: L('# Plan', 'We launch the public beta on Friday with three customers.', 'end'), clash: false});
  // typing at the end of a line while someone else edits its start
  assert.equal(merge3('Hello world', 'Hello world, and more', 'Hi world').text, 'Hi world, and more');
});
test('the very same words changed differently: both versions are kept and it is flagged', () => {
  const r = merge3(L('a', 'b', 'c'), L('a', 'mine', 'c'), L('a', 'theirs', 'c'));
  assert.equal(r.text, L('a', 'mine', 'theirs', 'c')); assert.equal(r.clash, true);
  // one deletes a line the other edited: the edit survives
  const d = merge3(L('a', 'old text', 'c'), L('a', 'c'), L('a', 'old text, improved', 'c'));
  assert.ok(d.text.includes('improved'));
});
test('fuzzing: whatever two people type at once, every word either added is in the result', () => {
  let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const vocab = ['alpha', 'beta', 'gamma', 'delta', 'one', 'two', 'three'];
  for (let k = 0; k < 300; k++) {
    const base = Array.from({length: 1 + rnd(6)}, () => Array.from({length: 1 + rnd(5)}, () => vocab[rnd(vocab.length)]).join(' '));
    const edit = (tag) => base.map(l => rnd(3) ? l : l + ' ' + tag + k).concat(rnd(2) ? [tag + 'new' + k] : []);
    const m = edit('M'), t = edit('T'); const r = merge3(base.join('\n'), m.join('\n'), t.join('\n')).text;
    for (const w of [...m.join(' ').split(/\s+/), ...t.join(' ').split(/\s+/)].filter(w => /^[MT]/.test(w))) assert.ok(r.includes(w), `${w} lost in case ${k}`);
  }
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
