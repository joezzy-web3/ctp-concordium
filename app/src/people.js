// People: who acts on this escrow, and changing them without a new escrow.
// - Receiver / approver: add the new counter, then remove the old one (two signatures).
// - Agent: add the new agent (the contract checks it in the Agent Registry), then remove the old.
// - Supplier: register another supplier, paid to its own account; its payout hold starts now.
// - Referee: the default for new orders (no signature); an open order's referee changes on the order.
// - Buyer admin: propose, then the new account accepts from its own wallet (two steps).
// Open orders keep the people named on them; a change applies to new orders.
import { AGENT, ESCROW, isDemo, currentAccount, connect, viewConfig, viewSupplier } from './chain.js';
import { CAST, saveCast } from './cast.js';
import { act } from './act.js';
import { h, fill, icon, chip, short, notice, store } from './ui.js';
import { pack, unpack } from '../../idcheck/src/idlogic.js';

const ADDR = /^[1-9A-HJ-NP-Za-km-z]{50}$/;
const VERIFIED = `ctp:idcheck:${ESCROW.index}`;
const field = (label, input, hint) => h('label.field', h('span', label), input, hint ? h('small.hint', hint) : null);
const input = (props) => h('input', { autocomplete: 'off', spellcheck: 'false', ...props });

/** The public cast as saved in this browser: addresses and names only. */
const castNow = () => ({ buyer: CAST.buyer, receiver: CAST.receiver, approver: CAST.approver, supplier: CAST.supplier, supplierName: CAST.supplierName, agent: CAST.agent, agentId: CAST.agentId, referee: CAST.referee });
function saveAndReload(change) {
  saveCast(ESCROW.index, { ...castNow(), ...change });
  location.reload();
}

/** Accounts the new one must differ from, by what they do. */
function clashes(acct, cfg, skip) {
  const taken = [
    ['buyer admin', cfg.admin], ['receiver', CAST.receiver], ['approver', CAST.approver],
    ['supplier', CAST.supplier], ['agent', CAST.agent], ['referee', CAST.referee],
  ].filter(([what, a]) => a && !skip.includes(what) && a === acct);
  return taken.length ? `That account is already the ${taken[0][0]}. Each job needs its own account.` : null;
}

async function asAdmin(cfg) {
  const me = currentAccount() ?? (await connect().catch(() => null));
  if (me !== cfg.admin) { notice('no', `Only the buyer admin (${short(cfg.admin)}) can change people. Switch to it in the account menu.`); return false; }
  return true;
}

export async function peoplePanel() {
  const cfg = await viewConfig().catch(() => null);
  if (!cfg) return h('section.panel', h('p.err', icon('alert', 16), ' Could not read this escrow right now. Check your connection, then reload.'));
  if (location.hash.split('/')[2] === 'handover') return acceptPanel(cfg);
  if (!isDemo && !CAST.ready) return h('section.panel', h('h3', 'Who acts on this escrow'), h('p', 'This browser has no people list for this escrow yet. ', h('a', { href: '#/start' }, 'List your people'), ' first.'));
  const me = currentAccount();
  const rows = [
    adminRow(cfg),
    agentRow(cfg),
    counterRow(cfg, 'receiver', 'Receiver', 'Counts at the gate.'),
    counterRow(cfg, 'approver', 'Approver', 'Optional second count, inside.'),
    supplierRow(cfg),
    refereeRow(cfg),
  ];
  return h('section.panel.people',
    h('h3', 'Who acts on this escrow'),
    h('p.fine', isDemo
      ? 'On the demo escrow the people stay fixed, so every visitor walks the same flow. On your own escrow, each row here can be changed.'
      : 'Change anyone without a new escrow. A change applies to new orders; open orders finish with the people named on them.'),
    !isDemo && me && me !== cfg.admin ? h('p.hint', icon('alert', 14), ` Connected as ${short(me)}. Only the buyer admin ${short(cfg.admin)} can change people.`) : null,
    h('ul.ready-list.compact.people-list', rows));
}

