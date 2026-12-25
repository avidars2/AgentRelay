// What the message store reads. Settled deliveries are never deleted, so a statement
// that is about waiting ones must not read them all.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openStore } from "../src/dashboard/messages/store.js";

test("no statement about waiting deliveries reads every delivery or every message", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const asked: string[] = [];
  const prepare = db.prepare.bind(db);
  db.prepare = (sql: string) => { asked.push(sql); return prepare(sql); };
  openStore(db);
  const waiting = asked.filter(sql => /'queued'|'sent'/.test(sql) && !/^\s*INSERT/.test(sql));
  assert.ok(waiting.length > 12, `${waiting.length} statements`);
  const scans = waiting.flatMap(sql => prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map(row => String(row.detail))
    .filter(detail => /^SCAN (?!json_each)/.test(detail) && !/USING INDEX dash_deliveries_open/.test(detail)).map(detail => `${detail}: ${sql}`));
  assert.deepEqual(scans, []);
});
