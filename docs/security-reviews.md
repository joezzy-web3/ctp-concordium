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

A second, independent review of the v9 code (commit `a66052a`) confirmed F-01, F-03, F-05, F-06, F-08, F-09, F-10, E and the backstop as fixed, found no path for an outsider to redirect funds, skip the supplier's approval or pay twice, and raised five narrower points. All are handled; CTP-02 needed a contract change, made in v10.

| Point | What it found | What we did | Tests |
|---|---|---|---|
| CTP-01 | An early Delivered ruling keeps a later agreed date, so "one week, no more" over-stated it | Design choice, now stated exactly: the later of the agreed date and one week after the ruling, never longer | `an_early_delivered_ruling_keeps_the_agreed_date_and_nothing_later` |
| CTP-02 | The contract allows the same account as supplier and agent, so the agent could approve its own invoice if a buyer set it up that way | Fixed in the contract in v10 (`AgentIsSupplier`); the app and the MCP agent refuse it too | `the_agent_and_the_supplier_are_never_one_account`, `the agent will not invoice an order whose supplier is its own account (CTP-02)` |
| CTP-03 | The registry check (F-07) covered sends, not every read and dry run; the app's start page could set up an unverified escrow | Every MCP read and dry run is checked first; the start page offers setup only on a verified escrow | `reads and dry runs refuse a look-alike escrow too, not only sends (CTP-03)` |
| CTP-04 | With no transaction to look up, a timed-out invoice was called harmless to resend | It now says the outcome is unknown, asks for a check a minute later, and never calls a resend harmless | `an invoice that timed out is looked up; with no transaction, a resend is never called harmless (CTP-04)` |
| CTP-05 | Rate limits took the first `x-forwarded-for` value | They use the address Vercel sets (`x-real-ip`; Vercel overwrites forwarding headers), and the A2A limiter drops its oldest callers instead of forgetting everyone | `A2A over HTTP: the caller is who Vercel says…`, `A2A: the limiter drops the oldest callers…` |

It also flagged wording: "two independent people" is now "two different accounts, one on each side" (ID checks prove the buyer's counters are different people), and "the supplier's own payout account" is now "the payout account the supplier set, after its hold".

## Pre-deploy reviews of v10 (3 Dec)

Before deploying v10, two more independent reviews read the code at `6b3c0ae`, contract first. Both found no way to pay the wrong party, pay twice, skip the supplier's approval or bypass the registry, and confirmed CTP-02 fixed in the contract. Everything they raised that needed a contract change went into v10 before it was deployed.

| Point | What it found | What we did | Tests |
|---|---|---|---|
| V10-01 / CTP-06 | The contract let the buyer admin also be the supplier or one of its own counters (the app refused it, the contract did not) | Enforced in the contract: `BuyerIsSupplier`, and the admin is never the receiver or approver | `the_buyer_admin_is_never_the_supplier_or_one_of_its_own_counters` |
| V10-02 | Withdrawing a pending referee proposal emitted no event | `RefereeProposalCleared` | `withdrawing_a_referee_proposal_is_on_the_record` |
| Tests | No test forced a failed transfer, or checked a deadline to the millisecond | Added | `a_failed_payout_transfer_pays_nothing_and_changes_nothing`, `the_invoice_deadline_is_inclusive_to_the_millisecond` |
| CTP-04 | The app showed the owner's proof as "a verified adult" from the file's shape, before checking it against the chain | The identity page checks the proof against the chain by itself and shows the claims as pending until it passes; other pages say "published a proof" until it has been checked | `app/src/agentid.js` |
| CTP-03 | With no transaction hash, a resend could be suggested after a minute, while a sent transaction can land for 5 minutes | The MCP server now computes the transaction hash before sending, so a lost answer is always looked up by its hash, with the time after which it can no longer land | `a send whose answer is lost is looked up by its own hash, never called safe (pre-deploy CTP-03)` |
| CTP-05 | Rate limits trust the hosting edge's caller address | Kept, and stated as a deployment requirement in the threat model | |
| CTP-01 | The ruling deadline is the later of the agreed date and a week after the ruling | Confirmed as the intended policy and stated that way everywhere | `an_early_delivered_ruling_keeps_the_agreed_date_and_nothing_later` |

## Final review before deploy (3 Dec)

The exact code deployed as v10 (commit `8fd9f59`) was reviewed once more by two independent reviewers, the contract first. Both answered **GO, no blocking findings**: no way to pay anyone but the supplier's payout account, pay more than the escrow or twice, pay without the blind counts (or a referee's ruling), the supplier's approval of the exact invoice, or a valid agent; no refund to anyone but the funder; no path that locks money for ever. Their non-blocking notes:

- An admin handover passes buyer-side authority on existing orders to the new admin. This is a design choice, stated in the threat model.
- Retire the v9 module from the app's trusted list once v10 is live. Done.
- More boundary tests: a failed transfer leaves no Decision event, and the deadline is checked on every invoice entry point. Planned.