/** One row: what the job is, who holds it, and (on your own escrow) one action that opens a small form. */
function row(title, who, note, actionLabel, form) {
  const box = form ? h('div.people-form', { hidden: true }, form) : null;
  const btn = box && !isDemo ? h('button.btn.line.small', { type: 'button', 'aria-expanded': 'false', onclick: (e) => {
    box.hidden = !box.hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!box.hidden));
  } }, actionLabel) : null;
  return h('li.ready.people-row',
    h('div.people-who', h('b', title), h('span', who), note ? h('small', note) : null),
    btn, isDemo ? null : box);
}

// ---------- buyer admin ----------
function adminRow(cfg) {
  const pending = cfg.pending_admin;
  const acct = input({ placeholder: 'The new admin’s Concordium account', class: 'mono' });
  const out = h('div');
  const propose = h('button.btn.dark.small', { type: 'button', onclick: async () => {
    const a = acct.value.trim();
    if (!ADDR.test(a)) return notice('no', 'Enter the new admin’s full Concordium account.');
    if (a === cfg.admin) return notice('no', 'That account is already the admin.');
    const c = clashes(a, cfg, ['buyer admin']);
    if (c) return notice('no', c);
    if (!(await asAdmin(cfg))) return;
    const r = await act('propose_admin', a, { pending: 'Proposing the new admin. ', done: 'Proposed. Nothing changes until that account accepts.' });
    if (r.ok) fill(out, await handoverLink(a));
  } }, 'Propose');
  const pendingBox = pending ? h('div.people-pending',
    h('p', chip('wait', 'Waiting'), ` ${short(pending)} has not accepted yet. You stay the admin until it does.`),
    h('div.actions',
      h('button.btn.line.small', { type: 'button', onclick: async (e) => { const b = e.currentTarget; b.replaceWith(await handoverLink(pending)); } }, 'Show the acceptance link'),
      isDemo ? null : h('button.btn.line.small', { type: 'button', onclick: async () => {
        if (!(await asAdmin(cfg))) return;
        const r = await act('propose_admin', cfg.admin, { pending: 'Cancelling the handover. ', done: 'Handover cancelled. You stay the admin.' });
        if (r.ok) location.reload();
      } }, 'Cancel the handover'))) : null;
  return h('li.ready.people-row',
    h('div.people-who', h('b', 'Buyer admin'), h('span', short(cfg.admin)), h('small', 'Creates orders and lists people. Handing over takes two steps: you propose, and the new account accepts from its own wallet, so a typo cannot give the escrow away.'), pendingBox),
    isDemo || pending ? null : (() => {
      const box = h('div.people-form', { hidden: true }, field('New admin', acct), propose, out);
      const btn = h('button.btn.line.small', { type: 'button', onclick: () => { box.hidden = !box.hidden; } }, 'Hand over');
      return [btn, box];
    })());
}

async function handoverLink(to) {
  const payload = await pack({ escrow: ESCROW.index, to, cast: { ...castNow(), buyer: to } });
  const url = `${location.origin}${location.pathname}?escrow=${ESCROW.index}#/buyer/handover/${payload}`;
  const copy = h('button.btn.dark.small', { type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(url); notice('ok', 'Acceptance link copied.'); } catch { prompt('Copy this link:', url); } } }, 'Copy the acceptance link');
  return h('div.result.ok', h('p', `Send this link to the owner of ${short(to)}. They open it, connect that account and accept. The link carries only public addresses, so they also get your people list.`), h('div.actions', copy));
}

/** The people list from a handover link, kept to well-formed public addresses and a short name. */
function cleanCast(c = {}, to) {
  const a = (v) => (typeof v === 'string' && ADDR.test(v) ? v : '');
  return { buyer: to, receiver: a(c.receiver), approver: a(c.approver), supplier: a(c.supplier), supplierName: String(c.supplierName ?? 'Supplier').slice(0, 80), agent: a(c.agent) || AGENT.owner, agentId: Number.isSafeInteger(c.agentId) ? c.agentId : AGENT.id, referee: a(c.referee) };
}

