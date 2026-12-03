// Shared dashboard pieces for every role's space: the sidebar with sections, the three
// tiles, the "who acts next" list, the readiness rows and the payout-hold ring.
// The buyer dashboard set the look; supplier, signer and referee reuse it here.
import { ESCROW, isDemo, currentAccount } from './chain.js';
import { microToCcd } from './codec.js';
import { h, icon, chip, short, countdown, fill } from './ui.js';

export const CONTRACT_URL = `https://testnet.ccdscan.io/?dcount=1&dentity=contract&dcontractAddressIndex=${ESCROW.index}&dcontractAddressSubIndex=${ESCROW.subindex}`;

/** Sidebar with the person, the sections of their space, and the escrow link.
 *  items: [[sub, label, icon]]; '' is the dashboard. */
export function navSide({ initial, title, role, items, cur, note }) {
  const me = currentAccount();
  const item = ([key, label, ico]) => h('a', { href: `#/${role}${key ? `/${key}` : ''}`, class: cur === key ? 'on' : null, 'aria-current': cur === key ? 'page' : null }, icon(ico, 18), label);
  return h('aside.side',
    h('div.who', h('span.avatar', initial), h('div', h('b', title), h('span.mono', me ? short(me) : 'Not connected'))),
    h('nav', { 'aria-label': `${title} sections` }, items.map(item)),
    note ? h('p.side-note', note) : null,
    h('div.side-foot', h('a', { href: CONTRACT_URL, target: '_blank', rel: 'noopener' }, `Escrow <${ESCROW.index},${ESCROW.subindex}>`, icon('external', 14)), h('a.side-switch', { href: '#/start' }, isDemo ? 'Start your own escrow' : 'Switch escrow')));
}

export const tile = (cls, label, value, foot) => h(`div.tile.${cls}`, h('span', label), h('b.num', value), h('small', foot));

/** A readiness row: tone ok | hold | no. */
export const row = (tone, title, text, extra) => h('li.ready', h(`span.ready-ico.${tone}`, icon(tone === 'ok' ? 'check' : tone === 'hold' ? 'clock' : 'alert', 16)), h('div', h('b', title), h('span', text), extra));

export const ccd = (micro) => `${microToCcd(micro)} CCD`;
export const sum = (list) => list.reduce((x, o) => x + o.amount, 0n);
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const SORTS = [
  ['next', 'Default'],
  ['new', 'Newest first'],
  ['old', 'Oldest first'],
  ['high', 'Amount: high to low'],
  ['low', 'Amount: low to high'],
];
const SHORT = { next: 'Sort', new: 'Newest', old: 'Oldest', high: 'Largest', low: 'Smallest' };
const byAmount = (a, b) => (a.o.amount < b.o.amount ? -1 : a.o.amount > b.o.amount ? 1 : 0);
const ORDER_BY = {
  next: () => 0,
  new: (a, b) => b.o.id - a.o.id,
  old: (a, b) => a.o.id - b.o.id,
  high: (a, b) => byAmount(b, a) || b.o.id - a.o.id,
  low: (a, b) => byAmount(a, b) || a.o.id - b.o.id,
};

/** A list with a small sort menu. The menu opens and closes on its button, closes when a choice
 *  is made, on Escape, on a click or focus elsewhere, and when the page changes. Sorting is
 *  only for this view: leaving the page shows the default order again.
 *  entries: [{ o, ... }]; item(entry) renders one <li>. Returns [menu or null, list]. */
export function sortable(entries, item, label = 'orders') {
  const list = h('ul.attn-list');
  let key = 'next';
  const draw = () => fill(list, [...entries].sort(ORDER_BY[key]).map(item));
  draw();
  if (entries.length < 2) return [null, list];
  const menu = h('details.sort');
  const close = () => { menu.open = false; };
  const opts = SORTS.map(([k, text]) => h('button', {
    type: 'button', role: 'menuitemradio', 'aria-checked': String(k === key),
    onclick: () => { key = k; draw(); opts.forEach((b, i) => b.setAttribute('aria-checked', String(SORTS[i][0] === key))); fill(summary, icon('sort', 16), SHORT[k]); close(); summary.focus(); },
  }, icon('check', 14), text));
  const summary = h('summary', { 'aria-label': `Sort ${label}` }, icon('sort', 16), 'Sort');
  menu.append(summary, h('div.sort-menu', { role: 'menu', 'aria-label': `Sort ${label}` }, opts));
  const away = (e) => {
    if (!menu.isConnected) { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away); window.removeEventListener('hashchange', close); return; }
    if (!menu.contains(e.target)) close();
  };
  document.addEventListener('pointerdown', away);
  document.addEventListener('focusin', away);
  window.addEventListener('hashchange', close, { once: true });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { close(); summary.focus(); } });
  return [menu, list];
}

/** "Who acts next" list. entries: { o, what, tone, label, mine } — mine marks the ones this person must act on. */
export function attnPanel(title, href, linkText, entries, empty) {
  const [menu, list] = sortable(entries, (e) => h('li', { class: e.mine ? 'yours' : null },
    h('a', { href },
      h('span.order-id.num', `#${e.o.id}`),
      h('span.attn-what', h('b.num', ccd(e.o.amount)), h('span', e.what)),
      chip(e.tone, e.label))));
  return h('section.panel.attn',
    h('div.panel-row', h('h3', title), h('div.panel-tools', menu, h('a.inline', { href }, linkText, icon('arrow', 14)))),
    entries.length ? list : h('div.empty-s', h('p', empty)));
}

/** Ring showing how much of a hold has passed. */
export function holdRing(start, holdMs, now = Date.now()) {
  const end = start + holdMs;
  const done = Math.min(1, Math.max(0, (now - start) / holdMs));
  const left = end > now;
  return h('div.ring', { style: { '--p': `${Math.round(done * 100)}%` }, role: 'img', 'aria-label': `${Math.round(done * 100)}% of the payout hold has passed` },
    h('div.ring-in', h('b.num', left ? countdown(end - now) : 'Done'), h('span', left ? 'left' : 'hold passed')));
}

export const dashHead = (title, text, action) => h('header.dash-h', h('div', h('h2', title), h('p', text)), action ?? null);
export const unreadable = (title) => h('section.panel', h('header.panel-h', h('h2', title)), h('p.err', icon('alert', 16), 'Could not read the escrow contract right now. Check your connection, then reload.'));
