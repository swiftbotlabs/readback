import QR from 'qrcode-generator';
import { money, txLink, addressLink, words, rb } from './lib.js';

// --------------------------------------------------------------- language
const stored = (() => { try { return localStorage.getItem('readback/lang'); } catch { return null; } })();
export const lang = stored || (/^zh/i.test(navigator.language || '') ? 'zh' : 'en');
export const L = (en, zh) => (lang === 'zh' ? zh : en);
export function setLang(v) { try { localStorage.setItem('readback/lang', v); } catch {} location.reload(); }
document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';

// --------------------------------------------------------------- elements
export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.');
  const e = document.createElement(name || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter((x) => x != null && x !== false).map((x) => (x instanceof Node ? x : document.createTextNode(String(x)))));
  return e;
}
export const put = (el, ...kids) => { el.replaceChildren(...kids.flat(9).filter((x) => x != null && x !== false)); return el; };
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const day = (s) => new Date(s * 1000).toLocaleDateString(lang === 'zh' ? 'zh-CN' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
export const clock = (s) => new Date(s * 1000).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The whole wallet, in groups of four, so two people can compare it by eye. */
export const wholeWallet = (a) => h('span.wallet', { title: a }, h('b', null, a.slice(0, 6)), a.slice(6, -4).match(/.{1,4}/g).map((x) => h('span', null, x)), h('b', null, a.slice(-4)));
export const ext = (href, ...kids) => h('a', { href, target: '_blank', rel: 'noopener' }, ...kids);
export const txA = (hash) => ext(txLink(hash), L('See it on the explorer', '在浏览器上查看'));
export const walletA = (a) => ext(addressLink(a), short(a));

let toastTimer;
export function toast(text, bad) {
  const t = document.getElementById('toast');
  t.textContent = text; t.className = bad ? 'on bad' : 'on';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, bad ? 7000 : 3500);
}
const ZH_ERRORS = {
  'The signature does not fit. Nothing was sent.': '签名不匹配，什么都没有发送。', 'The signature is too old. Please sign again.': '签名已过期，请重新签名。',
  'This payment is not waiting any more.': '这笔付款已不在等待中。', 'The money could not be moved. Is there enough in the wallet or vault?': '资金无法转出，钱包或金库余额够吗？',
  'This wallet has had its welcome payment.': '这个钱包已经领过欢迎付款。', 'This is over the vault\'s daily limit.': '超过了金库的每日限额。',
  'This key already has a card or a vault.': '这把密钥已经有收款卡或金库。', 'The payee has not been approved, or their wallet has changed since.': '收款人尚未批准，或其钱包之后有变更。',
};
export function say(e) {
  if (e?.code === 4001 || /user (rejected|denied)|rejected the request/i.test(e?.message || '')) return L('You closed the wallet window. Nothing was sent.', '您关闭了钱包窗口，什么都没有发送。');
  if (e?.message === 'offline') return L('No connection. Nothing was sent; please try again.', '没有网络连接，什么都没有发送，请重试。');
  const m = e?.shortMessage || e?.message || String(e);
  return (lang === 'zh' && ZH_ERRORS[m]) || m.split('\n')[0].slice(0, 220);
}
/** A button that shows it is working, never fires twice, and says what went wrong. */
export function action(label, fn, cls = '') {
  const b = h('button' + (cls ? '.' + cls : ''), { type: 'button' }, label);
  b.addEventListener('click', async () => {
    if (b.disabled) return;
    b.disabled = true; b.classList.add('busy');
    try { await fn(b); } catch (e) { console.error(e); toast(say(e), true); } finally { b.disabled = false; b.classList.remove('busy'); }
  });
  return b;
}
export function field(label, input, hint) {
  const id = 'f' + Math.random().toString(36).slice(2, 8);
  input.id = id;
  return h('div.field', null, h('label', { for: id }, label), input, hint && h('p.hint', null, hint));
}
export function copyBox(text) {
  const b = h('button.quiet', { type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(text); toast(L('Copied', '已复制')); } catch { getSelection().selectAllChildren(box.firstChild); } } }, L('Copy', '复制'));
  const box = h('div.copy', null, h('code', null, text), b);
  return box;
}
export function qr(text, size = 176) {
  const q = QR(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount(); let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const box = h('div.qr', { role: 'img', 'aria-label': 'QR' });
  box.innerHTML = `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" width="${size}" height="${size}" shape-rendering="crispEdges"><path fill="#fff" d="M-2-2h${n + 4}v${n + 4}h-${n + 4}z"/><path fill="#0b1f2a" d="${d}"/></svg>`;
  return box;
}

// ------------------------------------------------------------- the strips
/** The three words, big, with the ten digits under them for a call in another language. */
export function wordTiles(list, note) {
  return h('div.words', null,
    h('div.tiles', null, list.map((w, i) => h('span.tile', { style: `--i:${i}` }, w))),
    h('p.digits', null, L('or the number ', '或念数字 '), h('b', null, rb.tenDigits(list))), note && h('p.hint', null, note));
}
export function waitingWords(p, note) {
  const box = h('div.words', null, h('div.tiles.wait', null, h('span.tile', null, '·····'), h('span.tile', null, '·····'), h('span.tile', null, '·····')), h('p.digits', null, L('The words come with the next block…', '下一个区块后显示…')));
  words(p).then((w) => box.replaceWith(wordTiles(w, note))).catch((e) => { box.lastChild.textContent = say(e); });
  return box;
}
const STATE = { held: ['HELD', '等待回电'], paid: ['PAID', '已付'], returned: ['WENT BACK', '已退回'] };
/** Names and notes are other people's text: shown in their own box, without marks that turn the reading direction around. */
export const theirs = (text) => h('bdi', null, String(text).replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ''));
export const quoted = (text) => `“${String(text).replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')}”`;
export const stateTag = (s) => h('span.tag.' + s, null, L(...STATE[s]));
export function strip(p, who, ...more) {
  return h('article.strip.' + p.state, { 'data-payment': p.id },
    h('div.strip-row', null,
      h('div.cell.amount', null, money(p.token, p.amount)),
      h('div.cell.who', null, who),
      h('div.cell.memo', null, p.memo ? theirs(p.memo) : h('i', null, L('no note', '无备注'))),
      h('div.cell.when', null, h('span', null, clock(p.at), ' ', h('small', null, L(`no. ${p.id}`, `编号 ${p.id}`)))),
      h('div.cell.state', null, stateTag(p.state))),
    ...more.filter(Boolean));
}

/** Redraw a list only when something in it has changed, so nothing flickers and no button moves under a finger. */
export function changed(box, ...what) {
  const key = JSON.stringify(what, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
  if (box.dataset.key === key) return false;
  box.dataset.key = key; return true;
}

export function amountField(label, input, select) {
  input.id = 'f' + Math.random().toString(36).slice(2, 8);
  select.setAttribute('aria-label', L('Currency', '币种'));
  return h('div.field', null, h('label', { for: input.id }, label), h('div.inline', null, input, select));
}
