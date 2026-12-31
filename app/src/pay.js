import { h, put, L, action, field, toast, strip, waitingWords, txA, say, short, changed, amountField, theirs, quoted } from './ui.js';
import { rb, state, store, read, readVault, payments, wallets, connect, payFromWallet, walletApprove, walletRefuse, parseUnits, balance, money } from './lib.js';
import { cardFace } from './me.js';
import { every, go } from './main.js';

export function amountOf(text, symbol) {
  const v = text.trim().replace(/,/g, '');
  const d = rb.TOKENS[symbol].decimals;
  if (!/^\d+(\.\d+)?$/.test(v) || (v.split('.')[1] || '').length > d) throw new Error(L('Please enter an amount, like 250 or 12.50.', '请输入金额，例如 250 或 12.50。'));
  const n = parseUnits(v, d);
  if (n === 0n) throw new Error(L('Please enter an amount above zero.', '金额要大于零。'));
  return n;
}
export function payFields(symbols = ['USDT', 'USDC', 'OKB']) {
  const amount = h('input', { inputmode: 'decimal', placeholder: '250', autocomplete: 'off' });
  const token = h('select', { 'aria-label': L('Currency', '币种') }, symbols.map((s) => h('option', { value: s }, s)));
  const memo = h('input', { maxlength: 80, placeholder: L('Invoice 2041', '发票 2041'), autocomplete: 'off' });
  return { amount, token, memo, el: [amountField(L('Amount', '金额'), amount, token), field(L('Note', '备注'), memo, L('Public, on X Layer.', '公开记录在 X Layer 上。'))],
    get: () => { const m = memo.value.trim(); if (new TextEncoder().encode(m).length > 80) throw new Error(L('This note is too long.', '备注太长。')); return { symbol: token.value, token: rb.TOKENS[token.value].address, amount: amountOf(amount.value, token.value), memo: m }; } };
}

/** An invoice in a link: /p/12?amount=250&token=USDT&note=Invoice+2041 */
export function invoiceLink(id, { amount, symbol, memo }) {
  const q = new URLSearchParams({ amount, token: symbol }); if (memo) q.set('note', memo);
  return `${location.origin}/p/${id}?${q}`;
}

