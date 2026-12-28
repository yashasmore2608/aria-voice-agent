// Orders, settings and call history. SQLite file on a laptop, Turso when deployed:
// the libSQL client speaks to both, so there is only one code path.
import { mkdirSync } from 'node:fs';
import { createClient, type Row } from '@libsql/client';
import { config } from './config.ts';
import { SEED_ORDERS } from './brand.ts';
import type { CallDetail, CallListItem, Order } from '../shared/types.ts';

if (config.databaseUrl.startsWith('file:data/')) mkdirSync('data', { recursive: true });
const db = createClient({ url: config.databaseUrl, authToken: config.databaseToken });

export async function initDb() {
  await db.batch([
    `CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, customer TEXT, phone_last4 TEXT, item TEXT, value INTEGER,
      payment TEXT, status TEXT, notes TEXT, delivered_days_ago INTEGER)`,
    `CREATE TABLE IF NOT EXISTS calls (
      n INTEGER PRIMARY KEY AUTOINCREMENT, started_at INTEGER, ended_at INTEGER,
      end_reason TEXT, record TEXT, score TEXT, handoff TEXT, transcript TEXT)`,
    `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`,
  ], 'write');
  const { rows } = await db.execute('SELECT COUNT(*) AS n FROM orders');
  if (Number(rows[0].n) === 0) await resetOrders();
}

// ---- Orders ----

const toOrder = (r: Row) => ({ ...r }) as unknown as Order;

export async function listOrders(): Promise<Order[]> {
  return (await db.execute('SELECT * FROM orders ORDER BY id')).rows.map(toOrder);
}

export async function findOrder(id: string): Promise<Order | null> {
  const { rows } = await db.execute({ sql: 'SELECT * FROM orders WHERE id = ?', args: [id] });
  return rows[0] ? toOrder(rows[0]) : null;
}

/**
 * The status check and the update are one statement, so an order that ships
 * between "can I cancel?" and "yes" is still refused. Returns false if refused.
 */
export async function cancelIfProcessing(id: string): Promise<boolean> {
  const result = await db.execute({
    sql: `UPDATE orders SET status = 'Cancelled', notes = 'Cancelled by customer on a call with Aria.'
          WHERE id = ? AND status = 'Processing'`,
    args: [id],
  });
  return result.rowsAffected === 1;
}

export async function resetOrders() {
  await db.batch([
    'DELETE FROM orders',
    ...SEED_ORDERS.map((o) => ({
      sql: 'INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      args: [o.id, o.customer, o.phone_last4, o.item, o.value, o.payment, o.status, o.notes, o.delivered_days_ago],
    })),
  ], 'write');
}

// ---- Calls ----

const callId = (n: unknown) => `CALL-${String(n).padStart(4, '0')}`;
const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : null);

export async function createCall(startedAt: number): Promise<string> {
  const { rows } = await db.execute({
    sql: `INSERT INTO calls (started_at, transcript) VALUES (?, '[]') RETURNING n`,
    args: [startedAt],
  });
  return callId(rows[0].n);
}

export async function saveCall(call: CallDetail) {
  await db.execute({
    sql: `UPDATE calls SET ended_at = ?, end_reason = ?, record = ?, score = ?, handoff = ?, transcript = ? WHERE n = ?`,
    args: [
      call.ended_at, call.end_reason,
      call.record && JSON.stringify(call.record), call.score && JSON.stringify(call.score),
      call.handoff && JSON.stringify(call.handoff), JSON.stringify(call.transcript),
      Number(call.id.replace('CALL-', '')),
    ],
  });
}

/** Calls cut off by a server restart have no end time and are left out. */
export async function listCalls(): Promise<CallListItem[]> {
  const { rows } = await db.execute(
    'SELECT n, started_at, ended_at, record, score FROM calls WHERE ended_at IS NOT NULL ORDER BY n DESC LIMIT 100');
  return rows.map((r) => ({
    id: callId(r.n),
    started_at: Number(r.started_at),
    ended_at: Number(r.ended_at),
    record: parse(r.record),
    score: parse(r.score)?.total ?? null,
  }));
}

export async function getCall(id: string): Promise<CallDetail | null> {
  const { rows } = await db.execute({ sql: 'SELECT * FROM calls WHERE n = ?', args: [Number(id.replace('CALL-', '')) || 0] });
  const r = rows[0];
  if (!r) return null;
  return {
    id: callId(r.n),
    started_at: Number(r.started_at),
    ended_at: r.ended_at === null ? null : Number(r.ended_at),
    end_reason: r.end_reason as string | null,
    record: parse(r.record),
    score: parse(r.score),
    handoff: parse(r.handoff),
    transcript: parse(r.transcript) ?? [],
  };
}

// ---- Settings ----

export async function readSetting(key: string): Promise<string | null> {
  const { rows } = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: [key] });
  return rows[0] ? String(rows[0].value) : null;
}

export async function writeSetting(key: string, value: string) {
  await db.execute({
    sql: 'INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    args: [key, value],
  });
}
