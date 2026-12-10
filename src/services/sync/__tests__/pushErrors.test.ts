import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * sync_push error classification. A change rejected because of its own data
 * (SQLSTATE 22xxx / 23xxx / P0xxx) is a permanent answer for its device_seq:
 * recorded, returned again on retry, quarantined (kept, visible) on the
 * device. Any other database error is transient: the whole batch rolls back
 * with nothing recorded, the device keeps every change queued, and resending
 * the same device_seqs later applies each change exactly once.
 *
 * Faults are injected with a test-only trigger in PGlite (embedded
 * PostgreSQL) running the real generated server functions — not a hosted
 * Supabase project.
 */
const H = await import(new URL('../../../testing/appHarness.ts', import.meta.url).href);
const { startTestServer } = await import(new URL('../../../testing/pgliteServer.ts', import.meta.url).href);
const { syncOnce } = await import(new URL('../engine.ts', import.meta.url).href);
const O = await import(new URL('../outbox.ts', import.meta.url).href);

const U = 'local-hunter';
const server = await startTestServer();
test.after(async () => {
  await server.close();
  H.cleanupWorkDir();
});

// Test-only fault injection: inserting a stopwatch row whose note is 'flaky' raises the
// SQLSTATE stored in public.test_fault (if any). Superuser setup, like any server fixture.
await server.db.exec(`
  create table public.test_fault (code text);
  create function public.test_fault_trigger() returns trigger language plpgsql as $$
  declare c text;
  begin
    select code into c from public.test_fault limit 1;
    if c is not null and new.note = 'flaky' then
      raise exception 'injected fault %', c using errcode = c;
    end if;
    return new;
  end $$;
  create trigger test_fault before insert on public.sync_stopwatch_result
    for each row execute function public.test_fault_trigger();
`);
const setFault = async (code: string | null) => {
  await server.db.exec('delete from public.test_fault;');
  if (code) await server.db.query('insert into public.test_fault (code) values ($1);', [code]);
};

let seq = 0;
function stopwatchItem(note: string, extra: Record<string, unknown> = {}) {
  seq += 1;
  const key = `sw-${seq}-${randomUUID().slice(0, 8)}`;
  return {
    device_seq: seq,
    entity_type: 'stopwatch_result',
    entity_key: key,
    op: 'insert',
    field: null,
    base_seq: null,
    payload: { uuid: key, id: key, completed_at: '2026-12-09T08:00:00.000Z', elapsed_seconds: 60, lap_seconds_json: '[]', note, ...extra },
  };
}
const push = (user: string, device: string, items: unknown[]) => server.rpc(user, 'sync_push', [device, JSON.stringify(items)]);
const count = async (user: string, table: string) => (await server.as(user, `select count(*)::int n from public.${table}`))[0].n;
const mutations = async (user: string) =>
  ((await server.db.query('select count(*)::int n from public.sync_mutation where user_id = $1', [user])).rows[0] as { n: number }).n;

// ------------------------------------------------------------------ server

for (const [code, what] of [
  ['40001', 'serialization failure'],
  ['40P01', 'deadlock'],
  ['55P03', 'lock not available'],
  ['53200', 'out of memory'],
  ['XX000', 'internal error'],
] as const) {
  test(`server: a transient error (${what}, ${code}) rolls the whole batch back, records nothing, and the same retry then applies every change once`, async () => {
    const user = await server.createUser();
    const device = randomUUID();
    const batch = [stopwatchItem('before'), stopwatchItem('flaky'), stopwatchItem('after')];

    await setFault(code);
    await assert.rejects(push(user, device, batch), (e: Error) => /injected fault/.test(e.message));
    assert.equal(await count(user, 'sync_stopwatch_result'), 0, 'no half-applied batch');
    assert.equal(await mutations(user), 0, 'no outcome recorded, so nothing is stuck as "invalid"');

    await setFault(null);
    const first = await push(user, device, batch);
    assert.deepEqual(first.map((o: any) => o.status), ['accepted', 'accepted', 'accepted']);
    const again = await push(user, device, batch);
    assert.deepEqual(again.map((o: any) => o.status), ['duplicate', 'duplicate', 'duplicate'], 'idempotent');
    assert.equal(await count(user, 'sync_stopwatch_result'), 3, 'each change exactly once');
  });
}

test('server: errors caused by the change\'s own data stay permanent, recorded with their SQLSTATE, and do not affect the rest of the batch', async () => {
  const user = await server.createUser();
  const device = randomUUID();
  const ok1 = stopwatchItem('fine');
  const tooLong = stopwatchItem('x'.repeat(4001)); // check constraint: note ≤ 4000 → 23514
  const badType = stopwatchItem('bad type', { elapsed_seconds: 'not a number' }); // 22P02
  const raised = stopwatchItem('flaky'); // explicit raise → P0001
  const ok2 = stopwatchItem('also fine');
  await setFault('P0001');
  const out = await push(user, device, [ok1, tooLong, badType, raised, ok2]);
  await setFault(null);

  assert.deepEqual(out.map((o: any) => o.status), ['accepted', 'invalid', 'invalid', 'invalid', 'accepted']);
  assert.deepEqual(out.filter((o: any) => o.status === 'invalid').map((o: any) => o.sqlstate), ['23514', '22P02', 'P0001']);
  assert.ok(out.every((o: any) => o.status !== 'invalid' || typeof o.error === 'string'), 'the reason is returned');
  assert.equal(await count(user, 'sync_stopwatch_result'), 2, 'the valid changes in the same batch are applied');

  // Permanent: a retry returns the same answers, and the valid ones as duplicates.
  const retry = await push(user, device, [ok1, tooLong, badType, raised, ok2]);
  assert.deepEqual(retry.map((o: any) => o.status), ['duplicate', 'invalid', 'invalid', 'invalid', 'duplicate']);
  assert.equal(await count(user, 'sync_stopwatch_result'), 2);
});

