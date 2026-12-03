// A2A (Agent2Agent) JSON-RPC endpoint for Agent #1287, transport-independent so it can be tested.
// Other agents find it through /.well-known/agent-card.json and send `message/send`.
//
// Two skills:
//   order-status  free: where an order stands on a Clear to Pay escrow, read from the contract.
//   preclear      paid: answered with the x402 payment terms of /api/preclear, never for free, so
//                 the paid check and its price stay in one place.
// Nothing here signs or sends a transaction: an A2A caller can read, never move money.
import { randomUUID } from 'node:crypto';

export const A2A_ERRORS = {
  parse: { code: -32700, message: 'Parse error: the body is not JSON.' },
  request: { code: -32600, message: 'Invalid request: expected a JSON-RPC 2.0 request.' },
  method: { code: -32601, message: 'Method not found. This agent supports message/send.' },
  params: { code: -32602, message: 'Invalid params: send a message with an order number, for example "status of order 1".' },
  task: { code: -32001, message: 'Task not found. This agent answers in a single message and keeps no tasks.' },
  busy: { code: -32000, message: 'Too many requests from this caller. Try again in a minute.' },
  unavailable: { code: -32000, message: 'The escrow could not be read right now. Try again shortly.' },
};

const MAX_TEXT = 2000;
const MAX_ID = 1_000_000_000;

/** The text and data of a message's parts (A2A v0.3: kind 'text' or 'data'). */
function partsOf(message) {
  const parts = Array.isArray(message?.parts) ? message.parts.slice(0, 20) : [];
  const text = parts.filter((p) => p?.kind === 'text' && typeof p.text === 'string').map((p) => p.text).join('\n').slice(0, MAX_TEXT);
  const data = parts.find((p) => p?.kind === 'data' && p.data && typeof p.data === 'object')?.data ?? {};
  return { text, data };
}

const asId = (v) => {
  const n = typeof v === 'string' && /^\d{1,10}$/.test(v.trim()) ? Number(v.trim()) : v;
  return Number.isSafeInteger(n) && n >= 0 && n <= MAX_ID ? n : null;
};

/** Which order, which escrow and which skill a message asks for. */
export function readRequest(message, defaultEscrow) {
  const { text, data } = partsOf(message);
  const order = asId(data.order ?? text.match(/order\s*(?:#|no\.?|number)?\s*(\d{1,10})/i)?.[1]);
  const escrowRaw = data.escrow ?? text.match(/escrow\s*<?\s*(\d{1,10})/i)?.[1];
  const escrow = escrowRaw == null ? defaultEscrow : asId(escrowRaw);
  const skill = data.skill === 'preclear' || data.skill === 'order-status' ? data.skill
    : /pre-?clear|would\b.*\bclear|clear\b.*\bnow|be paid|pay(ment)?\b/i.test(text) ? 'preclear' : 'order-status';
  return { order, escrow, skill };
}

export function makeA2A({ getOrderText, preclearUrl, defaultEscrow, ratePerMinute = 30, now = Date.now }) {
  const seen = new Map();
  function limited(caller) {
    const t = now(), key = caller ?? 'unknown';
    const hits = (seen.get(key) ?? []).filter((x) => t - x < 60_000);
    hits.push(t);
    seen.delete(key);
    seen.set(key, hits);
    // Bounded memory without wiping everyone's history: drop the oldest callers first.
    while (seen.size > 10_000) seen.delete(seen.keys().next().value);
    return hits.length > ratePerMinute;
  }

  const fail = (id, err) => ({ status: 200, body: { jsonrpc: '2.0', id: id ?? null, error: err } });
  const reply = (id, contextId, text, data) => ({
    status: 200,
    body: {
      jsonrpc: '2.0', id,
      result: { kind: 'message', role: 'agent', messageId: randomUUID(), ...(contextId ? { contextId } : {}), parts: [{ kind: 'text', text }, { kind: 'data', data }] },
    },
  });

  return async function handle(raw, { caller } = {}) {
    let req;
    try { req = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return fail(null, A2A_ERRORS.parse); }
    if (!req || typeof req !== 'object' || Array.isArray(req) || req.jsonrpc !== '2.0' || typeof req.method !== 'string') return fail(req?.id, A2A_ERRORS.request);
    const id = typeof req.id === 'string' || typeof req.id === 'number' ? req.id : null;
    if (req.method === 'tasks/get' || req.method === 'tasks/cancel') return fail(id, A2A_ERRORS.task);
    if (req.method !== 'message/send') return fail(id, A2A_ERRORS.method);
    if (limited(caller)) return fail(id, A2A_ERRORS.busy);
    const message = req.params?.message;
    const contextId = typeof message?.contextId === 'string' ? message.contextId.slice(0, 100) : undefined;
    const { order, escrow, skill } = readRequest(message, defaultEscrow);
    if (order == null || escrow == null) return fail(id, A2A_ERRORS.params);

    if (skill === 'preclear') {
      const url = `${preclearUrl}?order=${order}&escrow=${escrow}`;
      return reply(id, contextId,
        `Whether order #${order} would clear right now is a paid check: GET ${url} answers 402 with the x402 payment terms (0.01 CCD on Concordium testnet, gas sponsored). Pay it and the answer is the escrow contract's own dry-run verdict, Cleared or Held with its reasons. Nothing is sent to the escrow. For a free answer on where the order stands, ask for its status.`,
        { skill: 'preclear', order, escrow: { index: escrow, subindex: 0 }, payment: { protocol: 'x402', url, price: '0.01 CCD', network: 'Concordium testnet' } });
    }

    let text;
    try { text = await getOrderText(escrow, order); }
    catch (e) {
      // Our own refusals (not a verified escrow, unknown order) are safe to show; anything else is not.
      if (e?.public) return reply(id, contextId, e.message, { skill: 'order-status', order, escrow: { index: escrow, subindex: 0 }, error: e.code ?? 'refused' });
      return fail(id, A2A_ERRORS.unavailable);
    }
    return reply(id, contextId, `${text}\nThe AI asks; the contract decides. This answer is read from the contract and changes nothing.`,
      { skill: 'order-status', order, escrow: { index: escrow, subindex: 0 } });
  };
}