export async function payPage(id) {
  let info;
  try { info = await read('cardInfo', [BigInt(id)]); } catch { return [h('h1', null, L('There is no such card', '没有这张收款卡')), h('p', null, L('Please check the link with the person who sent it.', '请向发链接的人核对。')), h('a.button', { href: '/', 'data-go': '' }, L('What is Readback?', '什么是 Readback?'))]; }
  const f = payFields(), box = h('div'), mine = h('div.stack'), q = new URLSearchParams(location.search);
  if (q.get('amount')) f.amount.value = q.get('amount').slice(0, 24);
  if (rb.TOKENS[q.get('token')]) f.token.value = q.get('token');
  if (q.get('note')) f.memo.value = q.get('note').slice(0, 80);
  const vault = store().vault;
  const list = wallets();

  const refresh = async () => {
    const who = state.wallet?.address || store().lastPayer;
    if (!who) return;
    const [all, trusted, now] = await Promise.all([payments('payer', who), read('approved', [who, BigInt(id)]), read('cardInfo', [BigInt(id)])]);
    info = now;
    const here = all.filter((p) => p.card === Number(id));
    if (changed(mine, here, info.version)) put(mine, here.length ? h('h2', null, L('Your payments to ', '您付给对方的款 '), theirs(info.name)) : null, here.map((p) => strip(p, theirs(info.name), p.state === 'held' && h('div.strip-more', null, heldSteps(p, info, refresh)))));
    status.textContent = trusted === info.version ? L('You have called about this wallet before. Payments go out at once.', '这个钱包您已打电话确认过，付款立即到账。') : trusted ? L('Their wallet has changed since you last called. Your payment will wait until you call again.', '自您上次通话后，对方的钱包有变更。付款会等到您再次打电话。') : L('You have not paid this wallet before. Your payment will wait until you have called.', '您还没付过这个钱包。付款会等到您打过电话。');
  };
  const status = h('p.note', null, L('A first payment waits until you have called. You can take it back at any time before that.', '第一笔付款会等到您打过电话。在那之前随时可以收回。'));
  const payWith = (w) => action(state.wallet?.name === w.name ? L(`Pay from ${short(state.wallet.address)}`, `用 ${short(state.wallet.address)} 付款`) : L(`Pay with ${w.name}`, `用 ${w.name} 付款`), async () => {
    const x = f.get();
    if (!state.wallet || state.wallet.name !== w.name) await connect(w);
    await refresh();
    const need = x.amount + rb.feeFor(x.token, x.amount);
    if ((await balance(x.token, state.wallet.address)) < need) throw new Error(L(`This wallet has too little ${x.symbol} on X Layer. You need ${money(x.token, need)} with the fee.`, `这个钱包在 X Layer 上的 ${x.symbol} 不足。含手续费需要 ${money(x.token, need)}。`));
    await payFromWallet({ card: id, wallet: info.wallet, ...x });
    await refresh();
    mine.scrollIntoView({ behavior: 'smooth' });
  }, 'go');
  put(box, list.length ? h('div.row', null, list.slice(0, 3).map(payWith)) : h('div.note', null, h('p', null, L('No wallet found in this browser.', '此浏览器中没有找到钱包。')), h('a.button', { href: `https://web3.okx.com/download?deeplink=${encodeURIComponent('okx://wallet/dapp/url?dappUrl=' + encodeURIComponent(location.href))}` }, L('Open in OKX Wallet', '在 OKX Wallet 中打开'))),
    vault && h('div.row', null, h('a.button.plain', { href: '/desk?to=' + id + (location.search ? '&' + location.search.slice(1) : ''), 'data-go': '' }, L('Pay from my vault', '用我的金库付款'))));
  await refresh().catch(() => {});
  every(6000, refresh);
  return [
    h('h1', null, L('Pay ', '付款给 '), theirs(info.name)),
    h('div.two', null, h('div.panel', null, status, f.el, box, h('p.hint', { style: 'margin-top:14px' }, L('Plus 0.1%, at most 1 dollar. In USDT and USDC you sign once and need no gas.', '另加 0.1%,每笔最多 1 美元。用 USDT 或 USDC 付款只需签名一次，不需要 gas。'))),
      cardFace(id, info, [h('dt', null, L('Payments', '收款')), h('dd', null, String(await read('countForCard', [BigInt(id)])))])),
    h('section', null, mine),
    h('p.hint', { style: 'margin-top:30px' }, L('A name on a card proves nothing by itself: anybody can type "Acme". The call does.', '卡上的名称本身不能证明什么，谁都可以写“Acme”。电话才能证明。')),
  ];
}

function heldSteps(p, info, refresh) {
  if (BigInt(p.version) !== info.version) return [h('p.note.bad', null, L('Their wallet changed after you paid. This payment cannot go out any more. Take it back and pay again.', '您付款后对方更换了钱包。这笔款不能再付出，请收回后重新付款。')), take(p, refresh)];
  return [
    h('p', null, h('b', null, L(`Call ${quoted(info.name)} on a number you already had. Ask: "Which three words do you see?"`, `用您原来就有的号码打给 ${quoted(info.name)}，问：“您看到哪三个词？”`))),
    waitingWords(p, L('Never take the number from the invoice. Let them say the words first.', '不要用发票上的号码。让对方先念词。')),
    h('div.row', null, action(L('They read back the same words: pay', '对方念的词一样：付款'), async () => { await ensure(p); const r = await walletApprove({ card: p.card, info, ids: [p.id] }); toast(L('Paid. The next payment to this wallet goes out at once.', '已付。以后付给这个钱包立即到账。')); await refresh(); return r; }, 'go'), take(p, refresh))];
}
async function ensure(p) {
  if (state.wallet?.address === p.payer) return;
  const w = wallets()[0];
  if (!w) throw new Error(L('Please open this page in the wallet you paid from.', '请在付款的钱包中打开此页面。'));
  await connect(w);
  if (state.wallet.address !== p.payer) throw new Error(L(`Please switch your wallet to ${short(p.payer)}, the one you paid from.`, `请把钱包切换到付款时用的 ${short(p.payer)}。`));
}
const take = (p, refresh) => action(L('Not the same: take it back', '词不一样：收回'), async () => { await ensure(p); await walletRefuse(p.id); toast(L('The money is back in your wallet.', '钱已回到您的钱包。')); await refresh(); }, 'plain');
