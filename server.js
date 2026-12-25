'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');
const J = require('./public/joker.js'), store = require('./store.js');

const PORT = process.env.PORT || 3000, MAX_ROOMS = 500, IDLE = 3 * 3600e3;
const FILES = { '/': ['index.html', 'text/html'], '/joker.js': ['joker.js', 'text/javascript'], '/voice.js': ['voice.js', 'text/javascript'] };
const server = http.createServer((req, res) => {
  const p = req.url.split('?')[0];
  if (p === '/health') return res.end('ok');
  if (p === '/history' && req.method === 'POST') return history(req, res);
  const f = FILES[p];
  if (!f) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': f[1] + '; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(path.join(__dirname, 'public', f[0])).pipe(res);
});

function history(req, res) {
  let body = '';
  const reply = (code, x) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(x)); };
  req.on('data', d => { body += d; if (body.length > 500) { reply(413, {}); req.destroy(); } });
  req.on('end', async () => {
    let token; try { token = JSON.parse(body).token; } catch {}
    if (typeof token !== 'string' || token.length < 16 || token.length > 80) return reply(400, {});
    try { reply(store.wrong ? 503 : 200, { db: store.enabled, games: await store.history(token) }); } catch (e) { console.error('История:', e.message); reply(503, {}); }
  });
}

const rooms = new Map(); // код -> { code, table, socks:[4], used }
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode() { let c; do c = Array.from({ length: 5 }, () => ABC[crypto.randomInt(ABC.length)]).join(''); while (rooms.has(c)); return c; }
const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
const cleanName = n => String(n || '').replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e]/g, '').trim().slice(0, 16) || 'Игрок';

