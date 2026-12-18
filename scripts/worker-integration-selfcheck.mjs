/**
 * Local Worker integration self-check (no external services).
 * Uses node:sqlite as a D1-compatible shim and stubs Queue/fetch/AI.
 * Run: node --experimental-strip-types scripts/worker-integration-selfcheck.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
let DatabaseSync;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  console.error("worker-integration self-check: node:sqlite not available (requires Node >= 22). Skipping.");
  process.exit(0);
}
import { execFileSync } from "node:child_process";
import { timingSafeEqual as nodeTimingSafeEqual } from "node:crypto";

// Workers runtime exposes crypto.subtle.timingSafeEqual; Node does not.
if (!globalThis.crypto?.subtle?.timingSafeEqual) {
  globalThis.crypto.subtle.timingSafeEqual = (a, b) => nodeTimingSafeEqual(Buffer.from(a), Buffer.from(b));
}

const ROOT = path.resolve(import.meta.dirname, "..");
const MIGRATIONS = fs.readdirSync(path.join(ROOT, "migrations")).filter((f) => f.endsWith(".sql")).sort();

function makeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  return {
    prepare(sql) {
      let params = [];
      const s = {
        bind(...args) { params = args; return s; },
        run() {
          const info = db.prepare(sql).run(...params);
          return { success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) }, results: [] };
        },
        all() { return { success: true, meta: { changes: 0 }, results: db.prepare(sql).all(...params) }; },
        first() { return db.prepare(sql).get(...params) ?? null; },
        raw() { return db.prepare(sql).all(...params).map((r) => Object.values(r)); },
      };
      return s;
    },
    async batch(stmts) {
      // Execute synchronously to avoid interleaving in single-threaded tests.
      db.exec("BEGIN");
      try { const out = []; for (const st of stmts) out.push(await st.run()); db.exec("COMMIT"); return out; }
      catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
    },
    _db: db,
  };
}

function applyMigrations(db, upTo) {
  const files = upTo ? MIGRATIONS.filter((f) => f <= upTo) : MIGRATIONS;
  for (const f of files) db._db.exec(fs.readFileSync(path.join(ROOT, "migrations", f), "utf8"));
}
function cleanData(db) {
  db._db.exec("DELETE FROM dispatch_outbox; DELETE FROM scheduler_executions; DELETE FROM scheduler_locks; DELETE FROM daily_usage; DELETE FROM published_items; DELETE FROM schedulers;");
}
function makeEnv(db, { sendImpl } = {}) {
  const sends = [];
  return {
    DB: db, AI: { run: async () => ({ response: "ok" }) },
    JOB_QUEUE: { send: async (msg) => { if (sendImpl) return sendImpl(msg, sends); sends.push(msg); } },
    DEFAULT_TIMEZONE: "UTC", DEFAULT_AI_MODEL: "@cf/test", MAX_AI_RUNS_PER_DAY: "100",
    MAX_JOBS_PER_DISPATCH: "10", AI_OUTPUT_TOKEN_LIMIT: "256", MANUAL_RUN_TOKEN: "test-token", GITHUB_PAT: "ghp_test",
    _sends: sends,
  };
}
async function bundleWorker() {
  const esbuild = path.join(ROOT, "node_modules/@esbuild/linux-x64/bin/esbuild");
  const out = "/tmp/worker-selfcheck.mjs";
  execFileSync(esbuild, ["src/index.ts", "--bundle", "--format=esm", "--platform=neutral", "--outfile="+out, "--log-level=warning"], { cwd: ROOT, stdio: "inherit" });
  return (await import(out + "?t=" + Date.now())).default;
}
function scheduledController() { const waits = []; return { cron:"*/5 * * * *", scheduledTime:Date.now(), noRetry(){}, waitUntil(p){ waits.push(p); }, _waits: waits }; }
function message(body, attempts=1) { const acks=[], retries=[]; return { body, attempts, ack(){acks.push(1);}, retry(){retries.push(1);}, _acks:acks, _retries:retries }; }
function req(url, { method="GET", body, token="test-token" } = {}) {
  const headers = { "content-type": "application/json" }; if (token) headers.authorization = `Bearer ${token}`;
  return new Request(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
}
function fakeFetch(handler) { const real = globalThis.fetch; globalThis.fetch = handler; return () => { globalThis.fetch = real; }; }
function makeScheduler(db, { id="job-1", name="Job 1", cron="*/5 * * * *", next_run_at, enabled=1, job_type="http_check", priority=100, input_json="{}" }) {
  db._db.prepare(`INSERT OR REPLACE INTO schedulers (id,name,enabled,job_type,cron_expression,timezone,prompt,input_json,priority,next_run_at,updated_at)
    VALUES (?,?,?,?,?,?, 'prompt', ?, ?, ?, CURRENT_TIMESTAMP)`).run(id,name,enabled,job_type,cron,"UTC",input_json,priority,next_run_at);
}
function dueNowMsAgo(ms=60_000) { return new Date(Math.floor((Date.now() - ms) / 60000) * 60000).toISOString(); }

// ---- schema/migration checks ----
{
  const db = makeD1();
  applyMigrations(db);
  const tables = db._db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
  for (const t of ["schedulers", "scheduler_executions", "daily_usage", "dispatch_outbox", "published_items"]) assert.ok(tables.includes(t), `missing ${t}`);
  cleanData(db);
  makeScheduler(db, { next_run_at: "2099-01-01T00:00:00.000Z" });
  db._db.exec("INSERT INTO scheduler_executions (id,scheduler_id,scheduled_for,started_at,status,attempt) VALUES ('e1','job-1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z','succeeded',1)");
  assert.equal(db._db.prepare("SELECT status FROM scheduler_executions WHERE id='e1'").get().status, "succeeded");
  db._db.close();
}
{
  const db = makeD1();
  applyMigrations(db, "0024_schedule_2x_daily.sql");
  db._db.exec("INSERT INTO schedulers (id,name,enabled,job_type,cron_expression,timezone,prompt,next_run_at) VALUES ('s1','t',1,'http_check','*/5 * * * *','UTC','p','2026-01-01T00:00:00.000Z')");
  db._db.exec("INSERT INTO scheduler_executions (id,scheduler_id,scheduled_for,started_at,status,attempt) VALUES ('e-old','s1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z','queued',1)");
  db._db.exec(fs.readFileSync(path.join(ROOT, "migrations", "0025_dispatch_outbox.sql"), "utf8"));
  assert.equal(db._db.prepare("SELECT status FROM scheduler_executions WHERE id='e-old'").get().status, "queued");
  assert.equal(db._db.prepare("SELECT COUNT(*) AS c FROM dispatch_outbox").get().c, 0);
  db._db.close();
}

const worker = await bundleWorker();

// ---- normal dispatch: creates outbox + sends + advances schedule ----
{
  const db = makeD1(); applyMigrations(db); cleanData(db);
  const due = dueNowMsAgo(60_000);
  makeScheduler(db, { next_run_at: due });
  const env = makeEnv(db);
  const ctrl = scheduledController();
  await worker.scheduled(ctrl, env, { waitUntil: ctrl.waitUntil.bind(ctrl) }); await Promise.all(ctrl._waits);
  const exec = db._db.prepare("SELECT * FROM scheduler_executions").all();
  assert.equal(exec.length, 1);
  assert.equal(exec[0].status, "queued");
  assert.equal(exec[0].scheduled_for, due);
  const outbox = db._db.prepare("SELECT * FROM dispatch_outbox").all();
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].status, "sent");
  assert.equal(outbox[0].execution_id, exec[0].id);
  const sched = db._db.prepare("SELECT next_run_at, last_run_at FROM schedulers WHERE id='job-1'").get();
  assert.equal(sched.last_run_at, due);
  assert.notEqual(sched.next_run_at, due);
  assert.equal(env._sends.length, 1);
  assert.equal(env._sends[0].executionId, exec[0].id);
  db._db.close();
}

