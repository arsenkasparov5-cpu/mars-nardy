'use strict';
const assert = require('assert'), J = require('./public/joker.js');
const p = (seat, card, mode, suit) => ({ seat, card, mode, suit });
// колода
const d = J.deck(); assert.equal(new Set(d).size, 36); assert(!d.includes('6S') && !d.includes('6C') && d.includes('6H'));
// масть, козырь, старшая по джокеру
assert.deepEqual(J.legal(['7H', '9S', '*1'], [p(0, '10H')], 'S').sort(), ['*1', '7H']);
assert.deepEqual(J.legal(['7D', '9S'], [p(0, '10H')], 'S'), ['9S']);
assert.deepEqual(J.legal(['7D', '9C'], [p(0, '10H')], 'S'), ['7D', '9C']);
assert.deepEqual(J.legal(['7H', '14H', '9S'], [p(0, '*1', 'high', 'H')], 'S'), ['14H']);
assert.deepEqual(J.legal(['7H', '14H', '9S'], [p(0, '*1', 'low', 'H')], 'S'), ['7H', '14H']);
// кто берёт
const W = (t, tr, b) => J.winner(t, tr, b);
assert.equal(W([p(0, '14H'), p(1, '7S'), p(2, '8S'), p(3, '13H')], 'S'), 2);
assert.equal(W([p(0, '7H'), p(1, '14D'), p(2, '8H'), p(3, '6D')], null), 2);
assert.equal(W([p(0, '7H'), p(1, '*1', 'high'), p(2, '*2', 'high'), p(3, '14S')], 'S'), 2);
assert.equal(W([p(0, '7H'), p(1, '*1', 'low'), p(2, '8H'), p(3, '6H')], 'S'), 2);
assert.equal(W([p(0, '*1', 'high', 'H'), p(1, '14H'), p(2, '7S'), p(3, '8H')], 'S'), 0);
assert.equal(W([p(0, '*1', 'high', 'H'), p(1, '14H'), p(2, '7S'), p(3, '8H')], 'S', true), 2);
assert.equal(W([p(0, '*1', 'low', 'H'), p(1, '7H'), p(2, '9H'), p(3, '14C')], 'S'), 2);
assert.equal(W([p(0, '*1', 'low', 'H'), p(1, '7D'), p(2, '9D'), p(3, '14C')], 'S'), 0);
// очки
assert.equal(J.score(0, 0, 5, '200'), 50); assert.equal(J.score(2, 2, 5, '200'), 150); assert.equal(J.score(9, 9, 9, '200'), 900);
assert.equal(J.score(1, 7, 9, '200'), 70); assert.equal(J.score(5, 3, 9, '200'), 30); assert.equal(J.score(3, 0, 9, '200'), -200);
assert.equal(J.score(3, 0, 9, 'mixed', true), -500); assert.equal(J.score(3, 0, 4, 'cards'), -400);
const R = [{ bids: [1, 1, 0, 0], taken: [1, 0, 0, 1], pts: [100, -200, 50, 10] }, { bids: [2, 1, 0, 0], taken: [2, 1, 1, 0], pts: [150, 100, 10, 50] }];
assert.deepEqual(J.premium(R, 'bonus'), [150, 0, 0, 0]); assert.deepEqual(J.premium(R, 'punish'), [150, -100, -50, -50]);
// целые партии ботов
let made = 0, all = 0;
for (let k = 0; k < 400; k++) {
  const g = J.newGame({ mode: ['full', 'nines', 'short'][k % 3], premium: 'punish', trumpBeats: k % 2 === 0 });
  let guard = 0;
  while (g.phase !== 'over') {
    assert(++guard < 5000);
    if (['trick', 'dealEnd'].includes(g.phase)) { J.advance(g); continue; }
    const v = J.view(g, (g.turn + 1) % 4); assert(!('hands' in v)); assert.equal(v.legal.length, 0);
    J.act(g, g.turn, J.bot(g, g.turn));
    if (g.phase === 'play' && !g.trick.length) assert.notEqual(g.bids.reduce((a, b) => a + b), g.n);
  }
  assert.equal(g.rows.length, g.sets.flat().length);
  for (const r of g.rows) { assert.equal(r.taken.reduce((a, b) => a + b), r.n); r.bids.forEach((b, i) => { all++; made += b === r.taken[i]; }); }
}
console.log('Все проверки пройдены. Боты выполняют заказ в', Math.round(100 * made / all) + '% раздач');