function broadcast(room) {
  const g = room.table.g;
  if (g && g.phase === 'over' && room.saved !== g.id) { room.saved = g.id; store.save(J.record(g, room.table.seats), room.table.seats.map(s => s.bot ? null : s.token)); }
  const host = room.table.seats.findIndex(s => s && !s.bot);
  room.socks.forEach((ws, i) => send(ws, { t: 'state', code: room.code, host, ...room.table.viewFor(i) }));
}
function sit(ws, room, seat) {
  const old = room.socks[seat];
  if (old && old !== ws) { old.room = null; send(old, { t: 'gone', msg: 'Вы открыли игру в другом окне' }); old.close(); }
  room.socks[seat] = ws; ws.room = room; ws.seat = seat; ws.hears = new Set();
  Object.assign(room.table.seats[seat], { v: 0, vid: ws.vid = crypto.randomBytes(6).toString('hex') }); room.used = Date.now();
  room.table.seats[seat].online = true; room.table.seats[seat].slow = false; room.table.changed();
}
function detach(ws, forever) {
  const { room, seat } = ws; ws.room = null;
  if (!room || room.socks[seat] !== ws) return;
  const t = room.table; room.socks[seat] = null; room.used = Date.now();
  if (forever) t.seats[seat] = t.g ? t.newBot() : null; // место можно занять по ссылке
  else Object.assign(t.seats[seat], { online: false, v: 0, vid: null });
  if (!t.seats.some(s => s && !s.bot)) { t.stop(); rooms.delete(room.code); return; }
  t.changed();
}
function setCfg(room, cfg) { // число мест меняется вместе с настройкой
  const t = room.table, n = cfg.players;
  if (n !== t.seats.length) {
    const busy = t.seats.map((s, i) => [s, room.socks[i]]).filter(x => x[0]);
    if (busy.length > n) { t.changed(); throw Object.assign(new Error('За столом уже больше игроков'), { rule: true }); }
    while (busy.length < n) busy.push([null, null]);
    t.seats = busy.map(x => x[0]); room.socks = busy.map(x => x[1]);
    room.socks.forEach((s, i) => { if (s) s.seat = i; });
  }
  t.cfg = cfg; t.changed();
}
/* голос: сервер знакомит телефоны и, если напрямую не вышло, пересылает звук */
const byVid = (room, vid) => room.socks.find(s => s && s.vid === vid);
const listeners = ws => ws.room.socks.filter(s => s && s !== ws && s.hears.has(ws.vid));
function voice(ws, m) {
  const room = ws.room, me = room.table.seats[ws.seat];
  if (m.t === 'voice') { me.v = [0, 1, 2].includes(m.v) ? m.v : 0; if (!me.v) ws.hears.clear(); return broadcast(room); }
  if (!me.v) return;
  if (m.t === 'talk') return room.socks.forEach(s => s && s !== ws && send(s, { t: 'talk', vid: ws.vid, on: m.on === true }));
  const to = byVid(room, m.t === 'sig' ? m.to : m.from);
  if (!to || to === ws || !room.table.seats[to.seat].v) return;
  if (m.t === 'sig') send(to, { t: 'sig', from: ws.vid, d: m.d });
  else { ws.hears.add(to.vid); send(to, { t: 'heard', n: listeners(to).length }); }
}
function audio(ws, data) {
  if (!ws.room || !ws.room.table.seats[ws.seat].v || data.length > 1200 || ws.frames-- <= 0) return;
  const out = Buffer.concat([Buffer.from([ws.seat]), data]);
  listeners(ws).forEach(s => { if (s.readyState === 1 && s.bufferedAmount < 48000) s.send(out); });
}
function handle(ws, m) {
  if (m.t === 'ping') return send(ws, { t: 'pong' });
  if (m.t === 'create' || m.t === 'join') {
    const token = String(m.token || '');
    if (token.length < 16 || token.length > 80) throw Object.assign(new Error('Обновите страницу'), { rule: true });
    if (ws.room) detach(ws, false);
    let room;
    if (m.t === 'create') {
      if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'gone', msg: 'Слишком много столов, попробуйте позже' });
      room = { code: newCode(), socks: [], used: Date.now() };
      room.table = new J.Table(m.cfg, () => broadcast(room));
      room.socks = room.table.seats.map(() => null);
      rooms.set(room.code, room);
    } else {
      room = rooms.get(String(m.code || '').toUpperCase());
      if (!room) return send(ws, { t: 'gone', msg: 'Такого стола нет. Возможно, игра уже закончилась' });
    }
    const S = room.table.seats;
    let seat = S.findIndex(s => s && s.token === token);
    if (seat < 0) {
      seat = S.findIndex(s => !s); if (seat < 0) seat = S.findIndex(s => s.bot);
      if (seat < 0) return send(ws, { t: 'gone', msg: 'За этим столом нет свободных мест' });
      let name = cleanName(m.name), base = name.slice(0, 14), k = 2;
      while (S.some((s, i) => s && i !== seat && s.name === name)) name = base + ' ' + k++;
      S[seat] = { name, token, bot: false, online: true };
    }
    return sit(ws, room, seat);
  }
  const room = ws.room; if (!room) return;
  room.used = Date.now();
  const t = room.table, host = t.seats.findIndex(s => s && !s.bot);
  if (['voice', 'sig', 'talk', 'relay'].includes(m.t)) voice(ws, m);
  else if (m.t === 'act') t.act(ws.seat, m.a);
  else if (m.t === 'leave') detach(ws, true);
  else if (m.t === 'cfg' && ws.seat === host && !t.g) setCfg(room, J.cleanCfg(m.cfg));
  else if (m.t === 'start' && ws.seat === host && (!t.g || t.g.phase === 'over')) t.start();
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 24576 });
wss.on('connection', ws => {
  ws.alive = true; ws.budget = 150; ws.frames = 150;
  ws.on('pong', () => ws.alive = true);
  ws.on('error', () => {});
  ws.on('close', () => detach(ws, false));
  ws.on('message', (raw, isBinary) => {
    if (isBinary) return audio(ws, raw);
    if (ws.budget-- <= 0) return ws.terminate(); // клиент переподключится и получит свежее состояние
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    try { handle(ws, m); } catch (e) { if (!e.rule) console.error(e); send(ws, { t: 'err', msg: e.rule ? e.message : 'Ошибка сервера' }); }
  });
});
setInterval(() => wss.clients.forEach(ws => { ws.budget = 150; ws.frames = 150; }), 5000).unref();
setInterval(() => wss.clients.forEach(ws => { if (!ws.alive) return ws.terminate(); ws.alive = false; ws.ping(); }), 20000).unref();
setInterval(() => rooms.forEach(r => { if (Date.now() - r.used > IDLE) { r.table.stop(); r.socks.forEach(s => s && s.close()); rooms.delete(r.code); } }), 60000).unref();
server.listen(PORT, () => console.log('Джокер запущен: http://localhost:' + PORT));
