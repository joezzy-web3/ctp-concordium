// Read-only: lists the testnet's protocol-level tokens (PLTs), and for each account you pass,
// its balance and allow-list status for one token. No keys, no transactions.
//   node tools/plt/probe.mjs [TOKEN] [ACCOUNT ...]
//   node tools/plt/probe.mjs EUDemo 3QZd... 3Mqk...
import { ConcordiumGRPCWebClient } from '@concordium/web-sdk/grpc';
import { AccountAddress } from '@concordium/web-sdk';
import { TokenId, Token, Cbor } from '@concordium/web-sdk/plt';

const node = new ConcordiumGRPCWebClient('https://grpc.testnet.concordium.com', 20000);
const [want = 'EUDemo', ...accounts] = process.argv.slice(2);
const show = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x));

const ids = [];
for await (const t of node.getTokenList()) ids.push(t.toString());
console.log(`Tokens on testnet (${ids.length}): ${ids.join(', ')}`);

const match = ids.find((x) => x.toLowerCase() === want.toLowerCase());
if (!match) { console.log(`No token called ${want}.`); process.exit(0); }
const token = await Token.fromId(node, TokenId.fromString(match));
console.log(`\n${match}: decimals ${token.info.state.decimals}, module state ${show(token.moduleState)}`);

for (const a of accounts) {
  try {
    const info = await node.getAccountInfo(AccountAddress.fromBase58(a));
    const entry = info.accountTokens.find((t) => t.id.toString().toLowerCase() === match.toLowerCase());
    if (!entry) { console.log(`${a.slice(0, 8)}…: holds no ${match}, not on its allow list`); continue; }
    let state = {};
    try { state = entry.state.moduleState ? Cbor.decode(entry.state.moduleState, 'TokenModuleAccountState') : {}; } catch { state = { note: 'could not decode module state' }; }
    console.log(`${a.slice(0, 8)}…: balance ${entry.state.balance.toString()}, allow list ${state.allowList === true ? 'YES' : 'no'}${state.denyList ? ', DENY LIST' : ''}`);
  } catch (e) { console.log(`${a.slice(0, 8)}…: ${e.message}`); }
}
