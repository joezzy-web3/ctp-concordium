// The MCP server's tools, run against a fake chain: what an AI is told, what is sent, and
// that nothing is sent when the contract would refuse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { makeTools } from '../mcp/tools.js';
import { invoiceParams, executeParams, loadAgentSigner, publicKeyOf, accountVerifyKeys, createEscrow } from '../mcp/escrow.js';

const A = (c) => `3${c.repeat(49)}`; // shape only; the tools never decode these
const AGENT = { id: 1287, badge: 'B', owner: A('a') };
const SUP = A('s');
const DAY = 24 * 3600 * 1000;

const order = (patch = {}) => ({
  id: 1, supplier: SUP, receiver: A('r'), approver: null, expected_qty: 10n, amount: 5_000_000n,
  commits: [{ signer: A('r'), role: 'Receiver', hash: '0'.repeat(64) }, { signer: SUP, role: 'SupplierRep', hash: '1'.repeat(64) }],
  reveals: [{ signer: A('r'), role: 'Receiver', qty: 10n }, { signer: SUP, role: 'SupplierRep', qty: 10n }],
  invoice: null, supplier_approval: null, paid: false, refunded: false, invoice_by: Date.now() + 7 * DAY,
  accepted: true, date_proposal: null, recounts: 0, agent: AGENT.owner, referee: A('f'), rep: SUP, funder: A('b'), ruled_delivered: false,
  ...patch,
});

function fakeChain({ orders = [order()], sim = {}, canSend = true } = {}) {
  const sent = [];
  return {
    sent,
    escrow: { index: 13102, subindex: 0 },
    agent: AGENT,
    canSend,
    viewConfig: async () => ({ hold_ms: 60000 }),
    viewSupplier: async () => ({ payout: SUP, payout_set_at: Date.now() - DAY }),
    viewOrder: async (id) => { const o = orders.find((x) => x.id === id); if (!o) { const e = new Error('There is no order with this number.'); e.code = 'UnknownOrder'; throw e; } return o; },
    listOrders: async () => orders,
    simulate: async (m, bytes) => sim[m] ?? { ok: true, decisions: [], energy: 1200 },
    send: async (m, bytes) => { sent.push({ m, bytes }); return { ok: true, tx: 'ab'.repeat(32), decisions: m === 'execute_payment' ? [{ verdict: 'Held', codes: ['HeldNoInvoice'], paid_to: null }] : [] }; },
  };
}

