/* Правила джокера и стол. Один и тот же файл работает на сервере и в браузере (игра с ботами). */
(function (root) {
'use strict';
const SUITS = ['S', 'H', 'D', 'C'];
const DEFAULTS = { players: 4, mode: 'full', pm: 'circle', khisht: '200', premium: 'all', trumpBeats: false, lucky: 'none' };
const isJ = c => c[0] === '*';
const suitOf = c => isJ(c) ? null : c.slice(-1);
const rankOf = c => isJ(c) ? 99 : +c.slice(0, -1);

function cleanCfg(c) {
  c = c && typeof c === 'object' ? c : {};
  const pick = (v, list, d) => list.includes(v) ? v : d;
  return {
    players: pick(+c.players, [2, 3, 4], DEFAULTS.players),
    pm: pick(c.pm, ['circle', 'one', 'none'], DEFAULTS.pm),
    mode: pick(c.mode, ['full', 'nines', 'short'], DEFAULTS.mode),
    khisht: pick(c.khisht, ['200', '500', 'mixed', 'cards'], DEFAULTS.khisht),
    premium: pick(c.premium, ['none', 'all', 'punish'], DEFAULTS.premium),
    lucky: pick(c.lucky, ['none', 'host', 'random'], DEFAULTS.lucky),
    trumpBeats: c.trumpBeats === true
  };
}
function rnd(n) { // равномерное целое 0..n-1
  const a = new Uint32Array(1), lim = Math.floor(2 ** 32 / n) * n;
  do root.crypto.getRandomValues(a); while (a[0] >= lim);
  return a[0] % n;
}
function deck() { // 36 карт: вместо чёрных шестёрок два джокера
  const d = ['*1', '*2'];
  for (const s of SUITS) for (let r = 6; r <= 14; r++) if (!(r === 6 && (s === 'S' || s === 'C'))) d.push(r + s);
  for (let i = d.length - 1; i > 0; i--) { const j = rnd(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}
const each = (np, f) => Array.from({ length: np }, (_, i) => f(i));
/* Этапы партии. std: козырь открывают, pick: вся колода и козырь на выбор, plus/minus: без заказа */
function plan(cfg) {
  const np = cfg.players, all = 36 / np, up = [1, 2, 3, 4, 5, 6, 7, 8], full = each(np, () => all);
  const U = ['std', up], D = ['std', [...up].reverse()], P = ['pick', full];
  const st = cfg.mode === 'nines' ? [P, P] : cfg.mode === 'short' ? [U, P] : [U, P, D, P];
  if (cfg.pm !== 'none') { const x = cfg.pm === 'one' ? [all] : full; st.push(['plus', x], ['minus', x]); }
  return { kinds: st.map(s => s[0]), sets: st.map(s => s[1]) };
}
function sortHand(h, trump) {
  const order = ['S', 'H', 'C', 'D'];
  const k = c => isJ(c) ? 1000 : (suitOf(c) === trump ? 500 : (4 - order.indexOf(suitOf(c))) * 100) + rankOf(c);
  return h.sort((a, b) => k(b) - k(a));
}

/* ---------- партия ---------- */
/* Открытая подкрутка: из 15 честно перемешанных колод берём лучшую для одного места. Видна всем за столом. */
function power(hand, kind, trump) {
  return hand.reduce((s, c) => s + (isJ(c) ? 60 : (rankOf(c) - 6) ** 2 * (kind === 'minus' ? -1 : 1) + (trump && suitOf(c) === trump ? 45 : 0)), 0);
}
function luckyDeck(seat, np, n, kind) {
  let best = null, top = -Infinity;
  for (let k = 0; k < 15; k++) {
    const d = deck(), t = kind === 'std' ? suitOf(d[np * n]) : null, p = each(np, i => power(d.slice(i * n, i * n + n), kind, t));
    const v = p[seat] - Math.max(...p.filter((_, i) => i !== seat));
    if (v > top) { top = v; best = d; }
  }
  return best;
}
function newGame(cfg, host = 0) {
  cfg = cleanCfg(cfg);
  const np = cfg.players, g = { id: Date.now().toString(36) + '-' + rnd(2 ** 31).toString(36) + rnd(2 ** 31).toString(36), end: 0, cfg, np, ...plan(cfg), set: 0, no: 0, dealer: rnd(np), totals: each(np, () => 0), rows: [], prem: [], host };
  deal(g);
  return g;
}
function deal(g) {
  const n = g.sets[g.set][g.no], np = g.np, kind = g.kind = g.kinds[g.set];
  g.lucky = g.cfg.lucky === 'host' ? g.host : g.cfg.lucky === 'random' ? rnd(np) : null;
  const d = g.lucky === null ? deck() : luckyDeck(g.lucky, np, n, kind);
  g.n = n; g.bids = each(np, () => null); g.taken = each(np, () => 0); g.trick = []; g.seen = []; g.claim = null; g.last = null; g.up = null; g.winner = null;
  g.hands = each(np, i => d.slice(i * n, i * n + n));
  g.first = (g.dealer + 1) % np; g.turn = g.first;
  g.trump = null;
  if (kind === 'pick') g.phase = 'trump';
  else if (kind !== 'std') { // плюс и минус: без козыря и без заказа
    g.phase = 'play'; g.hands.forEach(h => sortHand(h, null)); }
  else {
    g.phase = 'bid'; g.up = d[np * n]; g.trump = suitOf(g.up);
    g.hands.forEach(h => sortHand(h, g.trump));
  }
}
function forbidden(g, seat) { // последний не может уравнять сумму заказов
  if (seat !== g.dealer) return null;
  const f = g.n - g.bids.reduce((a, b) => a + (b || 0), 0);
  return f >= 0 ? f : null;
}
function ledSuit(t) { return t.length ? (isJ(t[0].card) ? t[0].suit : suitOf(t[0].card)) : null; }
function legal(hand, trick, trump) {
  if (!trick.length) return hand.slice();
  const s = ledSuit(trick), js = hand.filter(isJ), of = x => hand.filter(c => suitOf(c) === x);
  let same = of(s);
  if (same.length) {
    if (isJ(trick[0].card)) same = [same.reduce((a, b) => rankOf(a) > rankOf(b) ? a : b)];
    return js.concat(same);
  }
  const tr = trump ? of(trump) : [];
  return tr.length ? js.concat(tr) : hand.slice();
}
function winner(trick, trump, trumpBeats) {
  const best = x => trick.filter(p => suitOf(p.card) === x).sort((a, b) => rankOf(b.card) - rankOf(a.card))[0];
  const hj = trick.slice(1).filter(p => isJ(p.card) && p.mode === 'high').pop();
  if (hj) return hj.seat; // джокер, положенный позже, старше
  const l = trick[0], s = ledSuit(trick), tr = trump ? best(trump) : null;
  if (isJ(l.card) && l.mode === 'high') return trumpBeats && s !== trump && tr ? tr.seat : l.seat;
  return (tr || best(s) || l).seat;
}
function score(bid, took, n, khisht, kind) {
  if (kind === 'plus') return took ? 100 * took : -900;
  if (kind === 'minus') return took ? -100 * took : 900;
  if (bid === took) return bid === n ? 100 * n : 50 + 50 * bid;
  if (bid > 0 && took === 0) return khisht === 'cards' ? -100 * n : khisht === '500' || (khisht === 'mixed' && kind === 'pick') ? -500 : -200;
  return 10 * took;
}
/* «Забираю все»: порядок ходов, при котором все оставшиеся взятки точно мои при любых чужих картах, или null.
   Считаем только по своей руке, сыгранным картам и открытому козырю, чужие руки не подглядываем. */
function claimPlan(g, seat) {
  if (g.phase !== 'play' || g.turn !== seat || g.trick.length) return null;
  const hand = g.hands[seat], known = new Set([...hand, ...(g.seen || []), g.up]), rest = deck().filter(c => !known.has(c));
  if (rest.some(isJ)) return null; // чужой джокер может перебить всё
  const js = hand.filter(isJ), T = g.trump;
  const tryWith = names => { // names — какую масть назвать каждому джокеру
    const U = {}, plan = []; for (const s of SUITS) U[s] = rest.filter(c => suitOf(c) === s).map(rankOf).sort((a, b) => a - b);
    for (let i = 0; i < js.length; i++) {
      const s = names[i]; if (g.cfg.trumpBeats && T && s !== T && U[T].length) return null;
      plan.push({ card: js[i], mode: 'high', suit: s }); U[s].pop(); // все кладут высшую
    }
    for (const s of T ? [T, ...SUITS.filter(x => x !== T)] : SUITS)
      for (const c of hand.filter(c => suitOf(c) === s).sort((a, b) => rankOf(b) - rankOf(a))) {
        if (T && s !== T && U[T].length) return null; // могут перебить козырем
        if (U[s].length && U[s][U[s].length - 1] > rankOf(c)) return null;
        plan.push({ card: c }); U[s].shift(); // худший случай: старшие придерживают
      }
    return plan;
  };
  const opts = js.length === 2 ? SUITS.flatMap(a => SUITS.map(b => [a, b])) : js.length ? SUITS.map(a => [a]) : [[]];
  for (const o of opts) { const p = tryWith(o); if (p) return p; }
  return null;
}
function fail(m) { const e = new Error(m); e.rule = true; throw e; }
function act(g, seat, a) {
  if (!a || typeof a !== 'object') fail('Непонятный ход');
  if (seat !== g.turn || !['trump', 'bid', 'play'].includes(g.phase)) fail('Сейчас не ваш ход');
  if (a.type === 'claim') {
    if (g.phase !== 'play' || g.trick.length) fail('Забрать все можно, когда вы заходите');
    if (!claimPlan(g, seat)) fail('Пока не все взятки точно ваши');
    const cards = g.hands[seat]; g.claim = { seat, n: cards.length, cards }; g.taken[seat] += cards.length;
    g.hands = g.hands.map(() => []); g.phase = 'claim'; return;
  }
  if (a.type !== g.phase) fail('Сейчас этот ход невозможен');
  if (g.phase === 'trump') {
    if (a.suit !== null && !SUITS.includes(a.suit)) fail('Выберите козырь');
    g.trump = a.suit; g.phase = 'bid'; g.hands.forEach(h => sortHand(h, g.trump));
  } else if (g.phase === 'bid') {
    if (!Number.isInteger(a.n) || a.n < 0 || a.n > g.n) fail('Неверный заказ');
    if (a.n === forbidden(g, seat)) fail('Сумма заказов не может равняться числу карт');
    g.bids[seat] = a.n;
    if (seat === g.dealer) { g.phase = 'play'; g.turn = g.first; } else g.turn = (seat + 1) % g.np;
  } else {
    const h = g.hands[seat];
    if (!h.includes(a.card)) fail('Нет такой карты');
    if (!legal(h, g.trick, g.trump).includes(a.card)) fail('Этой картой сейчас ходить нельзя');
    const p = { seat, card: a.card };
    if (isJ(a.card)) {
      if (!['high', 'low'].includes(a.mode)) fail('Скажите, как играет джокер');
      p.mode = a.mode;
      if (!g.trick.length) { if (!SUITS.includes(a.suit)) fail('Назовите масть'); p.suit = a.suit; }
    }
    h.splice(h.indexOf(a.card), 1); g.trick.push(p); (g.seen ||= []).push(a.card);
    if (g.trick.length < g.np) g.turn = (seat + 1) % g.np;
    else { g.phase = 'trick'; g.winner = winner(g.trick, g.trump, g.cfg.trumpBeats); g.taken[g.winner]++; }
  }
}
function advance(g) { // после показа взятки или итога раздачи
  if (g.phase === 'trick') {
    g.last = g.trick; g.trick = []; g.turn = g.winner; g.winner = null; g.phase = 'play';
    if (!g.hands[0].length) endDeal(g);
  } else if (g.phase === 'claim') endDeal(g);
  else if (g.phase === 'dealEnd') {
    g.dealer = (g.dealer + 1) % g.np;
    if (++g.no >= g.sets[g.set].length) { g.no = 0; g.set++; }
    if (g.set >= g.sets.length) { g.phase = 'over'; g.end = Date.now(); } else deal(g);
  }
}
function endDeal(g) {
  const pts = g.bids.map((b, i) => score(b, g.taken[i], g.n, g.cfg.khisht, g.kind));
  g.rows.push({ set: g.set, kind: g.kind, n: g.n, bids: g.bids.slice(), taken: g.taken.slice(), pts });
  pts.forEach((p, i) => g.totals[i] += p);
  g.phase = 'dealEnd';
  if (g.kinds[g.set] !== 'plus' && g.kinds[g.set] !== 'minus' && g.no === g.sets[g.set].length - 1) {
    const pr = g.cfg.premium === 'none' ? each(g.np, () => 0) : premium(g.rows.filter(r => r.set === g.set), g.cfg.premium);
    g.prem[g.set] = pr; pr.forEach((p, i) => g.totals[i] += p);
  }
}
function premium(rows, kind) { // выполнил все заказы этапа: лучшая раздача умножается на 2
  const np = rows[0].bids.length, all = each(np, i => rows.every(r => r.bids[i] === r.taken[i]));
  const max = each(np, i => Math.max(0, ...rows.map(r => r.pts[i])));
  return all.map((ok, i) => ok ? max[i] : kind === 'punish' && all.some(Boolean) ? -max[i] : 0);
}
function view(g, seat) { // только то, что игроку положено видеть
  const my = seat >= 0 && g.turn === seat;
  return {
    id: g.id, end: g.end, cfg: g.cfg, np: g.np, sets: g.sets, kinds: g.kinds, kind: g.kind, lucky: g.lucky ?? null, set: g.set, no: g.no, n: g.n, dealer: g.dealer, first: g.first, turn: g.turn, phase: g.phase,
    trump: g.trump, up: g.up, bids: g.bids, taken: g.taken, trick: g.trick, last: g.last, winner: g.winner,
    claim: g.claim || null, canClaim: my && !!claimPlan(g, seat),
    totals: g.totals, rows: g.rows, prem: g.prem, counts: g.hands.map(h => h.length), seat,
    hand: seat < 0 ? [] : g.phase === 'trump' ? g.hands[seat].slice(0, 3) : g.hands[seat],
    legal: my && g.phase === 'play' ? legal(g.hands[seat], g.trick, g.trump) : [],
    forbidden: my && g.phase === 'bid' ? forbidden(g, seat) : null
  };
}

/* ---------- история и статистика ---------- */
const record = (g, seats) => ({ id: g.id, t: g.end, np: g.np, sets: g.sets, kinds: g.kinds, rows: g.rows, prem: g.prem, totals: g.totals, names: seats.map(s => s.name), bots: seats.map(s => !!s.bot), rigged: (g.cfg.lucky || 'none') !== 'none' });
function stats(games) { // по каждому живому игроку; имя — ключ, чтобы телефон и компьютер считались вместе
  const P = new Map();
  for (const r of games) if (!r.rigged) r.names.forEach((name, i) => {
    if (r.bots[i]) return;
    const k = name.trim().toLowerCase();
    if (!P.has(k)) P.set(k, { name, me: false, games: 0, wins: 0, sum: 0, best: -Infinity, bids: 0, made: 0, zero: 0, prem: 0 });
    const p = P.get(k), pts = r.totals[i];
    p.games++; p.sum += pts; p.best = Math.max(p.best, pts); p.wins += pts === Math.max(...r.totals); p.me ||= r.me === i;
    for (const x of r.rows) if (x.bids[i] !== null) { p.bids++; p.made += x.bids[i] === x.taken[i]; p.zero += x.bids[i] > 0 && x.taken[i] === 0; }
    p.prem += r.prem.filter(x => x && x[i] > 0).length;
  });
  return [...P.values()].map(p => ({ ...p, avg: Math.round(p.sum / p.games) })).sort((a, b) => b.wins - a.wins || b.avg - a.avg);
}

/* ---------- бот: видит только свои карты ---------- */
function bot(g, seat) {
  const h = g.hands[seat];
  if (g.phase === 'trump') {
    const v = {}; h.slice(0, 3).forEach(c => { if (!isJ(c)) v[suitOf(c)] = (v[suitOf(c)] || 0) + 6 + rankOf(c); });
    const s = Object.keys(v).sort((a, b) => v[b] - v[a])[0];
    return { type: 'trump', suit: s || null };
  }
  if (g.phase === 'bid') {
    let e = 0;
    for (const c of h) {
      const r = rankOf(c);
      if (isJ(c)) e += 1;
      else if (suitOf(c) === g.trump) e += r >= 14 ? .95 : r === 13 ? .8 : r === 12 ? .62 : r === 11 ? .48 : .33;
      else e += r === 14 ? .65 : r === 13 ? .38 : r === 12 ? .15 : 0;
    }
    e *= 1 + .1 * (4 - g.np); // меньше соперников, легче взять
    if (g.n > 9) e += (g.n - 11) / g.np;
    let b = Math.max(0, Math.min(g.n, Math.round(e)));
    if (b === forbidden(g, seat)) b = b < g.n && (e > b || b === 0) ? b + 1 : b - 1;
    return { type: 'bid', n: b };
  }
  if (h.length > 1 && (g.kind === 'plus' || (g.kind !== 'minus' && g.bids[seat] - g.taken[seat] === h.length)) && claimPlan(g, seat)) return { type: 'claim' };
  const need = g.kind === 'plus' ? h.length : g.kind === 'minus' ? 0 : g.bids[seat] - g.taken[seat], L = legal(h, g.trick, g.trump);
  const w = c => rankOf(c) + (suitOf(c) === g.trump ? 20 : 0);
  const plain = L.filter(c => !isJ(c)).sort((a, b) => w(a) - w(b)), jk = L.find(isJ);
  const cnt = s => h.filter(c => suitOf(c) === s).length;
  const longS = SUITS.slice().sort((a, b) => cnt(b) - cnt(a))[0], shortS = SUITS.slice().sort((a, b) => cnt(a) - cnt(b))[0];
  const play = c => ({ type: 'play', card: c });
  if (!g.trick.length) {
    if (need > 0) {
      const ace = plain.find(c => rankOf(c) === 14 && suitOf(c) !== g.trump);
      if (ace) return play(ace);
      if (jk && (need >= h.length - 1 || !plain.length)) return { type: 'play', card: jk, mode: 'high', suit: g.trump || longS };
      return play(plain[plain.length - 1] || jk);
    }
    if (plain.length) return play(plain[0]);
    return { type: 'play', card: jk, mode: 'low', suit: shortS };
  }
  const wins = c => winner(g.trick.concat({ seat, card: c, mode: 'high' }), g.trump, g.cfg.trumpBeats) === seat;
  const W = plain.filter(wins), X = plain.filter(c => !wins(c)), lastSeat = g.trick.length === g.np - 1;
  if (need > 0) {
    if (W.length && (lastSeat || !jk || w(W[W.length - 1]) >= 14)) return play(lastSeat ? W[0] : W[W.length - 1]);
    if (jk && (need >= h.filter(isJ).length + 1 || h.length <= need + 1 || !plain.length)) return { type: 'play', card: jk, mode: 'high' };
    return play(X[0] || W[0]);
  }
  if (X.length) return play(X[X.length - 1]);
  if (jk) return { type: 'play', card: jk, mode: 'low' };
  return play(W[0]);
}

/* ---------- стол: места, таймеры ---------- */
const BOTS = ['Гиви', 'Нино', 'Вахо', 'Тамуна'];
class Table {
  constructor(cfg, onChange, opt) {
    this.cfg = cleanCfg(cfg); this.onChange = onChange; this.g = null; this.timer = null;
    this.seats = each(this.cfg.players, () => null); this.ready = [];
    this.t = Object.assign({ bot: 900, trick: 1500, deal: 45000, away: 30000 }, opt);
  }
  start() {
    this.seats.forEach((s, i) => { if (!s) this.seats[i] = this.newBot(); });
    this.g = newGame(this.cfg, Math.max(0, this.seats.findIndex(s => !s.bot))); this.ready = []; this.changed();
  }
  newBot() {
    const used = this.seats.filter(Boolean).map(s => s.name);
    return { name: BOTS.find(b => !used.includes(b)), bot: true, online: true };
  }
  act(seat, a) {
    if (!this.g) fail('Игра ещё не началась');
    if (a && a.type === 'ready') { if (this.g.phase === 'dealEnd' && !this.ready.includes(seat)) { this.ready.push(seat); this.changed(); } return; }
    act(this.g, seat, a); this.changed();
  }
  humans() { return this.seats.filter(s => s && !s.bot && s.online).length; }
  changed() {
    clearTimeout(this.timer); this.timer = null;
    const g = this.g;
    if (g && g.phase === 'dealEnd' && this.humans() && this.seats.every((s, i) => s.bot || !s.online || this.ready.includes(i))) { advance(g); this.ready = []; }
    this.onChange(this);
    if (!g || g.phase === 'over' || !this.humans()) return;
    const later = (ms, f) => { this.timer = setTimeout(() => { f(); this.changed(); }, ms); };
    if (g.phase === 'trick') later(this.t.trick, () => advance(g));
    else if (g.phase === 'claim') later(this.t.trick * 2, () => advance(g));
    else if (g.phase === 'dealEnd') later(this.t.deal, () => { advance(g); this.ready = []; });
    else {
      const seat = g.turn, s = this.seats[seat];
      // ушедшего ждём один раз, дальше бот ходит за него без задержки, пока он не вернётся
      if (s.bot || !s.online) later(s.bot ? this.t.bot : s.slow ? this.t.bot * 1.5 : this.t.away, () => { s.slow = !s.bot; act(g, seat, bot(g, seat)); });
    }
  }
  stop() { clearTimeout(this.timer); this.timer = null; }
  viewFor(seat) {
    return { seat, cfg: this.cfg, ready: this.ready, seats: this.seats.map(s => s && { name: s.name, bot: !!s.bot, online: !!s.online, v: s.v || 0, vid: s.vid || null }), g: this.g && view(this.g, seat) };
  }
}
const api = { SUITS, DEFAULTS, cleanCfg, deck, legal, winner, score, premium, newGame, claimPlan, record, stats, act, advance, view, bot, forbidden, isJ, suitOf, rankOf, Table };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Joker = api;
})(globalThis);
