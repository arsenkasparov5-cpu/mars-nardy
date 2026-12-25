'use strict';
// История партий. С DATABASE_URL — в Postgres; без неё сервер ничего не хранит, а каждый телефон помнит свои партии сам.
const crypto = require('crypto');
const uid = token => crypto.createHash('sha256').update('joker:' + token).digest('hex').slice(0, 32);
// Neon предлагает скопировать и команду psql '...', поэтому берём из строки только сам адрес
const raw = process.env.DATABASE_URL || '', URL = (raw.match(/postgres(?:ql)?:\/\/[^\s'"]+/) || [])[0];
if (raw && !URL) console.error('DATABASE_URL не похож на адрес базы, история хранится только на телефонах');
let pool = null, ready = null;
if (URL) {
  const { Pool } = require('pg');
  pool = new Pool({ connectionString: URL, max: 3, connectionTimeoutMillis: 15000 });
  pool.on('error', e => console.error('База данных:', e.message));
}
function init() { // повторяем, если база ещё не проснулась
  return ready ||= pool.query(`CREATE TABLE IF NOT EXISTS joker_games (id text PRIMARY KEY, ended timestamptz NOT NULL, uids text[] NOT NULL, data jsonb NOT NULL);
    CREATE INDEX IF NOT EXISTS joker_games_uids ON joker_games USING gin (uids)`).catch(e => { ready = null; throw e; });
}
async function save(rec, tokens, tries = 5) { // tokens[i] — игрок на месте i или null для бота
  if (!pool) return;
  try {
    await init();
    await pool.query('INSERT INTO joker_games (id, ended, uids, data) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
      [rec.id, new Date(rec.t), tokens.map(t => t ? uid(t) : ''), JSON.stringify(rec)]);
  } catch (e) {
    console.error('Не удалось сохранить партию:', e.message);
    if (tries > 1) setTimeout(() => save(rec, tokens, tries - 1), 10000).unref();
  }
}
async function history(token) { // только партии, где этот игрок сидел за столом
  if (!pool) return [];
  await init();
  const id = uid(token), r = await pool.query('SELECT uids, data FROM joker_games WHERE uids @> ARRAY[$1] ORDER BY ended DESC LIMIT 300', [id]);
  return r.rows.map(x => ({ ...x.data, me: x.uids.indexOf(id) }));
}
module.exports = { save, history, enabled: !!pool, wrong: !!raw && !URL, close: () => pool && pool.end() };