test('parameter bytes follow the contract structs', () => {
  const inv = invoiceParams(3, 'ff'.repeat(32), 2_500_000n);
  assert.equal(inv.length, 8 + 32 + 8);
  assert.deepEqual([...inv.slice(0, 8)], [3, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(inv[8], 0xff);
  assert.equal(new DataView(inv.buffer).getBigUint64(40, true), 2_500_000n);
  assert.equal(executeParams(1, '00'.repeat(32)).length, 40);
  assert.throws(() => executeParams(1, 'nothex'));
});

test('without a key file the server cannot send', () => {
  assert.throws(() => loadAgentSigner(undefined, AGENT.owner), /CTP_AGENT_KEY_FILE/);
});

// RFC 8032 test vector 1: a public test key, not anyone's account.
const TEST_SK = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
const TEST_PK = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';

test('a copied private key loads, with its public key for the on-chain check', () => {
  assert.equal(publicKeyOf(TEST_SK), TEST_PK);
  const dir = mkdtempSync(join(tmpdir(), 'ctp-'));
  const file = join(dir, 'agent.key');
  writeFileSync(file, `${TEST_SK}\n`, { mode: 0o600 });
  const s = loadAgentSigner(file, AGENT.owner);
  assert.equal(s.publicKey, TEST_PK);
  writeFileSync(file, 'not a key');
  assert.throws(() => loadAgentSigner(file, AGENT.owner), /neither a Concordium wallet export nor/);
});

test('verify keys are read from account credentials', () => {
  const info = { accountCredentials: { 0: { v: 0, value: { type: 'normal', contents: { credentialPublicKeys: { keys: { 0: { schemeId: 'Ed25519', verifyKey: TEST_PK.toUpperCase() } } } } } } } };
  assert.ok(accountVerifyKeys(info).has(TEST_PK));
});

test('a key that does not belong to the agent account is never used to send', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctp-'));
  const file = join(dir, 'agent.key');
  writeFileSync(file, TEST_SK, { mode: 0o600 });
  let sent = false;
  const client = {
    getAccountInfo: async () => ({ accountCredentials: { 0: { value: { contents: { credentialPublicKeys: { keys: { 0: { verifyKey: 'ab'.repeat(32) } } } } } } } }),
    getNextAccountNonce: async () => { sent = true; return { nonce: 1n }; },
    sendAccountTransaction: async () => { sent = true; },
  };
  const owner = '44FcwcyGN5cPLqtPtaCcJTnELkb9TM4PKpmVTQppJXQAmbiWeG';
  const chain = createEscrow({ escrow: { index: 13102, subindex: 0 }, agent: { id: 1287, owner }, keyFile: file, client });
  await assert.rejects(chain.send('execute_payment', executeParams(1, '00'.repeat(32)), 1000), /does not belong to the agent account/);
  assert.equal(sent, false);
});

test('list and get describe the order and who acts next', async () => {
  const t = makeTools(fakeChain());
  const list = await t.listOrders();
  assert.match(list, /#1: 5 CCD, 10 units/);
  assert.match(list, /Next: the agent submits the invoice/);
  const one = await t.getOrder({ order_id: 1 });
  assert.match(one, /approver none \(individual buyer\)/);
  assert.match(one, /Delivery confirmed: yes/);
});

test('a dry run reports the contract’s verdict and sends nothing', async () => {
  const chain = fakeChain({ sim: { execute_payment: { ok: true, decisions: [{ verdict: 'Held', codes: ['HeldNoSupplierApproval'] }], energy: 900 } } });
  const out = await makeTools(chain).dryRunPayment({ order_id: 1 });
  assert.match(out, /Held: The supplier has not approved/);
  assert.match(out, /Nothing was sent/);
  assert.equal(chain.sent.length, 0);
});

test('an invoice the contract would refuse is never sent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctp-'));
  const file = join(dir, 'invoice.pdf');
  writeFileSync(file, 'invoice');
  const chain = fakeChain({ sim: { submit_invoice: { ok: false, error: 'NotOrderAgent', explain: 'Only the agent named on this order can submit its invoice.' } } });
  const out = await makeTools(chain, { invoiceDir: dir }).submitInvoice({ order_id: 1, invoice_file: file, amount_ccd: '5' });
  assert.match(out, /would refuse this invoice \(NotOrderAgent\)/);
  assert.equal(chain.sent.length, 0);
});

test('the invoice tool reads only regular files', async () => {
  const chain = fakeChain();
  const dir = mkdtempSync(join(tmpdir(), 'ctp-'));
  mkdirSync(join(dir, 'folder'));
  const out = await makeTools(chain, { invoiceDir: dir }).submitInvoice({ order_id: 1, invoice_file: join(dir, 'folder'), amount_ccd: '5' });
  assert.match(out, /not a regular file/);
  assert.equal(chain.sent.length, 0);
});

test('an accepted invoice is sent with only its fingerprint', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctp-'));
  const file = join(dir, 'invoice.pdf');
  writeFileSync(file, 'invoice');
  const chain = fakeChain();
  const out = await makeTools(chain, { invoiceDir: dir }).submitInvoice({ order_id: 1, invoice_file: file, amount_ccd: '5' });
  assert.match(out, /Invoice submitted on order #1: 5 CCD/);
  assert.equal(chain.sent.length, 1);
  assert.equal(chain.sent[0].bytes.length, 48);
});

test('asking for payment saves the receipt first and relays a held verdict', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctp-'));
  const chain = fakeChain();
  const out = await makeTools(chain, { receiptsDir: dir }).requestPayment({ order_id: 1 });
  assert.match(out, /Held: No invoice yet/);
  assert.match(out, /cannot override it/);
  assert.equal(readdirSync(dir).length, 1);
  assert.equal(chain.sent[0].m, 'execute_payment');
});

