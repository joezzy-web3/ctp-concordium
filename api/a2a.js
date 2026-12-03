// Vercel function: POST /api/a2a, the A2A (Agent2Agent) JSON-RPC endpoint of Agent #1287.
// Its Agent Card is /.well-known/agent-card.json. Read-only: it never signs or sends anything.
import { readFileSync } from 'node:fs';
import { createEscrow } from '../mcp/escrow.js';
import { makeTools } from '../mcp/tools.js';
import { makeA2A } from '../x402/a2a.js';

const chainSrc = readFileSync(new URL('../app/src/chain.js', import.meta.url), 'utf8');
const defaultEscrow = Number(chainSrc.match(/CTP_ESCROW \?\? (\d+)/)[1]);
const [, agentId, badge, owner] = chainSrc.match(/AGENT = \{ id: (\d+), badge: '([^']+)', owner: '([^']+)' \}/);
const verifiedModules = [...chainSrc.match(/VERIFIED_MODULES = \[([^\]]*)\]/)[1].matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]);
const agent = { id: Number(agentId), badge, owner };
const PRECLEAR_URL = 'https://cleartopay-concordium.vercel.app/api/preclear';

const tools = new Map();
function toolsFor(index) {
  if (!tools.has(index)) {
    if (tools.size > 50) tools.clear();
    tools.set(index, { chain: createEscrow({ escrow: { index, subindex: 0 }, agent, verifiedModules }) });
  }
  const t = tools.get(index);
  t.tools ??= makeTools(t.chain);
  return t;
}

async function getOrderText(index, order) {
  const { chain, tools: tl } = toolsFor(index);
  try {
    // Only escrows running the verified Clear to Pay code with Concordium's Agent Registry.
    await chain.checkVerified();
    return await tl.getOrder({ order_id: order });
  } catch (e) {
    // The verification refusal and the contract's own errors (for example UnknownOrder) are
    // ours to show; a network or library error is not echoed.
    if (/^Escrow <\d+,\d+> /.test(e?.message ?? '')) throw Object.assign(new Error(e.message.replace('so this agent will not sign for it. Nothing was sent.', 'so this agent will not read it.')), { public: true, code: 'not_verified' });
    if (e?.code === 'UnknownOrder') throw Object.assign(new Error(`There is no order #${order} on escrow <${index},0>.`), { public: true, code: 'UnknownOrder' });
    throw e;
  }
}

const handle = makeA2A({ getOrderText, preclearUrl: PRECLEAR_URL, defaultEscrow });

export default async function handler(req, res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'content-type');
  if (req.method === 'OPTIONS') { res.setHeader('access-control-allow-methods', 'POST, OPTIONS'); res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).setHeader('allow', 'POST').json({ error: 'method_not_allowed', agentCard: '/.well-known/agent-card.json' }); return; }
  // Vercel sets these itself and overwrites any value a caller sends; never trust a
    // caller-chosen prefix (re-review 3 Dec CTP-05).
    const caller = String(req.headers['x-real-ip'] ?? req.headers['x-vercel-forwarded-for'] ?? '').trim() || String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() || undefined;
  // Vercel parses JSON bodies; a body it could not parse arrives as a string.
  const out = await handle(req.body, { caller });
  res.status(out.status).json(out.body);
}
