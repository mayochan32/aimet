import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { collect, ingestFile } from '../dist/collect.js';
import { Store } from '../dist/store.js';
import { copilotCliOtelParser, copilotOtelParser } from '../dist/parsers/copilototel.js';

function fixture(t, name = 'copilot-otel.jsonl') {
  const dir = fs.mkdtempSync(join(tmpdir(), 'aimet-rotation-'));
  const base = join(dir, name);
  const values = {
    COPILOT_HOME: join(dir, 'empty-cli-home'),
    COPILOT_OTEL_FILE_EXPORTER_PATH: base,
    AIMET_COPILOT_CLI_OTEL_FILE: undefined,
    AIMET_COPILOT_OTEL_FILE: undefined,
  };
  const previous = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  for (const [k, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[k]; else process.env[k] = value;
  }
  const store = new Store(join(dir, 'metrics.db'));
  t.after(() => {
    store.close();
    for (const [k, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[k]; else process.env[k] = value;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, base, store };
}

function span(id, parent, attributes, trace = 'trace-1', time = 0) {
  return { traceId: trace, spanId: id, parentSpanId: parent,
    startTime: new Date(Date.UTC(2026, 11, 8, 0, 0, time)).toISOString(),
    endTime: new Date(Date.UTC(2026, 11, 8, 0, 0, time + 1)).toISOString(), attributes };
}
const root = (credits = 3e9, trace = 'trace-1', session = 'session-1') => span('root', '', {
  'gen_ai.operation.name': 'invoke_agent', 'gen_ai.conversation.id': session,
  'github.copilot.nano_aiu': credits,
}, trace);
const chat = (id, parent, input, output, read, write, time, trace = 'trace-1') => span(id, parent, {
  'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': 'github',
  'gen_ai.response.model': 'gpt-6.2-sol', 'gen_ai.usage.input_tokens': input,
  'gen_ai.usage.output_tokens': output, 'gen_ai.usage.cache_read.input_tokens': read,
  'gen_ai.usage.cache_write.input_tokens': write, 'gen_ai.usage.reasoning.output_tokens': 0,
  'github.copilot.nano_aiu': 3e9,
}, trace, time);
const write = (path, records) => fs.writeFileSync(path, records.map(JSON.stringify).join('\n') + '\n');

function rotated(dir, base) {
  const first = chat('chat-1', 'root', 100, 20, 30, 10, 1);
  write(join(dir, 'copilot-otel.1.jsonl'), [root(), first]);
  const child = span('child', 'root', {
    'gen_ai.operation.name': 'invoke_agent', 'gen_ai.conversation.id': 'child-session',
    'github.copilot.nano_aiu': 3e9,
  });
  write(join(dir, 'copilot-otel.2.jsonl'), [child, chat('chat-2', 'child', 200, 30, 40, 20, 2)]);
  write(join(dir, 'copilot-otel.10.jsonl'), [chat('chat-3', 'root', 300, 40, 50, 30, 3)]);
  write(base, [root(4e9), first]); // duplicate chat, later root snapshot
}

function assertFull(row) {
  assert.equal(row.sessionId, 'session-1');
  assert.equal(row.turns, 3);
  assert.deepEqual(row.tokens, { input: 420, output: 90, cacheRead: 120, cacheWrite: 60, reasoning: 0 });
  assert.equal(row.costUsd, .04, 'only the final root credit snapshot is charged');
  assert.equal(row.costSource, 'actual');
}

test('CLI OTel rotation joins ancestry and credits across numbered archives and is idempotent', async (t) => {
  const { dir, base, store } = fixture(t);
  rotated(dir, base);
  // Files that are not numbered siblings of this exporter are not imported.
  for (const name of ['copilot-otel.bak.jsonl', 'copilot-otel-other.1.jsonl', 'copilot-otel.3.jsonl.gz']) {
    write(join(dir, name), [root(999e9)]);
  }
  assert.equal(copilotOtelParser.isLogFile(join(dir, 'copilot-otel.1.jsonl')), false);
  assertFull((await copilotCliOtelParser.parseFile(base))[0]);
  assertFull((await copilotCliOtelParser.parseFile(join(dir, 'copilot-otel.2.jsonl')))[0]);
  const first = await collect({ store, tools: ['copilot-cli'], quiet: true });
  assert.deepEqual(first, { scanned: 1, inserted: 1, updated: 0, skipped: 0, errors: 0 });
  assert.equal(store.query('SELECT * FROM sessions').length, 1);
  const second = await collect({ store, tools: ['copilot-cli'], quiet: true });
  assert.equal(second.skipped, 1);
  // A further rollover must extend the same canonical source, never replace it with a fragment.
  fs.renameSync(base, join(dir, 'copilot-otel.11.jsonl'));
  write(base, [chat('chat-4', 'root', 100, 10, 0, 0, 4), root(6e9)]);
  const third = await collect({ store, tools: ['copilot-cli'], quiet: true });
  assert.equal(third.updated, 1);
  const [row] = store.query('SELECT * FROM sessions');
  assert.equal(row.log_path, base);
  assert.equal(row.turns, 4);
  assert.equal(row.input_tokens, 520);
  assert.equal(row.cost_usd, .06);
  // An archive supplied to the hook/import path also reparses the entire family.
  const result = await ingestFile(store, copilotCliOtelParser, join(dir, 'copilot-otel.1.jsonl'));
  assert.equal(result[0].turns, 4);
});

test('CLI OTel --since selects a changed archive but retains all older spans', async (t) => {
  const { dir, base, store } = fixture(t);
  rotated(dir, base);
  for (const path of copilotCliOtelParser.defaultDirs()) fs.utimesSync(path, 0, 0);
  fs.utimesSync(join(dir, 'copilot-otel.2.jsonl'), new Date(), new Date());
  const result = await collect({ store, tools: ['copilot-cli'], sinceDays: 1, quiet: true });
  assert.equal(result.inserted, 1);
  const [row] = store.query('SELECT * FROM sessions');
  assert.equal(row.turns, 3);
  assert.equal(row.input_tokens, 420);
  assert.equal(row.cost_usd, .04);
});

test('CLI OTel collects archive-only families and explicit directory roots once', async (t) => {
  const { dir, base, store } = fixture(t);
  rotated(dir, base);
  fs.unlinkSync(base);
  const result = await collect({ store, tools: ['copilot-cli'], roots: [dir, dir], quiet: true });
  assert.equal(result.scanned, 1);
  assert.equal(result.inserted, 1);
  const [row] = store.query('SELECT * FROM sessions');
  assert.equal(row.log_path, base);
  assert.equal(row.turns, 3);
  assert.equal(row.cost_usd, .03);
});

test('CLI OTel does not overwrite complete metrics if any archive cannot be read', async (t) => {
  const { dir, base, store } = fixture(t);
  rotated(dir, base);
  await collect({ store, tools: ['copilot-cli'], quiet: true });
  const before = store.query('SELECT * FROM sessions');
  const blocked = join(dir, 'copilot-otel.2.jsonl');
  const original = fs.createReadStream;
  t.mock.method(fs, 'createReadStream', (path, ...args) => {
    if (path === blocked) throw Object.assign(new Error('simulated unreadable archive'), { code: 'EACCES' });
    return original(path, ...args);
  });
  syncBuiltinESMExports();
  try {
    const result = await collect({ store, tools: ['copilot-cli'], quiet: true });
    assert.equal(result.errors, 1);
    assert.deepEqual(store.query('SELECT * FROM sessions'), before);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('CLI OTel keeps equal span IDs in different traces independent', async (t) => {
  const { dir, base } = fixture(t);
  write(join(dir, 'copilot-otel.1.jsonl'), [root(1e9, 'trace-a', 'session-a'),
    chat('same-id', 'root', 100, 10, 0, 0, 1, 'trace-a')]);
  write(base, [root(2e9, 'trace-b', 'session-b'),
    chat('same-id', 'root', 200, 20, 0, 0, 2, 'trace-b')]);
  const rows = await copilotCliOtelParser.parseFile(base);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => [r.sessionId, r.tokens.input, r.costUsd]).sort(),
    [['session-a', 100, .01], ['session-b', 200, .02]]);
});

test('CLI OTel accepts configured numbered base names and extensionless exporters', async (t) => {
  const { dir, store } = fixture(t, 'telemetry.2026.jsonl');
  write(join(dir, 'telemetry.2026.1.jsonl'), [root(), chat('one', 'root', 10, 1, 0, 0, 1)]);
  assert.equal((await collect({ store, tools: ['copilot-cli'], quiet: true })).inserted, 1);
  process.env.COPILOT_OTEL_FILE_EXPORTER_PATH = join(dir, 'telemetry');
  write(join(dir, 'telemetry.1'), [root(4e9, 'extensionless', 'extensionless-session'),
    chat('one', 'root', 20, 2, 0, 0, 1, 'extensionless')]);
  const result = await collect({ store, tools: ['copilot-cli'], quiet: true });
  assert.equal(result.inserted, 1);
  assert.equal(store.query("SELECT input_tokens FROM sessions WHERE session_id='extensionless-session'")[0].input_tokens, 20);
});
