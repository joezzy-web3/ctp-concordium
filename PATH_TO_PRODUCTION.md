# Path to production

Clear to Pay runs end to end on Concordium testnet today: a buyer locks money in escrow, two people count the delivery blind, counters prove with Concordium ID, Agent #1287 submits the invoice over MCP, and the contract pays only when every rule passes. A request that fails a rule is recorded as **Held** on-chain; the same request **Clears** once the rule is met.

Each step below extends that working system. None of them changes the core rule: **the AI asks, the contract decides.**

## 1. An independent audit, then mainnet

**Today:** escrow v9 has been through six external AI reviews (19, 20, 21, 24 and 25 Nov, and a whole-repository review on 3 Dec). Every finding that can move or lock money is fixed and tested; the rest are design choices (`contract/DESIGN.md`) or listed below as before-mainnet work. 26 rule tests and 80 end-to-end tests run on the compiled contract in CI. Every deployed module is a verifiable build that anyone can rebuild and match on-chain.

**Next:**
- A human security audit of the escrow contract, scoped to the payment rules and the registry check.
- Deploy the same verifiable build to mainnet, with Agent #1287's mainnet counterpart registered in the Concordium agent registry. Only the init parameters change.
- Build with the contract's `mainnet` feature, which already raises the minimum payout hold to 24 hours. On testnet the app defaults to 72 hours and offers 1 minute only as a labelled test setting; on mainnet no escrow can be created with a hold short enough to rush a new payout account.
- Pin Concordium's mainnet Agent Registry address in the contract itself. On testnet the app and the MCP server refuse any escrow that asks a registry other than `<12802,0>`, so a copy of the verified code pointed at a fake registry is never opened or signed for.
- Tie each paid pre-clear answer to its payment, so a caller who paid but lost the connection can fetch the same answer again without paying twice. Today the answer is worked out before the fee is taken, and nothing is charged if the contract cannot be asked.
- Alert people, not just screens. A payout-account change is already flagged in the app and to the agent; production adds email or push alerts from an indexer, so the supplier and buyer hear about it within the hold.
- Encrypt the ID-check answer for the buyer's page (a one-time key from the buyer's browser), so the link a counter sends back carries only ciphertext, and derive the ID salt from fresh randomness kept in the buyer's backup instead of from a wallet signature. Today the answer travels as a link the counter sends privately, the app deletes it once recorded and after 24 hours if not, and only a salted fingerprint goes on-chain.
- Start with a per-order cap during the pilot, raised as order history builds.

**What protects users in the meantime:** the testnet build already refuses by default. If the contract cannot read the registry, or anything is missing, the request is Held, never paid. A dispute that nobody settles can be returned to its funder 90 days after the date, so no money is locked for ever.

## 2. Stablecoin payouts

**Today:** escrow holds and releases CCD, and every rule is enforced on that CCD.

**Next:** pay suppliers in a Concordium protocol-level stablecoin (PLT) as contracts gain stablecoin custody. The escrow logic stays the same: what changes is the asset locked at order time and released at Cleared. Buyers and suppliers price in stable money, which is what procurement teams expect.

## 3. Sponsored fees for counters

**Today:** the receiver and the supplier's rep each sign from their own Concordium account, which needs a little CCD for fees.

**Next:** use sponsored transactions so the buyer pays the counters' fees. A storekeeper at the gate needs a wallet and an identity, never a CCD balance. Signatures stay theirs, so the protection does not change.

## 4. Every company on its own escrow

**Today:** any company starts its own escrow in the app in three steps: create it from the verified module (one wallet approval; that account becomes its buyer admin), list its own receiver, approver, supplier and agent, and order. Each escrow is its own contract, so every buyer's money, orders and people are fully separate. The app only opens escrows running the verified Clear to Pay code.

**Next:** a shared escrow where many buyers keep isolated order books in one contract, for procurement platforms that onboard companies without a deployment each.

## 5. Checks that scale with the risk of the order

**Today:** ID checks and the approver are already optional. A counter proves once and stays on the escrow's signer list.

**Next:** buyer-level policies set per supplier or per amount, for example "ID-checked counters for orders over a set amount", so high-volume, low-value orders stay fast and high-value ones get every check automatically.