// ---- queue send failure: execution+outbox persist, schedule advanced, outbox retries ----
{
  const db = makeD1(); applyMigrations(db); cleanData(db);
  const due = dueNowMsAgo(60_000);
  makeScheduler(db, { next_run_at: due });
  let sendCalls = 0;
  const env = makeEnv(db, { sendImpl: async () => { sendCalls++; throw new Error("queue down"); } });
  const ctrl = scheduledController();
  await worker.scheduled(ctrl, env, { waitUntil: ctrl.waitUntil.bind(ctrl) }); await Promise.all(ctrl._waits);
  const exec = db._db.prepare("SELECT * FROM scheduler_executions").all();
  assert.equal(exec.length, 1);
  assert.equal(exec[0].status, "queued");
  const outbox = db._db.prepare("SELECT * FROM dispatch_outbox").all();
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].status, "pending");
  assert.ok(outbox[0].attempts >= 1);
  assert.match(outbox[0].last_error, /queue down/);
  const sched = db._db.prepare("SELECT next_run_at FROM schedulers WHERE id='job-1'").get();
  assert.notEqual(sched.next_run_at, due);
  // next tick retries same execution id
  sendCalls = 0;
  env.JOB_QUEUE.send = async (msg) => { sendCalls++; env._sends.push(msg); };
  const ctrl2 = scheduledController();
  await worker.scheduled(ctrl2, env, { waitUntil: ctrl2.waitUntil.bind(ctrl2) }); await Promise.all(ctrl2._waits);
  assert.equal(sendCalls, 1);
  assert.equal(db._db.prepare("SELECT status FROM dispatch_outbox").get().status, "sent");
  assert.equal(db._db.prepare("SELECT COUNT(*) AS c FROM scheduler_executions").get().c, 1);
  db._db.close();
}