async function acceptPanel(cfg) {
  let p;
  try { p = await unpack(location.hash.split('/')[3] ?? ''); } catch { return h('section.panel', h('h3', 'This link is incomplete'), h('p', 'Ask the current admin to send the acceptance link again.')); }
  if (!ADDR.test(p?.to ?? '')) return h('section.panel', h('h3', 'This link is incomplete'), h('p', 'Ask the current admin to send the acceptance link again.'));
  if (p.escrow !== ESCROW.index) return h('section.panel', h('p.err', `This link is for escrow <${p.escrow},0>, not <${ESCROW.index},0>.`));
  if (cfg.admin === p.to) {
    saveCast(ESCROW.index, cleanCast(p.cast, p.to));
    return h('section.panel', h('p', chip('ok', 'Done'), ` ${short(p.to)} is the admin of this escrow.`), h('a.btn.dark.small', { href: '#/buyer' }, 'Open the dashboard'));
  }
  if (cfg.pending_admin !== p.to) return h('section.panel', h('h3', 'This handover is no longer open'), h('p', `The admin ${short(cfg.admin)} cancelled it or proposed another account. Ask them for a new link.`));
  const me = currentAccount();
  const accept = h('button.btn.gold', { type: 'button', onclick: async () => {
    const who = currentAccount() ?? (await connect().catch(() => null));
    if (who !== p.to) return notice('no', `Connect the account ${short(p.to)}. Only it can accept.`);
    const r = await act('accept_admin', undefined, { pending: 'Accepting. ', done: 'You are now the buyer admin of this escrow.' });
    if (r.ok) { saveCast(ESCROW.index, cleanCast(p.cast, p.to)); location.hash = '#/buyer'; location.reload(); }
  } }, 'Accept and become the admin');
  return h('section.panel',
    h('h3', 'Become the buyer admin'),
    h('p', `${short(cfg.admin)} proposes ${short(p.to)} as the new buyer admin of escrow <${ESCROW.index},0>. Once you accept, you create its orders and list its people, and ${short(cfg.admin)} can no longer.`),
    me && me !== p.to ? h('p.err', `Your wallet is connected as ${short(me)}. Switch to ${short(p.to)} first.`) : null,
    accept);
}

// ---------- agent ----------
function agentRow(cfg) {
  const acct = input({ placeholder: 'Your agent’s account', class: 'mono' });
  const id = input({ placeholder: 'Agent ID in the registry', inputMode: 'numeric' });
  const ours = CAST.agent !== AGENT.owner
    ? h('button.btn.line.small', { type: 'button', onclick: () => { acct.value = AGENT.owner; id.value = String(AGENT.id); } }, `Use Agent #${AGENT.id} (Clear to Pay’s Claude agent)`)
    : null;
  const go = h('button.btn.dark.small', { type: 'button', onclick: async () => {
    const a = acct.value.trim(), n = id.value.trim();
    if (!ADDR.test(a) || !/^\d{1,15}$/.test(n)) return notice('no', 'Enter the agent’s account and its ID in the registry.');
    if (a === CAST.agent && Number(n) === CAST.agentId) return notice('no', 'That is already your agent.');
    const c = clashes(a, cfg, ['agent']);
    if (c) return notice('no', c);
    if (!(await asAdmin(cfg))) return;
    const r = await act('add_agent', { account: a, agent_token_id: Number(n) }, { pending: 'Adding the new agent. ', done: `The contract checked Agent #${n} in the Concordium registry and accepted it.` });
    if (!r.ok) return;
    if (CAST.agent && CAST.agent !== a) await act('remove_agent', CAST.agent, { pending: 'Removing the old agent. ', done: `Agent #${CAST.agentId} removed. It can no longer submit invoices or ask for payment.` });
    saveAndReload({ agent: a, agentId: Number(n) });
  } }, 'Replace the agent');
  return row('AI agent', `Agent #${CAST.agentId} · ${short(CAST.agent)}`,
    'Submits invoices and asks for payment; the contract decides. A removed agent can no longer act, even on open orders: the supplier can still send its own invoice and ask for its payment.',
    'Replace', [ours ? h('div.actions.quick', ours) : null, h('div.form-grid.two', field('New agent’s account', acct), field('Agent ID', id)), go]);
}

