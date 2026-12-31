import './style.css';
import { h, put, L, lang, setLang, say } from './ui.js';
import { setup } from './lib.js';
import { home } from './home.js';
import { me } from './me.js';
import { payPage } from './pay.js';
import { desk, approve } from './desk.js';
import { proof } from './proof.js';

const page = document.getElementById('page');
let timers = [], turn = 0;
/** Repeat while this page is open. A refresh never lands on a button that is being pressed. */
export function every(ms, fn) {
  const mine = turn; let on = false;
  timers.push(setInterval(async () => {
    if (on || mine !== turn || document.hidden || pressing || page.querySelector('button.busy')) return;
    on = true; try { await fn(); } catch (e) { console.warn(e?.shortMessage || e); } finally { on = false; }
  }, ms));
}
let pressing = false;
addEventListener('pointerdown', () => { pressing = true; }); for (const e of ['pointerup', 'pointercancel']) addEventListener(e, () => setTimeout(() => { pressing = false; }, 80));

const NAV = [['/me', L('Get paid', '收款')], ['/desk', L('Vault', '金库')], ['/proof', L('Proof', '证明')]];
function chrome(path) {
  put(document.getElementById('nav'), NAV.map(([p, t]) => h('a', { href: p, 'data-go': '', 'aria-current': path === p ? 'page' : null }, t)), h('button', { type: 'button', onclick: () => setLang(lang === 'zh' ? 'en' : 'zh'), lang: lang === 'zh' ? 'en' : 'zh-CN' }, lang === 'zh' ? 'English' : '中文'));
  put(document.getElementById('foot'), h('div', null, h('span', null, L('Your keys are made in this browser and stay in it. Not audited by an outside firm: start with amounts you can afford to lose.', '密钥在本浏览器生成并保留。合约未经外部公司审计：请从承受得起损失的金额开始。')), h('a', { href: 'https://github.com/swiftbotlabs/readback', rel: 'noopener' }, L('Source code', '源代码')), h('a', { href: '/approve', 'data-go': '' }, L('Approver\'s page', '审批人页面')), h('span', null, 'Swift Bot Labs')));
}
async function show() {
  const mine = ++turn; timers.forEach(clearInterval); timers = [];
  const path = location.pathname.replace(/\/+$/, '') || '/';
  chrome(path);
  if (path === '/') { put(page, home()); return; }
  put(page, h('p', { style: 'margin-top:40px' }, L('Reading X Layer…', '正在读取 X Layer…')));
  try {
    await setup();
    const card = path.match(/^\/p\/(\d{1,15})$/);
    const view = card ? await payPage(card[1]) : path === '/me' ? await me() : path === '/desk' ? await desk() : path === '/approve' ? await approve() : path === '/proof' ? await proof() : [h('h1', null, L('This page does not exist', '页面不存在')), h('a.button', { href: '/', 'data-go': '' }, L('Go to the start', '回到首页'))];
    if (mine === turn) put(page, view);
  } catch (e) {
    console.error(e);
    if (mine === turn) put(page, h('h1', null, L('X Layer did not answer', 'X Layer 没有响应')), h('p', null, say(e)), h('button', { type: 'button', onclick: show }, L('Try again', '重试')));
  }
}
export function go(to) { document.getElementById('toast').className = ''; history.pushState(null, '', to); show(); scrollTo(0, 0); }
addEventListener('popstate', show);
addEventListener('click', (e) => { const a = e.target.closest?.('a[data-go]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(a.getAttribute('href')); });
show();