// ---- interruption after insert/before send recovered by pending outbox ----
{
  const db = makeD1(); applyMigrations(db); cleanData(db);
  const due = dueNowMsAgo(60_000);
  makeScheduler(db, { next_run_at: new Date(Date.now() + 5*60_000).toISOString() }); // not due
  db._db.exec(`INSERT INTO scheduler_executions (id,scheduler_id,scheduled_for,started_at,status,attempt) VALUES ('e-int','job-1','${due}','${due}','queued',1)`);
  db._db.exec(`INSERT INTO dispatch_outbox (execution_id,scheduler_id,scheduled_for,status,attempts,created_at,updated_at) VALUES ('e-int','job-1','${due}','pending',0,'${due}','${due}')`);
  db._db.exec(`UPDATE schedulers SET last_run_at='${due}' WHERE id='job-1'`);
  const env = makeEnv(db);
  const ctrl = scheduledController();
  await worker.scheduled(ctrl, env, { waitUntil: ctrl.waitUntil.bind(ctrl) }); await Promise.all(ctrl._waits);
  assert.equal(db._db.prepare("SELECT status FROM dispatch_outbox WHERE execution_id='e-int'").get().status, "sent");
  assert.equal(env._sends.length, 1);
  assert.equal(env._sends[0].executionId, "e-int");
  assert.equal(db._db.prepare("SELECT COUNT(*) AS c FROM scheduler_executions").get().c, 1);
  db._db.close();
}

// ---- overlapping ticks: no duplicate execution rows ----
{
  const db = makeD1(); applyMigrations(db); cleanData(db);
  const due = dueNowMsAgo(60_000);
  makeScheduler(db, { next_run_at: due });
  const env = makeEnv(db);
  // Run ticks sequentially (node:sqlite shim is single-threaded); the guard must still prevent duplicates.
  const c1 = scheduledController();
  await worker.scheduled(c1, env, { waitUntil: c1.waitUntil.bind(c1) }); await Promise.all(c1._waits);
  const c2 = scheduledController();
  await worker.scheduled(c2, env, { waitUntil: c2.waitUntil.bind(c2) }); await Promise.all(c2._waits);
  assert.equal(db._db.prepare("SELECT COUNT(*) AS c FROM scheduler_executions").get().c, 1);
  assert.equal(db._db.prepare("SELECT COUNT(*) AS c FROM dispatch_outbox").get().c, 1);
  assert.equal(env._sends.length, 1);
  db._db.close();
}

