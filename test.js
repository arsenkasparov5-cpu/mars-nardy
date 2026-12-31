'use strict';
const assert = require('assert'), J = require('./public/joker.js');
const p = (seat, card, mode, suit) => ({ seat, card, mode, suit });
// колода
const d = J.deck(); assert.equal(new Set(d).size, 36); assert(!d.includes('6S') && !d.includes('6C') && d.includes('6H'));
// если открылась шестёрка-джокер, козыря нет
{ let seen = 0; for (let i = 0; i < 400; i++) { const g = J.newGame({}); assert.equal(g.trump, J.isJ(g.up) ? null : J.suitOf(g.up)); seen += J.isJ(g.up); } assert(seen); }
// на выбор можно играть без козыря
{ const g = J.newGame({ mode: 'nines' }); J.act(g, g.turn, { type: 'trump', suit: null }); assert.equal(g.trump, null); assert.equal(g.phase, 'bid'); }
// масть, козырь, старшая по джокеру
assert.deepEqual(J.legal(['7H', '9S', '*1'], [p(0, '10H')], 'S').sort(), ['*1', '7H']);
assert.deepEqual(J.legal(['7D', '9S'], [p(0, '10H')], 'S'), ['9S']);
assert.deepEqual(J.legal(['7D', '9C'], [p(0, '10H')], 'S'), ['7D', '9C']);
assert.deepEqual(J.legal(['7H', '14H', '9S'], [p(0, '*1', 'high', 'H')], 'S'), ['14H']);
assert.deepEqual(J.legal(['7H', '14H', '9S'], [p(0, '*1', 'low', 'H')], 'S'), ['14H']);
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
assert.equal(J.score(3, 3, 3, '200'), 300); assert.equal(J.score(5, 5, 5, '200'), 500);
assert.equal(J.score(3, 3, 9, '200'), 200); assert.equal(J.score(5, 5, 9, '200'), 300); assert.equal(J.score(2, 0, 9, '200'), -200);
assert.equal(J.score(1, 7, 9, '200'), 70); assert.equal(J.score(5, 3, 9, '200'), 30); assert.equal(J.score(3, 0, 9, '200'), -200);
assert.equal(J.score(3, 0, 9, 'mixed', 'pick'), -500); assert.equal(J.score(3, 0, 4, 'cards'), -400);
assert.equal(J.score(null, 3, 9, '200', 'plus'), 300); assert.equal(J.score(null, 0, 9, '200', 'plus'), -900);
assert.equal(J.score(null, 5, 9, '200', 'minus'), -500); assert.equal(J.score(null, 0, 9, '200', 'minus'), 900);
for (const [np, n] of [[2, 18], [3, 12], [4, 9]]) {
  const g = J.newGame({ players: np }), full = Array(np).fill(n);
  assert.deepEqual(g.kinds, ['std', 'pick', 'std', 'pick', 'plus', 'minus']);
  assert.deepEqual(g.sets, [[1, 2, 3, 4, 5, 6, 7, 8], full, [8, 7, 6, 5, 4, 3, 2, 1], full, full, full]);
}
const R = [{ bids: [1, 1, 0, 0], taken: [1, 0, 0, 1], pts: [100, -200, 50, 10] }, { bids: [2, 1, 0, 0], taken: [2, 1, 1, 0], pts: [150, 100, 10, 50] }];
assert.deepEqual(J.premium(R, 'all'), [150, 0, 0, 0]); assert.deepEqual(J.premium(R, 'punish'), [150, -100, -50, -50]);
// целые партии ботов
let made = 0, all = 0; const by = {};
for (let k = 0; k < 600; k++) {
  const g = J.newGame({ players: 2 + k % 3, pm: ['circle', 'one', 'none'][k % 5 % 3], mode: ['full', 'nines', 'short'][k % 7 % 3], premium: 'punish', trumpBeats: k % 2 === 0 });
  let guard = 0;
  while (g.phase !== 'over') {
    assert(++guard < 5000);
    if (g.kind === 'plus' || g.kind === 'minus') { assert.equal(g.trump, null); assert(!['trump', 'bid'].includes(g.phase)); }
    if (['trick', 'dealEnd', 'claim'].includes(g.phase)) { J.advance(g); continue; }
    const v = J.view(g, (g.turn + 1) % g.np); assert(!('hands' in v)); assert.equal(v.legal.length, 0);
    J.act(g, g.turn, J.bot(g, g.turn));
    if (g.phase === 'play' && !g.trick.length && g.bids[0] !== null) assert.notEqual(g.bids.reduce((a, b) => a + b), g.n);
  }
  assert.equal(g.rows.length, g.sets.flat().length);
  for (const r of g.rows) { assert.equal(r.taken.reduce((a, b) => a + b), r.n); if (r.bids[0] !== null) r.bids.forEach((b, i) => { all++; made += b === r.taken[i]; const q = by[g.np + ' игр., ' + r.kind] ||= [0, 0]; q[0]++; q[1] += b === r.taken[i]; }); }
}
// премия по умолчанию: четыре заказа по 4 выполнены «на выбор» — 250 ещё раз; на этапах 1–8 и 8–1 так же
for (const [no, set, want] of [[3, 1, 250], [7, 0, 250], [7, 2, 250], [3, 3, 250]]) {
  const g = J.newGame({}); Object.assign(g, { set, no, kind: g.kinds[set], phase: 'trick', winner: 0, n: 9, bids: [4, 5, 1, 0], taken: [4, 3, 1, 1], hands: [[], [], [], []], totals: [0, 0, 0, 0] });
  g.rows = [1, 2, 3].map(() => ({ set, bids: [4, 5, 1, 0], taken: [4, 3, 1, 1], pts: [250, 30, 100, 10] }));
  J.advance(g); assert.equal(g.prem[set][0], want); assert.equal(g.prem[set][1], 0); assert.equal(g.totals[0], 250 + want);
}
// статистика
{ const r = { id: 'a', t: 1, np: 3, names: ['Арсен', 'Лаша', 'Гиви'], bots: [false, false, true], me: 0, totals: [500, 200, 500], prem: [[100, 0, 0]],
    rows: [{ bids: [2, 1, 0], taken: [2, 0, 1] }, { bids: [1, 1, 0], taken: [0, 1, 1] }, { bids: [null, null, null], taken: [3, 0, 0] }] };
  const s = J.stats([r, { ...r, id: 'b', names: ['арсен ', 'Лаша', 'Гиви'], totals: [100, 300, 0] }]);
  assert.equal(s.length, 2); const a = s.find(p => p.me);
  assert.deepEqual([a.games, a.wins, a.avg, a.best, a.bids, a.made, a.zero, a.prem], [2, 1, 300, 500, 4, 2, 2, 2]); }