test('read-only mode dry-runs but sends nothing', async () => {
  const chain = fakeChain({ canSend: false });
  const out = await makeTools(chain, { receiptsDir: mkdtempSync(join(tmpdir(), 'ctp-')) }).requestPayment({ order_id: 1 });
  assert.match(out, /nothing was sent/);
  assert.equal(chain.sent.length, 0);
});

test('the server starts and lists its eight tools', async () => {
  const env = { ...process.env };
  delete env.CTP_AGENT_KEY_FILE;
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../mcp/server.js', import.meta.url))], env }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((x) => x.name).sort(), ['agent_identity', 'check_agent_badge', 'dry_run_payment', 'get_order', 'list_orders', 'preclear_order', 'request_payment', 'submit_invoice']);
  await client.close();
});

// Audit 24 Nov L2, L3, L1, M5.
test('the invoice tool reads only from the invoices folder, never hidden or outside files', async () => {
  const chain = fakeChain();
  const root = mkdtempSync(join(tmpdir(), 'ctp-'));
  const inv = join(root, 'invoices');
  mkdirSync(inv);
  mkdirSync(join(inv, '.ssh'));
  writeFileSync(join(inv, '.ssh', 'id_ed25519'), 'secret');
  writeFileSync(join(root, 'outside.pdf'), 'x');
  const t = makeTools(chain, { invoiceDir: inv });
  for (const f of [join(root, 'outside.pdf'), join(inv, '..', 'outside.pdf'), join(inv, '.ssh', 'id_ed25519')]) {
    assert.match(await t.submitInvoice({ order_id: 1, invoice_file: f, amount_ccd: '5' }), /Invoices are read only from/);
  }
  assert.equal(chain.sent.length, 0);
});

test('a key file other users can read is refused', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctp-'));
  const file = join(dir, 'agent.key');
  writeFileSync(file, TEST_SK);
  chmodSync(file, 0o644);
  assert.throws(() => loadAgentSigner(file, AGENT.owner), /chmod 600/);
});

test('the agent will not sign for a contract that is not running the verified code', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctp-'));
  const file = join(dir, 'agent.key');
  writeFileSync(file, TEST_SK, { mode: 0o600 });
  let sent = false;
  const client = {
    getInstanceInfo: async () => ({ sourceModule: { moduleRef: 'cd'.repeat(32) }, name: { value: 'init_ctp_escrow' } }),
    getAccountInfo: async () => { sent = true; return {}; },
  };
  const chain = createEscrow({ escrow: { index: 1, subindex: 0 }, agent: AGENT, keyFile: file, client, verifiedModules: ['ab'.repeat(32)] });
  await assert.rejects(chain.send('execute_payment', executeParams(1, '00'.repeat(32)), 1000), /not running the verified Clear to Pay code/);
  assert.equal(sent, false);
});

test('a recently changed payout account is called out', async () => {
  const chain = fakeChain();
  chain.viewSupplier = async () => ({ payout: 'X'.repeat(50), payout_set_at: Date.now() - 2 * 3600000 });
  chain.viewConfig = async () => ({ hold_ms: 72 * 3600000 });
  assert.match(await makeTools(chain).getOrder({ order_id: 1 }), /payout account was changed about 2 hours ago/);
});

// Suggested by Claude after the 25 Nov run, tightened after the 3 Dec audit (F-04): a timeout
// looks the transaction up; an unpaid order never counts as proof that nothing landed.
const timedOut = () => { const e = new Error('Sent, but the node did not confirm it in time.'); e.sent = true; e.tx = 'cd'.repeat(32); throw e; };
const noWait = { sleep: async () => {} };

test('a payment request with no answer looks the transaction up and reports a paid order', async () => {
  const chain = fakeChain();
  chain.send = async () => timedOut();
  chain.txOutcome = async () => ({ status: 'finalized', ok: true, decisions: [{ verdict: 'Cleared', codes: [], paid_to: SUP }] });
  const out = await makeTools(chain, { receiptsDir: mkdtempSync(join(tmpdir(), 'ctp-')), ...noWait }).requestPayment({ order_id: 1 });
  assert.match(out, /node did not confirm it in time/);
  assert.match(out, /it is final\. The contract decided this request: Cleared/);
  assert.match(out, /do not ask again/);
  assert.match(out, new RegExp('cd'.repeat(32)));
});