// ---- 15-minute overdue boundary ----
{
  const db = makeD1(); applyMigrations(db); cleanData(db);
  const oldDue = new Date(Date.now() - 16 * 60 * 1000).toISOString();
  const recentDue = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  makeScheduler(db, { id:"old", next_run_at: oldDue });
  makeScheduler(db, { id:"recent", next_run_at: recentDue, priority: 200 });
  const env = makeEnv(db);
  const ctrl = scheduledController();
  await worker.scheduled(ctrl, env, { waitUntil: ctrl.waitUntil.bind(ctrl) }); await Promise.all(ctrl._waits);
  const execs = db._db.prepare("SELECT scheduler_id, status FROM scheduler_executions ORDER BY scheduler_id").all();
  assert.deepEqual(JSON.parse(JSON.stringify(execs)), [{ scheduler_id: "recent", status: "queued" }]);
  assert.notEqual(db._db.prepare("SELECT next_run_at FROM schedulers WHERE id='old'").get().next_run_at, oldDue);
  db._db.close();
}

// ---- disabled scheduler not dispatched ----
{
  const db = makeD1(); applyMigrations(db); cleanData(db);
  makeScheduler(db, { next_run_at: dueNowMsAgo(60_000), enabled: 0 });
  const env = makeEnv(db);
  const ctrl = scheduledController();
  await worker.scheduled(ctrl, env, { waitUntil: ctrl.waitUntil.bind(ctrl) }); await Promise.all(ctrl._waits);
  assert.equal(db._db.prepare("SELECT COUNT(*) AS c FROM scheduler_executions").get().c, 0);
  assert.equal(env._sends.length, 0);
  db._db.close();
}

// ---- manual routes out of catch-up path; preserve response shapes ----
{
  const db = makeD1(); applyMigrations(db); cleanData(db);
  makeScheduler(db, { id:"s1", name:"S1", next_run_at: "2099-01-01T00:00:00.000Z" });
  makeScheduler(db, { id:"s2", name:"S2", next_run_at: "2099-01-01T00:00:00.000Z", priority: 200 });
  const env = makeEnv(db);
  const res = await worker.fetch(req("http://localhost/api/run", { method: "POST", body: { schedulerId: "s1" } }), env);
  assert.equal(res.status, 202);
  const body = await res.json();
  assert.deepEqual([body.success, body.schedulerId, body.schedulerName, body.status], [true, "s1", "S1", "queued"]);
  assert.match(body.executionId, /^[0-9a-f-]{36}$/);
  assert.equal(db._db.prepare("SELECT COUNT(*) AS c FROM dispatch_outbox").get().c, 0);
  const res2 = await worker.fetch(req("http://localhost/api/run-all", { method: "POST" }), env);
  assert.equal(res2.status, 202);
  const body2 = await res2.json();
  assert.equal(body2.success, true);
  assert.equal(body2.total, 2);
  assert.equal(body2.queued + body2.skipped, 2);
  assert.equal(body2.failed, 0);
  assert.equal((await (await worker.fetch(req("http://localhost/api/run", { method:"POST", body:{schedulerId:"s1"}, token:null }), env)).status), 401);
  assert.equal((await (await worker.fetch(req("http://localhost/api/run", { method:"POST", body:{schedulerId:"nope"} }), env)).status), 404);
  db._db.close();
}

// ---- duplicate delivery does not re-run handler (idempotent claim) ----
{
  const db = makeD1(); applyMigrations(db); cleanData(db);
  makeScheduler(db, { id:"s1", name:"S1", job_type:"github_actions_trigger", next_run_at: "2099-01-01T00:00:00.000Z", input_json: JSON.stringify({ owner:"o", repo:"r", workflow:"w.yml", ref:"main" }) });
  db._db.exec(`INSERT INTO scheduler_executions (id,scheduler_id,scheduled_for,started_at,status,attempt) VALUES ('e1','s1','2026-12-18T10:00:00.000Z','2026-12-18T10:00:00.000Z','queued',1)`);
  let fetchCount = 0;
  const restore = fakeFetch(async () => { fetchCount++; return new Response(null, { status: 204 }); });
  try {
    const msg = message({ executionId:"e1", schedulerId:"s1", scheduledFor:"2026-12-18T10:00:00.000Z", attempt:1 });
    await worker.queue({ messages: [msg] }, makeEnv(db));
    assert.equal(msg._acks.length, 1);
    assert.equal(fetchCount, 1);
    const msg2 = message({ executionId:"e1", schedulerId:"s1", scheduledFor:"2026-12-18T10:00:00.000Z", attempt:2 });
    await worker.queue({ messages: [msg2] }, makeEnv(db));
    assert.equal(msg2._acks.length, 1);
    assert.equal(fetchCount, 1);
  } finally { restore(); }
  const row = db._db.prepare("SELECT status, result_text FROM scheduler_executions WHERE id='e1'").get();
  assert.equal(row.status, "succeeded");
  assert.match(row.result_text, /Dispatched workflow/);
  db._db.close();
}

