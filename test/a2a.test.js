import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeA2A, readRequest, A2A_ERRORS } from '../x402/a2a.js';

const send = (text, extra = {}) => ({ jsonrpc: '2.0', id: 7, method: 'message/send', params: { message: { role: 'user', messageId: 'm1', parts: [{ kind: 'text', text }], ...extra } } });

function a2a(getOrderText = async (e, o) => `Order #${o} on escrow <${e},0>: waiting for the invoice.`, opts = {}) {
  const calls = [];
  const handle = makeA2A({ getOrderText: async (e, o) => { calls.push([e, o]); return getOrderText(e, o); }, preclearUrl: 'https://x.test/api/preclear', defaultEscrow: 13216, ...opts });
  return { handle, calls };
}

test('A2A: the status of an order is read from the contract and changes nothing', async () => {
  const { handle, calls } = a2a();
  const out = await handle(send('What is the status of order 3?'));
  assert.equal(out.body.jsonrpc, '2.0');
  assert.equal(out.body.id, 7);
  const r = out.body.result;
  assert.equal(r.kind, 'message');
  assert.equal(r.role, 'agent');
  assert.match(r.parts[0].text, /Order #3 on escrow <13216,0>/);
  assert.match(r.parts[0].text, /changes nothing/);
  assert.deepEqual(r.parts[1].data, { skill: 'order-status', order: 3, escrow: { index: 13216, subindex: 0 } });
  assert.deepEqual(calls, [[13216, 3]]);
});

test('A2A: a structured data part names the order and the escrow', async () => {
  const { handle, calls } = a2a();
  const msg = { jsonrpc: '2.0', id: 'a', method: 'message/send', params: { message: { role: 'user', parts: [{ kind: 'data', data: { skill: 'order-status', order: 2, escrow: 99 } }] } } };
  const out = await handle(msg);
  assert.equal(out.body.id, 'a');
  assert.deepEqual(calls, [[99, 2]]);
});

test('A2A: a pre-clear is never answered for free; it points to the paid x402 check', async () => {
  const { handle, calls } = a2a();
  const out = await handle(send('Would order 1 on escrow 13216 clear right now?'));
  const r = out.body.result;
  assert.equal(calls.length, 0, 'the contract is not asked for free');
  assert.match(r.parts[0].text, /402/);
  assert.deepEqual(r.parts[1].data.payment, { protocol: 'x402', url: 'https://x.test/api/preclear?order=1&escrow=13216', price: '0.01 CCD', network: 'Concordium testnet' });
});

test('A2A: no order number, a bad number or a huge one is refused as invalid params', async () => {
  const { handle, calls } = a2a();
  for (const t of ['hello', 'order -1', 'order 99999999999', 'order 1 escrow 99999999999']) {
    const out = await handle(send(t));
    assert.deepEqual(out.body.error, A2A_ERRORS.params, t);
  }
  assert.equal(calls.length, 0);
});

test('A2A: only message/send; malformed requests get JSON-RPC errors', async () => {
  const { handle } = a2a();
  assert.deepEqual((await handle('{not json')).body.error, A2A_ERRORS.parse);
  assert.deepEqual((await handle({ id: 1, method: 'message/send' })).body.error, A2A_ERRORS.request);
  assert.deepEqual((await handle([send('order 1')])).body.error, A2A_ERRORS.request);
  assert.deepEqual((await handle({ jsonrpc: '2.0', id: 1, method: 'tasks/send' })).body.error, A2A_ERRORS.method);
  assert.deepEqual((await handle({ jsonrpc: '2.0', id: 1, method: 'tasks/get', params: { id: 'x' } })).body.error, A2A_ERRORS.task);
});

test('A2A: our own refusals are shown, a library or network error is never echoed', async () => {
  const refused = a2a(async () => { throw Object.assign(new Error('Escrow <5,0> is not running the verified Clear to Pay code, so this agent will not read it.'), { public: true, code: 'not_verified' }); });
  const r1 = (await refused.handle(send('status of order 1 escrow 5'))).body.result;
  assert.match(r1.parts[0].text, /not running the verified/);
  assert.equal(r1.parts[1].data.error, 'not_verified');

  const broken = a2a(async () => { throw new Error('grpc: secret-host:1234 key=abc'); });
  const r2 = (await broken.handle(send('status of order 1'))).body;
  assert.deepEqual(r2.error, A2A_ERRORS.unavailable);
  assert.doesNotMatch(JSON.stringify(r2), /secret-host|key=abc/);
});

test('A2A: each caller is rate limited', async () => {
  let t = 0;
  const { handle } = a2a(undefined, { ratePerMinute: 2, now: () => t });
  assert.ok((await handle(send('order 1'), { caller: 'a' })).body.result);
  assert.ok((await handle(send('order 1'), { caller: 'a' })).body.result);
  assert.deepEqual((await handle(send('order 1'), { caller: 'a' })).body.error, A2A_ERRORS.busy);
  assert.ok((await handle(send('order 1'), { caller: 'b' })).body.result, 'another caller is not affected');
  t = 61_000;
  assert.ok((await handle(send('order 1'), { caller: 'a' })).body.result, 'the window moves on');
});

test('A2A: readRequest defaults to the live escrow and the free status skill', () => {
  assert.deepEqual(readRequest({ parts: [{ kind: 'text', text: 'order #4' }] }, 13216), { order: 4, escrow: 13216, skill: 'order-status' });
  assert.deepEqual(readRequest({ parts: [{ kind: 'text', text: 'pre-clear order 4, escrow <13161>' }] }, 13216), { order: 4, escrow: 13161, skill: 'preclear' });
  assert.equal(readRequest(undefined, 13216).order, null);
});

test('the Agent Card is a valid A2A v0.3 card, served identically at the well-known path', () => {
  const root = readFileSync(new URL('../agent-card.json', import.meta.url));
  const wk = readFileSync(new URL('../.well-known/agent-card.json', import.meta.url));
  assert.ok(root.equals(wk), '.well-known/agent-card.json must be byte for byte agent-card.json (its hash is anchored)');
  const c = JSON.parse(root);
  assert.equal(c.protocolVersion, '0.3.0');
  assert.equal(c.url, 'https://cleartopay-concordium.vercel.app/api/a2a');
  assert.equal(c.preferredTransport, 'JSONRPC');
  for (const k of ['name', 'description', 'version', 'capabilities', 'defaultInputModes', 'defaultOutputModes', 'skills']) assert.ok(c[k], k);
  assert.ok(c.skills.some((s) => s.id === 'order-status') && c.skills.some((s) => s.id === 'preclear-order'));
  for (const s of c.skills) for (const k of ['id', 'name', 'description', 'tags']) assert.ok(s[k], `${s.id}.${k}`);
});

test('A2A over HTTP: the caller is who Vercel says, not a forwarded prefix the caller wrote (CTP-05)', async () => {
  const { default: handler } = await import('../api/a2a.js');
  const call = (spoof) => new Promise((done) => {
    const res = { setHeader() { return this; }, status() { return this; }, json: (b) => done(b), end: () => done(null) };
    handler({ method: 'POST', headers: { 'x-real-ip': '203.0.113.9', 'x-forwarded-for': `${spoof}, 203.0.113.9` },
      body: { jsonrpc: '2.0', id: 1, method: 'message/send', params: { message: { role: 'user', parts: [{ kind: 'text', text: 'would order 1 clear right now?' }] } } } }, res);
  });
  let last;
  for (let i = 0; i < 31; i++) last = await call(`10.0.0.${i}`);
  assert.deepEqual(last.error, A2A_ERRORS.busy, 'changing the forwarded prefix does not reset the limit');
});

test('A2A: the limiter drops the oldest callers instead of wiping everyone', async () => {
  const { handle } = a2a(undefined, { ratePerMinute: 1, now: () => 0 });
  for (let i = 0; i <= 10_000; i++) await handle(send('pre-clear order 1'), { caller: `c${i}` });
  // The latest caller is still remembered after the map passed its bound, so it stays limited.
  assert.deepEqual((await handle(send('pre-clear order 1'), { caller: 'c10000' })).body.error, A2A_ERRORS.busy);
});
