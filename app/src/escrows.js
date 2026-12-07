// Your escrows: every escrow created or opened in this browser, with a name you choose.
// Names stay in this browser on purpose: anything on the chain is public and costs a fee,
// and "Site B diesel" is nobody else's business. Download / Load moves the list (names,
// escrow numbers and each escrow's public people list) to another browser.
import { DEMO_ESCROW, ESCROW, currentAccount, checkEscrow, openEscrow } from './chain.js';
import { h, fill, icon, chip, short, notice, store } from './ui.js';

const KEY = 'ctp:escrows';
const ADDR = /^[1-9A-HJ-NP-Za-km-z]{50}$/;
const CAST_FIELDS = ['buyer', 'receiver', 'approver', 'supplier', 'agent', 'referee'];
const castKey = (i) => `ctp:cast:${i}`;

export const list = () => store.get(KEY, []).filter((e) => Number.isSafeInteger(e?.index) && e.index !== DEMO_ESCROW);
const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);

/** Add an escrow to the list (keeps an existing name). */
export function remember(index, name) {
  if (!Number.isSafeInteger(index) || index === DEMO_ESCROW) return;
  const all = list();
  const hit = all.find((e) => e.index === index);
  if (hit) { if (name && !hit.name) hit.name = cleanName(name); hit.seen = Date.now(); }
  else all.push({ index, name: cleanName(name), seen: Date.now() });
  store.set(KEY, all);
}
/** The name this browser gave an escrow, or a plain fallback. */
export const nameOf = (index) => (index === DEMO_ESCROW ? 'Demo' : list().find((e) => e.index === index)?.name || `Escrow ${index}`);
function rename(index, name) { store.set(KEY, list().map((e) => (e.index === index ? { ...e, name: cleanName(name) } : e))); }
function forget(index) { store.set(KEY, list().filter((e) => e.index !== index)); }

export function escrowsPanel() {
  const all = list().sort((a, b) => (b.seen ?? 0) - (a.seen ?? 0));
  if (!all.length) return null;
  const me = currentAccount();
  return h('section.panel.escrows',
    h('header.panel-h', h('h3', 'Your escrows'), h('div.actions', h('button.link', { type: 'button', onclick: download }, icon('download', 14), ' Download my escrows'))),
    h('ul.esc-list', all.map((e) => row(e, me)), demoRow()),
    h('p.fine', 'Names stay in this browser. Every escrow you created is also in your wallet’s history as “Initialize contract”.'));
}

function row(e, me) {
  const here = e.index === ESCROW.index;
  const name = h('b.esc-name', e.name || `Escrow ${e.index}`);
  const who = h('small.esc-who', 'Checking…');
  checkEscrow(e.index).then((c) => fill(who, !c.ok ? 'Could not read it right now'
    : me && c.admin === me ? [chip('ok', 'You’re the admin')] : `Admin ${short(c.admin)}`));
  const nameBox = h('span.esc-names', name, h('span.mono', ` <${e.index},0>`));
  const renameBtn = h('button.link', { type: 'button', onclick: () => {
    const field = h('input', { value: e.name, maxLength: 60, placeholder: 'Rice supplies', 'aria-label': 'Escrow name' });
    let done = false;
    const close = () => { if (done) return; done = true; field.replaceWith(nameBox); renameBtn.hidden = false; };
    const save = () => { if (done) return; rename(e.index, field.value); e.name = cleanName(field.value); fill(name, e.name || `Escrow ${e.index}`); close(); };
    field.addEventListener('keydown', (k) => { if (k.key === 'Enter') save(); if (k.key === 'Escape') close(); });
    field.addEventListener('blur', save);
    nameBox.replaceWith(field); renameBtn.hidden = true; field.focus(); field.select();
  } }, 'Rename');
  let armed = false;
  const forgetBtn = h('button.link', { type: 'button', onclick: (ev) => {
    if (!armed) { armed = true; ev.currentTarget.textContent = 'Remove from this list?'; return; }
    forget(e.index); ev.currentTarget.closest('li').remove();
  } }, 'Remove');
  return h('li.esc-row', { class: here ? 'on' : null },
    h('div.esc-main', nameBox, who),
    h('div.esc-acts', renameBtn, here ? null : forgetBtn,
      here ? chip('ok', 'Open now') : h('button.btn.dark.small', { type: 'button', onclick: () => openEscrow(e.index) }, 'Open')));
}

function demoRow() {
  const here = ESCROW.index === DEMO_ESCROW;
  return h('li.esc-row.demo', { class: here ? 'on' : null },
    h('div.esc-main', h('span.esc-names', h('b.esc-name', 'Demo'), h('span.mono', ` <${DEMO_ESCROW},0>`)), h('small.esc-who', 'Test accounts, open to everyone')),
    h('div.esc-acts', here ? chip('ok', 'Open now') : h('button.btn.line.small', { type: 'button', onclick: () => openEscrow(DEMO_ESCROW) }, 'Open')));
}

// ---------- move the list between browsers ----------
function download() {
  const escrows = list().map((e) => ({ index: e.index, name: e.name, people: store.get(castKey(e.index), null) }));
  const blob = new Blob([JSON.stringify({ app: 'clear-to-pay-escrows', version: 1, escrows }, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: 'clear-to-pay-escrows.json' });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** A "Load my escrows" link: reads a downloaded file, keeps only escrow numbers, names and
 *  well-formed public addresses, and adds them to this browser. */
export function loadLink() {
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      if (f.size > 200_000) throw new Error('size');
      const data = JSON.parse(await f.text());
      if (data?.app !== 'clear-to-pay-escrows' || !Array.isArray(data.escrows)) throw new Error('shape');
      let n = 0;
      for (const e of data.escrows.slice(0, 200)) {
        if (!Number.isSafeInteger(e?.index) || e.index < 0 || e.index === DEMO_ESCROW) continue;
        remember(e.index, e.name);
        if (cleanName(e.name)) rename(e.index, e.name);
        const p = e.people;
        if (p && typeof p === 'object' && !store.get(castKey(e.index), null)) {
          const c = {};
          for (const k of CAST_FIELDS) if (typeof p[k] === 'string' && ADDR.test(p[k])) c[k] = p[k];
          if (typeof p.supplierName === 'string') c.supplierName = cleanName(p.supplierName);
          if (Number.isSafeInteger(p.agentId)) c.agentId = p.agentId;
          if (Object.keys(c).length) store.set(castKey(e.index), c);
        }
        n += 1;
      }
      notice('ok', `Loaded ${n} escrow${n === 1 ? '' : 's'}.`);
      location.reload();
    } catch { notice('no', 'That is not a Clear to Pay escrows file. Use the one from “Download my escrows”.'); }
  } });
  return h('span', file, h('button.link', { type: 'button', onclick: () => file.click() }, icon('upload', 14), ' Load my escrows from a file'));
}