// ---- terminal state not overwritten (state guard) ----
{
  const db = makeD1(); applyMigrations(db); cleanData(db);
  makeScheduler(db, { id:"s1", name:"S1", job_type:"http_check", next_run_at: "2099-01-01T00:00:00.000Z", input_json: JSON.stringify({ urls:["https://example.com"] }) });
  db._db.exec(`INSERT INTO scheduler_executions (id,scheduler_id,scheduled_for,started_at,finished_at,status,attempt,result_text) VALUES ('e2','s1','2026-12-18T10:00:00.000Z','2026-12-18T10:00:00.000Z','2026-12-18T10:00:01.000Z','succeeded',1,'ok')`);
  const restore = fakeFetch(async () => { throw new Error("should not fetch"); });
  try {
    const msg = message({ executionId:"e2", schedulerId:"s1", scheduledFor:"2026-12-18T10:00:00.000Z", attempt:2 });
    await worker.queue({ messages: [msg] }, makeEnv(db));
    assert.equal(msg._acks.length, 1);
  } finally { restore(); }
  const row = db._db.prepare("SELECT status, result_text, error_text FROM scheduler_executions WHERE id='e2'").get();
  assert.equal(row.status, "succeeded");
  assert.equal(row.result_text, "ok");
  assert.equal(row.error_text, null);
  db._db.close();
}


// ---- accepted send followed by failed outbox update => duplicate delivery, single handler execution ----
{
  const db = makeD1(); applyMigrations(db); cleanData(db);
  const due = dueNowMsAgo(60_000);
  makeScheduler(db, { next_run_at: due, job_type:"http_check", input_json: JSON.stringify({ urls:["https://example.com"] }) });
  const env = makeEnv(db);
  // Make the "mark sent" update fail once (after queue.send succeeds).
  const realPrepare = db.prepare.bind(db);
  let failOnce = true;
  db.prepare = (sql) => {
    const st = realPrepare(sql);
    if (failOnce && sql.includes("SET status = 'sent'")) {
      return { ...st, bind(...args){ st.bind(...args); return this; }, async run(){ failOnce = false; throw new Error("D1 unavailable after send"); } };
    }
    return st;
  };
  const ctrl = scheduledController();
  await worker.scheduled(ctrl, env, { waitUntil: ctrl.waitUntil.bind(ctrl) }); await Promise.all(ctrl._waits);
  // send happened once, but outbox stayed pending (markOutboxSent failed; markOutboxSendFailure also wrote but used different SQL path)
  const outbox1 = db._db.prepare("SELECT * FROM dispatch_outbox").get();
  assert.equal(outbox1.status, "pending"); // failed to mark sent; left for retry
  assert.equal(env._sends.length, 1);
  // next tick retries send (duplicate delivery)
  const ctrl2 = scheduledController();
  await worker.scheduled(ctrl2, env, { waitUntil: ctrl2.waitUntil.bind(ctrl2) }); await Promise.all(ctrl2._waits);
  assert.equal(env._sends.length, 2);
  assert.equal(db._db.prepare("SELECT status FROM dispatch_outbox").get().status, "sent");
  // handler executes once despite duplicate delivery
  let fetchCount = 0;
  const restore = fakeFetch(async () => { fetchCount++; return new Response("ok", { status: 200 }); });
  try {
    for (const msg of env._sends) {
      const m = message(msg, 1);
      await worker.queue({ messages: [m] }, makeEnv(db));
      assert.equal(m._acks.length, 1);
    }
  } finally { restore(); }
  assert.equal(fetchCount, 1);
  const execs = db._db.prepare("SELECT status FROM scheduler_executions").all();
  assert.equal(execs.length, 1);
  assert.equal(execs[0].status, "succeeded");
  db._db.close();
}

console.log("worker-integration self-check: ok");

