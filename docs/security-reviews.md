# Security reviews of the Concordium build

Every review, what it found, what changed and the test that proves it. The README keeps the short timeline; this page has the detail. Earlier reviews (19–25 Nov) are in the README timeline and the [proof log](testnet-proof.md); the NEAR reviews are in the [NEAR repo](https://github.com/joezzy-web3/clear-to-pay#security-review).

## 3 Dec review (escrow v9)

An independent review of the whole repository on 3 Dec found two High and eight Medium issues. Neither High could pay the wrong party (the supplier's own approval of the exact invoice and the payout rules still held), but each broke a stated rule, so both are fixed in the contract and v9 replaces v8. Every fix has tests on each path that reaches it.

| Finding | What was wrong | Fix | Tests |
|---|---|---|---|
| F-01 High | The registry check ran only when the agent itself asked for payment, not the supplier or buyer | Every payment decision on an agent's invoice re-checks the agent in the registry, whoever asks. If it fails, only the supplier may take over an invoice it approved (`InvoiceTakenOver`), so a buyer cannot lock money by revoking its own agent, a hole the review's own suggested fix would have opened | `a_revoked_agents_invoice_is_never_paid_as_the_agents_whoever_asks`, `the_buyer_cannot_lock_an_approved_payment_by_revoking_its_agent_after_the_date` and 4 more |
| F-02 High | After a referee's Delivered ruling the invoice deadline was never enforced | The ruling gives the supplier until the later of the agreed date and one week after the ruling, and never longer | `a_delivered_ruling_gives_one_week_to_invoice_and_no_more`, `an_early_delivered_ruling_keeps_the_agreed_date_and_nothing_later` and 2 more |
| F-03 | An x402 payment was not tied to the order it paid for | A payment naming another question is refused before it is verified or settled | `a payment made for one order is never spent on another order’s answer (F-03)` |
| F-04 | After a timeout the MCP server could call a decided (Held) request safe to repeat | It looks up the transaction and reports the decision; an unknown outcome is never called safe | 5 tests in `test/mcp.test.js` |
| F-05 | The owner proof check looked for the word "dob" rather than an age proof | It requires the real age-18 statement on the account credential; the signer flow checks it too | `only a real age-18 proof on the account credential counts (audit 3 Dec F-05)` |
| F-06 | Hex IPv4-mapped IPv6 addresses slipped past the SSRF guard | A full IPv6 parser covers mapped, 6to4, NAT64, Teredo and zone-id forms | `every spelling of a mapped or embedded private address is refused (audit 3 Dec F-06)` |
| F-07 | Another instance of the verified code could be created with a fake registry | The app and MCP server open or sign for an escrow only if it asks Concordium's registry `<12802,0>`; the mainnet build pins it in the contract | `the agent will not sign for an escrow that asks a registry other than Concordium's` |
| F-08 | The first test console used an old count seal and showed the wrong address | Retired; the app does all of it | `console/index.html` |
| F-09 | The pre-clear fee could be taken before an answer was ready | The answer is worked out first; if the contract cannot be asked, nothing is charged | `if the contract cannot be asked, nothing is charged (F-09)` |
| F-10 | The docs said the contract verifies signer ID proofs | The app verifies them before the buyer records the fingerprint; the docs now say exactly that | [THREAT_MODEL.md](THREAT_MODEL.md#scope-design-choices-and-what-protects-the-user) |
| E | An agent could invoice before the supplier accepted | No invoice before acceptance | `no_invoice_before_the_supplier_accepts` |

Also in v9: a new order needs an agent that checks out in the registry that day, and a dispute that nobody settles can be returned to its funder 90 days after the date (`backstop_refund`), so no money is locked for ever.

## Re-review of v9 (3 Dec)

A second, independent review of the v9 code (commit `a66052a`) confirmed F-01, F-03, F-05, F-06, F-08, F-09, F-10, E and the backstop as fixed, found no path for an outsider to redirect funds, skip the supplier's approval or pay twice, and raised five narrower points. All are handled; the contract on-chain is unchanged.

| Point | What it found | What we did | Tests |
|---|---|---|---|
| CTP-01 | An early Delivered ruling keeps a later agreed date, so "one week, no more" over-stated it | Design choice, now stated exactly: the later of the agreed date and one week after the ruling, never longer | `an_early_delivered_ruling_keeps_the_agreed_date_and_nothing_later` |
| CTP-02 | The contract allows the same account as supplier and agent, so the agent could approve its own invoice if a buyer set it up that way | The app refuses that setup and the MCP agent refuses to invoice such an order; the mainnet build pins it in the contract. Payment still needs the buyer's own receiver to count, is fixed to the escrowed amount and goes only to the supplier's payout | `the agent will not invoice an order whose supplier is its own account (CTP-02)` |
| CTP-03 | The registry check (F-07) covered sends, not every read and dry run; the app's start page could set up an unverified escrow | Every MCP read and dry run is checked first; the start page offers setup only on a verified escrow | `reads and dry runs refuse a look-alike escrow too, not only sends (CTP-03)` |
| CTP-04 | With no transaction to look up, a timed-out invoice was called harmless to resend | It now says the outcome is unknown, asks for a check a minute later, and never calls a resend harmless | `an invoice that timed out is looked up; with no transaction, a resend is never called harmless (CTP-04)` |
| CTP-05 | Rate limits took the first `x-forwarded-for` value | They use the address Vercel sets (`x-real-ip`; Vercel overwrites forwarding headers), and the A2A limiter drops its oldest callers instead of forgetting everyone | `A2A over HTTP: the caller is who Vercel says…`, `A2A: the limiter drops the oldest callers…` |

It also flagged wording: "two independent people" is now "two different accounts, one on each side" (ID checks prove the buyer's counters are different people), and "the supplier's own payout account" is now "the payout account the supplier set, after its hold".