// звук: кодирование без заметных потерь
{ const V = require('./public/voice.js'); for (let x = -1; x <= 1; x += .001) assert(Math.abs(V.dec(V.enc(x)) - x) < .04, 'звук ' + x); assert(Math.abs(V.dec(V.enc(0))) < .001); }
// подкрутка: выключена по умолчанию и тогда раздача ровная; включённая видна всем и не идёт в статистику
{ const run = (lucky, players) => { const jk = Array(players).fill(0); for (let i = 0; i < 1500; i++) { const g = J.newGame({ lucky, mode: 'nines', players }, 1); g.hands.forEach((h, k) => jk[k] += h.filter(J.isJ).length);
      for (const s of [0, 1]) assert.equal(J.view(g, s).lucky, lucky === 'none' ? null : 1); assert.equal(new Set(g.hands.flat()).size, 36); } return jk.map(x => +(x / 1500).toFixed(2)); };
  const a = run('none', 4), b = run('host', 4); assert(a.every(x => Math.abs(x - .5) < .08), 'честно ' + a); assert(b[1] > .6 && b[0] < .5, 'подкрутка ' + b);
  assert.equal(J.cleanCfg({}).lucky, 'none'); assert.equal(J.stats([{ names: ['а'], bots: [false], totals: [1], rows: [], prem: [], rigged: true }]).length, 0);
  console.log('Джокеров в среднем: честно', a.join(' / '), '| везёт второму', b.join(' / ')); }
// «Забираю все»: если разрешено, план берёт каждую взятку при любых ходах соперников
{ let ok = 0, deals = 0, minus = 0; const pick = a => a[Math.floor(Math.random() * a.length)];
  for (let k = 0; k < 500; k++) { const g = J.newGame({ players: 2 + k % 3, trumpBeats: k % 2 === 0, mode: ['full', 'nines'][k % 4 ? 1 : 0], pm: 'one' });
    while (g.phase !== 'over') {
      if (['trick', 'dealEnd', 'claim'].includes(g.phase)) { if (g.phase === 'dealEnd') deals++; J.advance(g); continue; }
      const seat = g.turn, plan = g.phase === 'play' && J.claimPlan(g, seat);
      if (plan) { assert.equal(plan.length, g.hands[seat].length); ok++; minus += g.kind === 'minus';
        for (let z = 0; z < 6; z++) { const c = JSON.parse(JSON.stringify(g)), was = c.taken[seat], n = plan.length;
          for (const m of plan) { J.act(c, seat, { type: 'play', ...m }); while (c.phase === 'play') { const h = J.legal(c.hands[c.turn], c.trick, c.trump); J.act(c, c.turn, { type: 'play', card: z < 3 ? pick(h) : h.sort((a, b) => (z === 3 ? 1 : -1) * (J.rankOf(a) - J.rankOf(b)))[0], mode: 'high' }); }
            assert.equal(c.winner, seat, 'взятка ушла'); J.advance(c); }
          assert.equal(c.taken[seat] - was, n); } }
      else if (g.phase === 'play' && !g.trick.length) assert.throws(() => J.act(g, seat, { type: 'claim' }));
      J.act(g, seat, J.bot(g, seat)); } }
  assert(ok > 200 && minus > 0); console.log('Забираю все: проверено', ok, 'раз на', deals, 'раздачах'); }
console.log('Все проверки пройдены. Боты выполняют заказ в', Math.round(100 * made / all) + '% раздач');
console.log(Object.entries(by).map(([k, [a, b]]) => k + ': ' + Math.round(100 * b / a) + '%').sort().join('; '));