## 6. Agents from any stack

**Today:** the MCP server lets any MCP client work the escrow as Agent #1287: read orders, dry-run a payment, submit an invoice, ask for payment. Agent #1287 is linked through CIS-8 to the Clear to Pay agent on NEAR.

**Next:**
- Connect purchasing systems (ERP and accounting tools) through the same MCP tools, so purchase orders and invoices flow in from the systems companies already use.
- **Live today:** the agent already charges a per-check fee over x402 (the pre-clear service, sponsored payments, our own facilitator). Next: price it in a PLT stablecoin (the package already supports USDR on testnet), add more paid checks (counterparty badges, invoice duplicates across escrows), and run the facilitator as its own service with monitoring and platform rate limits, as a revenue line separate from supplier money. The sponsor account that pays the gas holds only a few CCD at a time, so the most an abusive caller can cost is that float.
- Keep extending the cross-chain identity: the same operator proving one agent across the chains Clear to Pay runs on.
- **Hire the agent (26 Nov):** Agent #1287's card (v1.1.0) lists the paid pre-clear as an x402 skill with its endpoint and price, so other agents can find it through the registry and hire it per request; the answer carries the contract's verdict and the checklist behind it. Next: more paid checks (for example, has this invoice already been used on another escrow).
- **Live today:** the agent's owner has proven with Concordium ID that they are a verified adult and where they live, anchored on-chain and checkable by anyone (app and MCP). Next: move this onto Concordium's native Agent IDP when it ships, so the agent carries the delegated attributes itself; let a business owner prove its legal name and registration the same way; and let the contract or the supplier's policy require such a proof before an agent may invoice.

## 7. A first pilot

Run with one buyer and its regular suppliers on a recurring order, such as weekly food supplies to a warehouse:
- Week 1: orders run in parallel with the existing approval process, and the receipts are compared.
- After that: Clear to Pay becomes the payment path for that supplier, with the existing process as the fallback.
- Measure the share of payments Cleared first time, the time from delivery to payment, and how many requests were Held and why.

## 8. An audit trail buyers can hand to a regulator

The EU AI Act's [Article 12](https://artificialintelligenceact.eu/article/12/) asks high-risk AI systems to keep automatic, lifetime logs that make their working traceable. Those duties apply from 2 December 2027 under the amended [Regulation (EU) 2024/1689](https://eur-lex.europa.eu/eli/reg/2024/1689/oj). Supplier payments are not on the high-risk list, but it is the clearest public standard for what an AI audit trail should show, and Clear to Pay keeps that record by design:

| Article 12 asks for | Clear to Pay keeps, live on testnet |
|---|---|
| Automatic logs over the system's lifetime | Every step is a contract event on Concordium, written as it happens. Nobody can edit or delete it, the buyer and the agent included. |
| Logs that identify situations that may present a risk | Every **Held** decision records its reason on-chain: counts that don't match, an invoice the supplier hasn't approved, a payout change still inside its hold. |
| Monitoring by the business that runs the system | The buyer dashboard and Judge mode read the record live from the contract, and anyone can check it on CCDScan or CCDExplorer. |
| The identity of the people who verified the results | Each count is signed by a named counter who proved with Concordium ID, in zero knowledge, that they are a real verified adult; the supplier signs its approval of the amount; the agent is named in the Concordium Agent Registry. |

Next: an export of one order's full record (events, signers and the contract's reasons) as a single file a buyer can hand to an auditor, and a mapping reviewed by an EU AI Act specialist before any compliance claim is made.

## Where to check the work

- Escrow `<13222,0>` on [CCDExplorer](https://ccdexplorer.io/testnet/instance/13222/0) and [CCDScan](https://testnet.ccdscan.io/?dentity=contract&dcontractAddressIndex=13222&dcontractAddressSubIndex=0)
- Contract rules and design: [contract/DESIGN.md](contract/DESIGN.md)
- Signer identity design: [docs/F01_SIGNER_IDENTITY.md](docs/F01_SIGNER_IDENTITY.md)
- MCP server: [mcp/README.md](mcp/README.md)