test('a timed-out request the contract HELD is reported as decided, never as safe to repeat (F-04)', async () => {
  const chain = fakeChain();
  chain.send = async () => timedOut();
  chain.txOutcome = async () => ({ status: 'finalized', ok: true, decisions: [{ verdict: 'Held', codes: ['HeldPayoutCoolOff'], paid_to: null }] });
  const out = await makeTools(chain, { receiptsDir: mkdtempSync(join(tmpdir(), 'ctp-')), ...noWait }).requestPayment({ order_id: 1 });
  assert.match(out, /decided this request: Held/);
  assert.match(out, /do not ask again for it/);
  assert.doesNotMatch(out, /safe to/i);
});

test('a request still pending on the chain is not sent again', async () => {
  const chain = fakeChain();
  chain.send = async () => timedOut();
  let looks = 0;
  chain.txOutcome = async () => { looks++; return { status: 'committed' }; };
  const out = await makeTools(chain, { receiptsDir: mkdtempSync(join(tmpdir(), 'ctp-')), ...noWait }).requestPayment({ order_id: 1 });
  assert.equal(looks, 4);
  assert.match(out, /still committed, not final yet\. Do not send it again/);
  assert.doesNotMatch(out, /safe to/i);
});

test('a refused transaction is reported as refused', async () => {
  const chain = fakeChain();
  chain.send = async () => timedOut();
  chain.txOutcome = async () => ({ status: 'finalized', ok: false, error: 'AgentNotVerified', explain: 'The registry no longer vouches for this agent.' });
  const out = await makeTools(chain, { receiptsDir: mkdtempSync(join(tmpdir(), 'ctp-')), ...noWait }).requestPayment({ order_id: 1 });
  assert.match(out, /the contract refused it \(AgentNotVerified\)/);
});

test('with no transaction to look up, an unpaid order is not called safe to ask again', async () => {
  const chain = fakeChain();
  chain.send = async () => { throw new Error('connection reset'); };
  const out = await makeTools(chain, { receiptsDir: mkdtempSync(join(tmpdir(), 'ctp-')), ...noWait }).requestPayment({ order_id: 1 });
  assert.match(out, /may not have been sent/);
  assert.match(out, /does not show whether this request was decided/);
  assert.match(out, /Do not ask again yet/);
  assert.doesNotMatch(out, /safe to/i);
});

test('an invoice that timed out is looked up; with no transaction, a resend is never called harmless (CTP-04)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctp-inv-'));
  writeFileSync(join(dir, 'inv.pdf'), 'invoice');
  const chain = fakeChain();
  chain.send = async () => timedOut();
  chain.txOutcome = async () => ({ status: 'finalized', ok: true, decisions: [] });
  const out = await makeTools(chain, { invoiceDir: dir, ...noWait }).submitInvoice({ order_id: 1, invoice_file: join(dir, 'inv.pdf'), amount_ccd: '5' });
  assert.match(out, /it is final\. It landed: order #1 now has this invoice/);
  const chain2 = fakeChain();
  chain2.send = async () => { throw new Error('connection reset'); };
  const out2 = await makeTools(chain2, { invoiceDir: dir, ...noWait }).submitInvoice({ order_id: 1, invoice_file: join(dir, 'inv.pdf'), amount_ccd: '5' });
  assert.match(out2, /shows no invoice yet/);
  assert.match(out2, /Do not submit it again yet/);
  assert.doesNotMatch(out2, /harmless|safe to/i);
});

// ---------- F-07: the registry is part of what is verified ----------
const configBytes = (registryIndex) => {
  const b = new Uint8Array(32 + 1 + 8 + 8 + 8);
  const dv = new DataView(b.buffer);
  dv.setBigUint64(33, 60000n, true);
  dv.setBigUint64(41, BigInt(registryIndex), true);
  return b;
};