test('server: validation answers the apply functions return themselves are unchanged (unknown type, unknown field, identity mismatch)', async () => {
  const user = await server.createUser();
  const device = randomUUID();
  const unknownType = { ...stopwatchItem('a'), entity_type: 'no_such_type' };
  const unknownField = stopwatchItem('b', { surprise: 1 });
  const mismatch = { ...stopwatchItem('c'), entity_key: 'not-the-uuid' };
  const out = await push(user, device, [unknownType, unknownField, mismatch]);
  assert.deepEqual(out.map((o: any) => o.status), ['invalid', 'invalid', 'invalid']);
  assert.deepEqual(out.map((o: any) => o.error), ['unknown entity_type', 'payload has an unknown field', 'entity_key does not match the payload identity']);
});

test('server: a transient error never crosses accounts — another player\'s batch is unaffected', async () => {
  const a = await server.createUser();
  const b = await server.createUser();
  await setFault('40001');
  await assert.rejects(push(a, randomUUID(), [stopwatchItem('flaky')]));
  const outB = await push(b, randomUUID(), [stopwatchItem('b is fine')]);
  await setFault(null);
  assert.equal(outB[0].status, 'accepted');
  assert.equal(await count(a, 'sync_stopwatch_result'), 0);
  assert.equal(await count(b, 'sync_stopwatch_result'), 1);
});

// ------------------------------------------------------------------ device + server

function transportFor(user: string) {
  return {
    push: (device: string, items: unknown[]) => push(user, device, items),
    pull: (cursor: number, limit: number) => server.rpc(user, 'sync_pull', [cursor, limit]),
    accountStatus: () => server.rpc(user, 'sync_account_status', []),
  };
}
const raw = () => H.raw();
const n = (sql: string, ...params: unknown[]) => raw().prepare(sql).get(...params).n;
const saveStopwatch = (id: string, note: string) =>
  H.Services.StopwatchRepository.saveResult(U, { id, completedAt: '2026-12-09T09:00:00.000Z', elapsedSeconds: 45, laps: [], note });

test('device: after a transient server error every change stays queued (none set aside); the next pass uploads each exactly once', async () => {
  const user = await server.createUser();
  await H.freshDevice();
  await O.enableAndSeed(H.device.handle, U, user);
  await saveStopwatch('sw-one', 'one');
  await saveStopwatch('sw-flaky', 'flaky');
  await saveStopwatch('sw-two', 'two');
  const queued = n('SELECT COUNT(*) n FROM sync_outbox');

  await setFault('40P01');
  await assert.rejects(syncOnce(H.device.handle, transportFor(user), U, H.huntsTotalByMonster()));
  assert.equal(n("SELECT COUNT(*) n FROM sync_outbox WHERE state = 'quarantined'"), 0, 'nothing set aside');
  assert.equal(n("SELECT COUNT(*) n FROM sync_outbox WHERE state = 'queued'"), queued, 'everything back in the queue, unchanged');
  assert.equal(await count(user, 'sync_stopwatch_result'), 0);
  assert.equal(n('SELECT COUNT(*) n FROM stopwatch_result'), 3, 'local data untouched');

  await setFault(null);
  const report = await syncOnce(H.device.handle, transportFor(user), U, H.huntsTotalByMonster());
  assert.equal(report.quarantined, 0);
  assert.equal(n('SELECT COUNT(*) n FROM sync_outbox'), 0);
  assert.equal(await count(user, 'sync_stopwatch_result'), 3, 'each uploaded once');
  await syncOnce(H.device.handle, transportFor(user), U, H.huntsTotalByMonster());
  assert.equal(await count(user, 'sync_stopwatch_result'), 3, 'a further pass adds nothing');
});

test('device: a permanently invalid change is kept and visible with its SQLSTATE; the other changes in its batch upload normally', async () => {
  const user = await server.createUser();
  await H.freshDevice();
  await O.enableAndSeed(H.device.handle, U, user);
  await saveStopwatch('sw-ok', 'ok');
  await saveStopwatch('sw-long', 'y'.repeat(4001));
  await saveStopwatch('sw-ok-2', 'ok too');

  const report = await syncOnce(H.device.handle, transportFor(user), U, H.huntsTotalByMonster());
  assert.equal(report.quarantined, 1);
  const kept = raw().prepare("SELECT entity_key, last_error, payload_json FROM sync_outbox WHERE state = 'quarantined'").all();
  assert.equal(kept.length, 1);
  assert.match(kept[0].last_error, /SQLSTATE 23514/, 'diagnosable');
  assert.equal(JSON.parse(kept[0].payload_json).note.length, 4001, 'the original change is kept, not discarded or altered');
  assert.equal(await count(user, 'sync_stopwatch_result'), 2, 'the valid changes in the same batch reached the server');
  assert.equal(n('SELECT COUNT(*) n FROM stopwatch_result'), 3, 'all three stay on the device');
});
