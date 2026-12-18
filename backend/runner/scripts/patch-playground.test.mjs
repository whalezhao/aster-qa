import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import { INJECTED_SCRIPT } from './patch-playground.mjs';

function createPlayground(failingPrompts) {
  const failures = new Set(failingPrompts);
  const executed = [];
  const posted = [];
  const listeners = [];

  async function fakeFetch(url, init) {
    let payload = {};
    if (url === '/execute') {
      const body = JSON.parse(init.body);
      executed.push(body.prompt);
      payload = failures.has(body.prompt) ? { error: 'boom' } : { ok: true };
    }
    const text = JSON.stringify(payload);
    return {
      ok: true,
      status: 200,
      json: async () => payload,
      clone: () => ({ text: async () => text }),
    };
  }

  const window = {
    parent: { postMessage: (msg) => posted.push(msg) },
    addEventListener: (type, fn) => {
      if (type === 'message') listeners.push(fn);
    },
    fetch: fakeFetch,
  };
  const context = {
    window,
    location: { search: '' },
    URLSearchParams,
    setTimeout,
    setInterval,
    clearInterval,
    Event: class {},
    document: { querySelector: () => null },
    fetch: fakeFetch,
  };
  const start = INJECTED_SCRIPT.indexOf('<script>') + '<script>'.length;
  const end = INJECTED_SCRIPT.lastIndexOf('</script>');
  vm.runInNewContext(INJECTED_SCRIPT.slice(start, end), context);

  return {
    executed,
    posted,
    failures,
    send: (data) => {
      for (const fn of listeners) fn({ data });
    },
  };
}

async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('waitFor timeout');
}

const doneCount = (posted) =>
  posted.filter((msg) => msg.type === 'qa-prefix-done').length;

const progress = (posted, index, status) =>
  posted.some(
    (msg) =>
      msg.type === 'qa-prefix-progress' &&
      msg.index === index &&
      msg.status === status,
  );

test('retrying a failed step continues with the remaining steps without rerunning earlier ones', async () => {
  const prompts = [
    { type: 'aiAct', node: 'aiAct', prompt: 'step1' },
    { type: 'aiAct', node: 'aiAct', prompt: 'step2' },
    { type: 'aiAct', node: 'aiAct', prompt: 'step3' },
    { type: 'aiAct', node: 'aiAct', prompt: 'step4' },
  ];
  const pg = createPlayground(['step2', 'step3']);

  pg.send({ type: 'qa-prefix', prompts });
  await waitFor(() => doneCount(pg.posted) === 1);
  assert.deepEqual(pg.executed, ['step1', 'step2']);
  assert.equal(pg.posted.find((msg) => msg.type === 'qa-prefix-done').error, 'boom');
  assert.equal(progress(pg.posted, 1, 'fail'), true);
  assert.equal(progress(pg.posted, 2, 'start'), false);

  pg.failures.delete('step2');
  pg.send({
    type: 'qa-exec',
    item: prompts[1],
    index: 1,
    continueRemaining: true,
  });
  await waitFor(() => doneCount(pg.posted) === 2);
  assert.deepEqual(pg.executed, ['step1', 'step2', 'step2', 'step3']);
  const failedAgain = pg.posted.filter((msg) => msg.type === 'qa-prefix-done')[1];
  assert.equal(failedAgain.error, 'boom');
  assert.equal(progress(pg.posted, 2, 'fail'), true);
  assert.equal(progress(pg.posted, 3, 'start'), false);

  pg.failures.delete('step3');
  pg.send({
    type: 'qa-exec',
    item: prompts[2],
    index: 2,
    continueRemaining: true,
  });
  await waitFor(() => doneCount(pg.posted) === 3);
  assert.deepEqual(pg.executed, [
    'step1',
    'step2',
    'step2',
    'step3',
    'step3',
    'step4',
  ]);
  const finalDone = pg.posted.filter((msg) => msg.type === 'qa-prefix-done')[2];
  assert.equal(finalDone.error, undefined);
  assert.equal(progress(pg.posted, 3, 'ok'), true);
});

test('continueRemaining retry clears a previous stop and runs to the end', async () => {
  const prompts = [
    { type: 'aiAct', node: 'aiAct', prompt: 'step1' },
    { type: 'aiAct', node: 'aiAct', prompt: 'step2' },
    { type: 'aiAct', node: 'aiAct', prompt: 'step3' },
  ];
  const pg = createPlayground([]);

  pg.send({ type: 'qa-prefix', prompts });
  await waitFor(() => doneCount(pg.posted) === 1);
  assert.deepEqual(pg.executed, ['step1', 'step2', 'step3']);

  pg.send({ type: 'qa-stop' });
  pg.send({
    type: 'qa-exec',
    item: prompts[1],
    index: 1,
    continueRemaining: true,
  });
  await waitFor(() => doneCount(pg.posted) === 2);
  assert.deepEqual(pg.executed, [
    'step1',
    'step2',
    'step3',
    'step2',
    'step3',
  ]);
  assert.equal(progress(pg.posted, 2, 'ok'), true);
});

test('retrying a stopped step without continueRemaining stays single-step', async () => {
  const prompts = [
    { type: 'aiAct', node: 'aiAct', prompt: 'step1' },
    { type: 'aiAct', node: 'aiAct', prompt: 'step2' },
    { type: 'aiAct', node: 'aiAct', prompt: 'step3' },
  ];
  const pg = createPlayground([]);

  pg.send({ type: 'qa-prefix', prompts });
  await waitFor(() => doneCount(pg.posted) === 1);
  pg.send({ type: 'qa-stop' });
  const beforeRetry = pg.posted.length;
  pg.send({ type: 'qa-exec', item: prompts[1], index: 1 });
  await waitFor(() => pg.posted.slice(beforeRetry).some((msg) => msg.index === 1 && msg.status === 'ok'));
  assert.deepEqual(pg.executed, ['step1', 'step2', 'step3', 'step2']);
  assert.equal(progress(pg.posted.slice(beforeRetry), 2, 'start'), false);
  assert.equal(doneCount(pg.posted), 1);
});