test('the agent will not sign for an escrow that asks a registry other than Concordium\'s', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctp-'));
  const file = join(dir, 'agent.key');
  writeFileSync(file, TEST_SK, { mode: 0o600 });
  let reachedKeys = false; // the fake account lookup, reached only after the escrow checks
  const client = (registryIndex) => ({
    getInstanceInfo: async () => ({ sourceModule: { moduleRef: 'ab'.repeat(32) }, name: { value: 'init_ctp_escrow' } }),
    invokeContract: async () => ({ tag: 'success', returnValue: { buffer: configBytes(registryIndex) } }),
    getAccountInfo: async () => { reachedKeys = true; throw new Error('stop here'); },
  });
  const fake = createEscrow({ escrow: { index: 1, subindex: 0 }, agent: AGENT, keyFile: file, client: client(99999), verifiedModules: ['ab'.repeat(32)] });
  await assert.rejects(fake.send('execute_payment', executeParams(1, '00'.repeat(32)), 1000), /not Concordium's Agent Registry <12802,0>/);
  assert.equal(reachedKeys, false, 'refused before anything about the key is checked');
  const real = createEscrow({ escrow: { index: 1, subindex: 0 }, agent: AGENT, keyFile: file, client: client(12802), verifiedModules: ['ab'.repeat(32)] });
  // With the official registry it goes past the check (and then stops at this test's fake account).
  await assert.rejects(real.send('execute_payment', executeParams(1, '00'.repeat(32)), 1000), (e) => !/Agent Registry|verified Clear to Pay code/.test(e.message));
});

test('reads and dry runs refuse a look-alike escrow too, not only sends (CTP-03)', async () => {
  let invoked = 0;
  const client = (moduleRef, registryIndex) => ({
    getInstanceInfo: async () => ({ sourceModule: { moduleRef }, name: { value: 'init_ctp_escrow' } }),
    invokeContract: async () => { invoked++; return { tag: 'success', returnValue: { buffer: configBytes(registryIndex) }, events: [] }; },
  });
  const wrongCode = createEscrow({ escrow: { index: 1, subindex: 0 }, agent: AGENT, client: client('cd'.repeat(32), 12802), verifiedModules: ['ab'.repeat(32)] });
  await assert.rejects(wrongCode.viewConfig(), /not running the verified Clear to Pay code/);
  await assert.rejects(wrongCode.simulate('execute_payment', executeParams(1, '00'.repeat(32))), /not running the verified Clear to Pay code/);
  assert.equal(invoked, 0, 'nothing is read from a contract running other code');
  const wrongRegistry = createEscrow({ escrow: { index: 1, subindex: 0 }, agent: AGENT, client: client('ab'.repeat(32), 99999), verifiedModules: ['ab'.repeat(32)] });
  await assert.rejects(wrongRegistry.viewConfig(), /not Concordium's Agent Registry/);
  await assert.rejects(wrongRegistry.simulate('execute_payment', executeParams(1, '00'.repeat(32))), /not Concordium's Agent Registry/);
});

test('the agent will not invoice an order whose supplier is its own account (CTP-02)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ctp-inv-'));
  writeFileSync(join(dir, 'inv.pdf'), 'invoice');
  const chain = fakeChain({ orders: [{ ...order(), supplier: AGENT.owner }] });
  const out = await makeTools(chain, { invoiceDir: dir, ...noWait }).submitInvoice({ order_id: 1, invoice_file: join(dir, 'inv.pdf'), amount_ccd: '5' });
  assert.match(out, /not be independent of the agent/);
  assert.equal(chain.sent.length, 0);
});

test('a send whose answer is lost is looked up by its own hash, never called safe (pre-deploy CTP-03)', async () => {
  const chain = fakeChain({ orders: [{ ...order(), stage: 'x' }] });
  chain.txOutcome = async () => ({ status: 'received' });
  chain.send = async () => { const e = new Error('connection reset'); e.tx = 'cd'.repeat(32); e.sent = 'unknown'; e.expiresAt = Date.UTC(2026, 11, 3, 14, 5); throw e; };
  const tools = makeTools(chain, { ...noWait });
  const out = await tools.requestPayment({ order_id: 1 });
  assert.match(out, /may or may not have been sent/);
  assert.match(out, /cdcdcdcd/);
  assert.match(out, /Do not send it again/);
  assert.match(out, /can only land until 14:05 UTC/);
  assert.doesNotMatch(out, /harmless|safe to (send|ask) again/i);
});