// ---------- receiver / approver ----------
function counterRow(cfg, key, role, job) {
  const now = CAST[key];
  const acct = input({ placeholder: `The new ${role.toLowerCase()}’s Concordium account`, class: 'mono' });
  const go = h('button.btn.dark.small', { type: 'button', onclick: async () => {
    const a = acct.value.trim();
    if (!ADDR.test(a)) return notice('no', `Enter the new ${role.toLowerCase()}’s full Concordium account.`);
    if (a === now) return notice('no', `That account is already the ${role.toLowerCase()}.`);
    const c = clashes(a, cfg, [role.toLowerCase()]);
    if (c) return notice('no', c);
    if (!(await asAdmin(cfg))) return;
    const r = await act('add_signer', { account: a, role: { [role]: [] }, person_tag: { None: [] }, id_audit: { None: [] } }, { pending: `Adding the new ${role.toLowerCase()}. `, done: `${short(a)} is your ${role.toLowerCase()} for new orders.` });
    if (!r.ok) return;
    if (now) await dropCounter(now, role);
    saveAndReload({ [key]: a });
  } }, now ? `Replace the ${role.toLowerCase()}` : `Add an ${role.toLowerCase()}`);
  const remove = key === 'approver' && now ? h('button.btn.line.small', { type: 'button', onclick: async () => {
    if (!(await asAdmin(cfg))) return;
    if (await dropCounter(now, role)) saveAndReload({ approver: '' });
  } }, 'Remove the approver') : null;
  return row(role, now ? short(now) : 'Not named', job,
    now ? 'Replace' : 'Add',
    [field(`New ${role.toLowerCase()}`, acct, 'Then ask them for an ID check below, so the contract can refuse an order that names the same person twice.'), h('div.actions', go, remove)]);
}

async function dropCounter(acct, role) {
  const r = await act('remove_signer', acct, { pending: `Removing the old ${role.toLowerCase()}. `, done: `${short(acct)} can no longer be named on new orders. Open orders that name them still count with them.` });
  if (r.ok) store.set(VERIFIED, store.get(VERIFIED, []).filter((v) => v.account !== acct));
  return r.ok;
}

// ---------- supplier ----------
function supplierRow(cfg) {
  const name = input({ placeholder: 'Supplier name' });
  const acct = input({ placeholder: 'Supplier’s Concordium account', class: 'mono' });
  const go = h('button.btn.dark.small', { type: 'button', onclick: async () => {
    const a = acct.value.trim();
    if (!ADDR.test(a)) return notice('no', 'Enter the supplier’s full Concordium account.');
    const c = clashes(a, cfg, ['supplier']);
    if (c) return notice('no', c);
    if (!(await asAdmin(cfg))) return;
    const known = await viewSupplier(a).catch(() => undefined);
    if (!known) {
      const r = await act('register_supplier', { supplier: a, payout: a }, { pending: 'Registering the supplier. ', done: 'Supplier registered, paid to its own account. Its payout hold started now.' });
      if (!r.ok) return;
    }
    saveAndReload({ supplier: a, supplierName: name.value.trim() || 'Supplier' });
  } }, 'Add and use for new orders');
  return row('Supplier', `${CAST.supplierName} · ${short(CAST.supplier)}`,
    'Paid to its own account. Only the supplier can choose another payout account, from its own wallet. You can still type any registered supplier on a new order.',
    'Add another', [h('div.form-grid.two', field('Name', name), field('Account', acct)), go]);
}

// ---------- referee ----------
function refereeRow(cfg) {
  const acct = input({ placeholder: 'An independent account, for example an inspector', class: 'mono' });
  const go = h('button.btn.dark.small', { type: 'button', onclick: () => {
    const a = acct.value.trim();
    if (!ADDR.test(a)) return notice('no', 'Enter the referee’s full Concordium account.');
    const c = clashes(a, cfg, ['referee']);
    if (c) return notice('no', c);
    saveAndReload({ referee: a });
  } }, 'Use for new orders');
  return row('Referee', CAST.referee ? short(CAST.referee) : 'Not named',
    'Settles a disputed delivery. This is the default on new orders, so no signature. For an open order, change it on the order: both sides must agree.',
    'Change', [field('New default referee', acct), go]);
}
