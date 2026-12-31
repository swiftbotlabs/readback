import { h, put, L, action, field, copyBox, qr, toast, strip, waitingWords, wholeWallet, changed, amountField, theirs, quoted, say } from './ui.js';
import { rb, state, store, save, read, readVault, relay, keyFrom, contract, soon, payments, balance, money, parseUnits, isAddress, getAddress, sleep } from './lib.js';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { payFields, amountOf } from './pay.js';
import { every, go } from './main.js';

const details = (title, ...body) => h('details', null, h('summary', null, title), h('div', null, ...body));
const enc = (o) => new URLSearchParams(o).toString();
/** Both screens show these words when a vault is opened, so the clerk knows it is their approver's vault. */
const pairWords = (vault) => { let n = BigInt(vault) & ((1n << 33n) - 1n); return [22n, 11n, 0n].map((s) => rb.allWords[Number((n >> s) & 2047n)]); };

export async function desk() {
  const s = store();
  if (s.vault) return deskBoard(s);
  if (s.pairing) return pairing(s.pairing);
  const name = h('input', { maxlength: 48, placeholder: 'Globex', autocomplete: 'organization' }), limit = h('input', { inputmode: 'decimal', value: '5000' }), okb = h('input', { inputmode: 'decimal', value: '1' });
  const begin = (both) => async () => {
    const n = name.value.trim();
    if (!n || new TextEncoder().encode(n).length > 48) { name.focus(); return toast(L('Please give your company a short name.', '请填写公司名称(简短)。'), true); }
    const usd = amountOf(limit.value, 'USDT'), o = amountOf(okb.value, 'OKB'), clerkKey = generatePrivateKey();
    const p = { name: n, usd: usd.toString(), okb: o.toString(), clerkKey, clerk: privateKeyToAccount(clerkKey).address };
    save({ pairing: p });
    if (both) go('/approve?' + enc({ name: n, usd: p.usd, okb: p.okb, clerk: p.clerk, back: 1 })); else go('/desk');
  };
  return [
    h('h1', null, L('Pay suppliers from a vault that only pays people you have called', '一个只付给您打过电话的人的金库')),
    h('div.two', null, h('div.panel', null,
      field(L('Company', '公司'), name), field(L('Most this computer may pay per day, in dollars', '这台电脑每天最多可付（美元）'), limit), field(L('And in OKB', '以及 OKB'), okb),
      h('div.row', null, action(L('Pair the approver\'s phone', '配对审批人的手机'), begin(false), 'go'), action(L('I am both people', '我一人担任两个角色'), begin(true), 'plain')),
      h('p.hint', null, L('No wallet needed. Money goes in from any exchange or wallet on X Layer.', '不需要钱包。可从任何交易所或钱包通过 X Layer 充入。'))),
    h('div', null, h('h2', null, L('Two people, two keys', '两个人，两把密钥')),
      h('p', null, h('b', null, L('This computer ', '这台电脑')), L('pays invoices. A supplier who has been called before is paid at once, up to the daily limit.', '付发票。打过电话的供应商立即付款，不超过每日限额。')),
      h('p', null, h('b', null, L('The approver\'s phone ', '审批人的手机')), L('has the post-quantum key. Only it can approve a new or changed wallet, take money out, or raise the limit.', '持有抗量子密钥。只有它能批准新钱包或变更的钱包、取出资金或提高限额。')),
      h('p', null, L('If this computer is hacked, or its key is broken one day, no money can go to a stranger.', '即使这台电脑被入侵，或它的密钥有一天被攻破，钱也到不了陌生人手里。')))),
  ];
}

async function pairing(p) {
  const url = `${location.origin}/approve?${enc({ name: p.name, usd: p.usd, okb: p.okb, clerk: p.clerk })}`;
  const check = async () => {
    const v = await read('vaultOfClerk', [p.clerk]);
    if (/^0x0+$/.test(v)) return;
    save({ vault: { address: v, clerkKey: p.clerkKey, name: p.name, fresh: true }, pairing: undefined });
    go('/desk');
  };
  await check(); every(2500, check);
  if (store().vault) return [];
  return [h('h1', null, L('Scan this with the approver\'s phone', '用审批人的手机扫描')), h('div.two', null, h('div', null, qr(url, 250), h('div', { style: 'margin-top:14px' }, copyBox(url))), h('div.panel', null, h('p', null, L('The phone makes its own key and opens the vault. This page goes on by itself.', '手机会生成自己的密钥并开通金库，本页会自动继续。')), h('button.link', { type: 'button', onclick: () => { save({ pairing: undefined }); go('/desk'); } }, L('Start over', '重新开始'))))];
}

async function balances(vault) { const [a, b, c] = await Promise.all([balance(rb.USDT0, vault), balance(rb.USDC, vault), balance(rb.OKB, vault)]); return [[rb.USDT0, a], [rb.USDC, b], [rb.OKB, c]]; }
/** The card number in a pay link, an invoice link, or typed by hand. */
export const cardOf = (text) => (text.trim().match(/\/p\/(\d{1,15})(?:[/?#]|$)/) || text.trim().match(/^(\d{1,15})$/) || [])[1];
const INVITE = () => L(`Hi, we would like to pay you in USDT or USDC on X Layer. Please open a pay link here, it is free and takes a minute: ${location.origin}/me  Then send us the link. Before the first payment we call you on the number we have, and you read us the three words you see.`, `您好，我们想在 X Layer 上用 USDT 或 USDC 付款给您。请在这里开通收款链接，免费，一分钟即可：${location.origin}/me  然后把链接发给我们。第一次付款前，我们会用现有的号码打电话给您，请您念出看到的三个词。`);

/** "link or number, amount, currency, note", one payment per line; tabs and semicolons work too. Every fault is named with its line. */
export function readList(text) {
  const rows = [], faults = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const c = line.split(/\t|;|,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((x) => x.trim().replace(/^"|"$/g, ''));
    if (i === 0 && !cardOf(c[0])) return; // a heading
    const card = cardOf(c[0] || ''), symbol = (c[2] || 'USDT').toUpperCase().replace('USD₮0', 'USDT').replace('USDT0', 'USDT');
    try {
      if (!card) throw new Error(L('no pay link or card number', '没有收款链接或卡号'));
      if (!rb.TOKENS[symbol]) throw new Error(L('the currency must be USDT, USDC or OKB', '币种必须是 USDT、USDC 或 OKB'));
      const memo = c.slice(3).join(', '); if (new TextEncoder().encode(memo).length > 80) throw new Error(L('the note is too long', '备注太长'));
      rows.push({ card: Number(card), symbol, token: rb.TOKENS[symbol].address, amount: amountOf(c[1] || '', symbol), memo });
    } catch (e) { faults.push(L(`Line ${i + 1}: `, `第 ${i + 1} 行：`) + e.message); }
  });
  return { rows, faults };
}
const nameCache = new Map();
async function nameOf(card) { if (!nameCache.has(card)) nameCache.set(card, (await read('cardInfo', [BigInt(card)]))); return nameCache.get(card); }
async function vaultStrips(vault, more) {
  const list = await payments('payer', vault);
  const infos = await Promise.all(list.slice(0, 60).map((p) => nameOf(p.card)));
  return { list, versions: infos.map((x) => x.version), els: list.slice(0, 60).map((p, i) => strip(p, h('a', { href: '/p/' + p.card, 'data-go': '' }, theirs(infos[i].name), ` (${p.card})`), p.state === 'held' && more(p, infos[i]))) };
}

async function deskBoard(s) {
  const v = s.vault, acct = privateKeyToAccount(v.clerkKey);
  const q = new URLSearchParams(location.search);
  const money_ = h('div.numbers'), listBox = h('div.stack'), f = payFields(), to = h('input', { placeholder: L('Pay link or card number', '收款链接或卡号'), value: q.get('to') || '' });
  if (q.get('amount')) f.amount.value = q.get('amount').slice(0, 24); if (rb.TOKENS[q.get('token')]) f.token.value = q.get('token'); if (q.get('note')) f.memo.value = q.get('note').slice(0, 80);
  // an invoice link pasted into the field fills in the rest
  to.addEventListener('input', () => { try { const u = new URL(to.value.trim()), p = u.searchParams; if (!/\/p\/\d+$/.test(u.pathname)) return; if (p.get('amount')) f.amount.value = p.get('amount').slice(0, 24); if (rb.TOKENS[p.get('token')]) f.token.value = p.get('token'); if (p.get('note')) f.memo.value = p.get('note').slice(0, 80); } catch { /* a number or half a link */ } });
  const back = (p) => action(L('Take it back', '收回'), async () => {
    const nonce = await readVault(v.address, 'clerkNonce', [acct.address]), deadline = soon();
    const sig = await acct.signTypedData(rb.typed(v.address, 'ClerkTakeBack', { payment: BigInt(p.id), nonce, deadline }, 'Readback Vault'));
    await relay(v.address, rb.vaultCall('takeBackSigned', [BigInt(p.id), deadline, rb.clerkSig(acct.address, sig)]));
    toast(L('The money is back in the vault.', '钱已回到金库。')); await refresh();
  }, 'plain');
  async function payOne({ card, token, amount, memo }) {
    const nonce = await readVault(v.address, 'clerkNonce', [acct.address]), deadline = soon();
    const sig = await acct.signTypedData(rb.typed(v.address, 'ClerkPay', { card: BigInt(card), token, amount, memo, nonce, deadline }, 'Readback Vault'));
    return relay(v.address, rb.vaultCall('paySigned', [BigInt(card), token, amount, memo, deadline, rb.clerkSig(acct.address, sig)]));
  }
  function payList() {
    const text = h('textarea.mono', { rows: 6, spellcheck: 'false', placeholder: `${location.origin}/p/12, 250, USDT, Invoice 2041\n17, 80.50, USDC, Design, December` }), out = h('div', { style: 'margin-top:16px' });
    return [field(L('One payment per line: pay link or number, amount, currency, note', '每行一笔：收款链接或卡号，金额，币种，备注'), text, L('Copy it from a spreadsheet, or type it.', '可从表格复制，或直接输入。')), action(L('Check the list', '检查列表'), async () => {
      const { rows, faults } = readList(text.value);
      const infos = await Promise.all(rows.map((r) => nameOf(r.card).catch(() => null)));
      rows.forEach((r, i) => { if (!infos[i]) faults.push(L(`There is no card ${r.card}.`, `没有卡 ${r.card}。`)); });
      const need = {}; for (const r of rows) need[r.symbol] = (need[r.symbol] || 0n) + r.amount + rb.feeFor(r.token, r.amount);
      for (const [sym, n] of Object.entries(need)) if ((await balance(rb.TOKENS[sym].address, v.address)) < n) faults.push(L(`The vault has too little ${sym}. The list needs ${money(rb.TOKENS[sym].address, n)} with fees.`, `金库中的 ${sym} 不足。此列表含手续费需要 ${money(rb.TOKENS[sym].address, n)}。`));
      if (!rows.length && !faults.length) faults.push(L('The list is empty.', '列表为空。'));
      if (faults.length) return void put(out, h('div.note.bad', null, faults.map((x) => h('p', { style: 'margin:0' }, x))));
      const items = rows.map((r, i) => h('li', null, `${money(r.token, r.amount)} → `, theirs(infos[i].name), r.memo ? ` · ${r.memo}` : ''));
      put(out, h('ul.steps', null, items), action(L(`Pay ${rows.length === 1 ? 'this one' : `these ${rows.length}`}`, `付这 ${rows.length} 笔`), async (b) => {
        let paid = 0, held = 0;
        for (const [i, r] of rows.entries()) {
          items[i].className = 'now';
          try { const x = await payOne(r); if (x.events.some((e) => e.name === 'Paid')) paid++; else held++; items[i].className = 'done'; } catch (e) { items[i].className = ''; items[i].append(h('b', null, ' ' + say(e))); put(b.parentElement.appendChild(h('p.note.bad')), L(`Stopped at line ${i + 1}. ${paid + held} payments went through; the rest were not sent. Remove those lines before you try again.`, `在第 ${i + 1} 行停止。已完成 ${paid + held} 笔，其余未发送。重试前请删除已完成的行。`)); b.remove(); await refresh(); return; }
        }
        text.value = ''; b.remove(); toast(L(`${paid} paid at once, ${held} waiting for a call.`, `${paid} 笔已付，${held} 笔等待回电。`)); await refresh();
      }, 'go'));
    }), out];
  }
  async function refresh() {
    const [b, left] = await Promise.all([balances(v.address), readVault(v.address, 'leftToday')]);
    put(money_, b.map(([t, a]) => h('div', null, h('b', null, money(t, a).split(' ')[0]), rb.TOKENS.USDT.address === t ? 'USDT' : rb.TOKENS.USDC.address === t ? 'USDC' : 'OKB')), h('div', null, h('b', null, money(rb.USDT0, left[0]).split(' ')[0]), L(`dollars left to pay today, and ${money(rb.OKB, left[1])}`, `美元今日剩余额度，另有 ${money(rb.OKB, left[1])}`)));
    const r = await vaultStrips(v.address, (p, info) => h('div.strip-more', null, h('p', null, h('b', null, L(`Waiting for the approver to call ${quoted(info.name)}. The words:`, `等审批人打电话给 ${quoted(info.name)}。三个词：`))), waitingWords(p), back(p)));
    if (changed(listBox, r.list)) put(listBox, r.els.length ? r.els : h('p', null, L('Nothing paid yet.', '还没有付款。')));
  }
  await refresh(); every(6000, refresh);
  return [
    h('h1', null, v.name),
    v.fresh && h('div.note.good', { style: 'margin-bottom:18px' }, h('p', null, h('b', null, L('The vault is open. Does the approver\'s phone show the same words?', '金库已开通。审批人的手机显示同样的词吗？'))), h('p', { style: 'font-weight:700;font-size:21px' }, pairWords(v.address).join('  ')), h('div.row', null, h('button.quiet', { type: 'button', onclick: () => { save({ vault: { ...v, fresh: undefined } }); go('/desk'); } }, L('Yes, the same', '一样')), h('button.quiet', { type: 'button', onclick: () => { save({ vault: undefined }); go('/desk'); } }, L('No: forget this vault', '不一样：放弃此金库')))),
    v.fresh ? null : [money_,
    h('div.two', null, h('div.panel', null, h('h2', null, L('Pay an invoice', '付发票')), field(L('To', '收款人'), to), f.el, action(L('Pay', '付款'), async () => {
      const card = Number(cardOf(to.value));
      if (!card) return toast(L('Please enter the supplier\'s pay link. They get one free on this site.', '请输入供应商的收款链接。对方可在本站免费领取。'), true);
      const x = f.get(), need = x.amount + rb.feeFor(x.token, x.amount);
      await read('cardInfo', [BigInt(card)]).catch(() => { throw new Error(L('There is no such card.', '没有这张收款卡。')); });
      if ((await balance(x.token, v.address)) < need) throw new Error(L(`The vault has too little ${x.symbol}. You need ${money(x.token, need)} with the fee.`, `金库中的 ${x.symbol} 不足。含手续费需要 ${money(x.token, need)}。`));
      const r = await payOne({ card, ...x });
      toast(r.events.some((e) => e.name === 'Paid') ? L('Paid at once: this wallet has been called before.', '已立即付款：这个钱包之前确认过。') : L('Held. Now the approver calls them.', '已留住。现在由审批人打电话。'));
      f.amount.value = ''; f.memo.value = ''; await refresh();
    }, 'go'),
      h('div', { style: 'margin-top:22px' }, details(L('They have no pay link yet', '对方还没有收款链接'), h('p', null, L('Send them this:', '把这段话发给对方：')), copyBox(INVITE())), details(L('Pay a whole list', '付整个列表'), payList()))),
    h('div', null, h('h2', null, L('Put money in', '充值')), h('p', null, L('Send USDT, USDC or OKB on X Layer to the vault. Only the approver can take it out again.', '把 X Layer 上的 USDT、USDC 或 OKB 转到金库。只有审批人能取出。')), h('div.deposit', null, copyBox(v.address)), h('div', { style: 'margin-top:14px' }, qr(v.address, 150)), h('p.hint', null, L('This computer\'s own address: ', '本电脑的地址：'), h('code', null, acct.address)))),
    h('section', null, h('h2', null, L('Payments', '付款记录')), listBox)],
  ];
}

// ------------------------------------------------------- the approver's phone
export async function approve() {
  const q = new URLSearchParams(location.search), all = store().approvers || [];
  const mine = q.get('vault') ? all.find((a) => a.vault === q.get('vault')) : q.get('clerk') ? all.find((a) => a.clerk === q.get('clerk')) : all.at(-1);
  if (q.get('clerk') && !mine) return openVault(q);
  if (!mine) return [h('h1', null, L('This is the approver\'s page', '这是审批人页面')), h('p', null, L('Open a vault on the computer that pays the invoices, then scan its code with this phone.', '先在付发票的电脑上开通金库，再用这部手机扫描二维码。')), h('a.button.go', { href: '/desk', 'data-go': '' }, L('Open a vault', '开通金库')), h('section', null, details(L('My approver\'s phone or laptop is lost', '审批人的手机或电脑丢了'), rescueForm()))];
  return approverBoard(mine, q.get('back'), all);
}

const addApprover = (a) => save({ approvers: [...(store().approvers || []).filter((x) => x.vault !== a.vault), a] });
const NONE = /^0x0+$/;

/** Twelve words and the vault's address make a new approver. Clerks and limits ended with the old key, so they are given again. */
function rescueForm() {
  const vault = h('input.mono', { placeholder: '0x…', maxlength: 42, spellcheck: 'false' }), kit = h('textarea.mono', { rows: 3, spellcheck: 'false', autocapitalize: 'off' });
  return [field(L('The vault\'s address', '金库地址'), vault, L('The clerk\'s computer shows it under "Put money in".', '在付款电脑的“充值”下可以看到。')), field(L('The 12 words from the approver\'s paper kit', '审批人纸质备份上的 12 个词'), kit),
    action(L('Make this device the approver', '让这台设备成为审批人'), async () => {
      if (!isAddress(vault.value.trim(), { strict: false })) return toast(L('This is not a vault address.', '这不是金库地址。'), true);
      const v = getAddress(vault.value.trim()), k = rb.paperKit(kit.value), [key, recovery, nonce] = await read('books', [v]);
      if (recovery !== k.pk) return toast(L('These words belong to another vault.', '这些词属于另一个金库。'), true);
      const draft = store().bookRescue?.vault === v ? store().bookRescue : { vault: v, seed: rb.deviceKey().seed };
      save({ bookRescue: draft });
      const fresh = keyFrom(draft.seed); await sleep(30);
      if (key !== fresh.hash) await relay(contract(), rb.recoverApproverCall(contract(), k, fresh, { payer: v, nonce }));
      addApprover({ vault: v, seed: draft.seed, name: await readVault(v, 'name'), clerk: null, rescued: true });
      save({ bookRescue: undefined });
      toast(L('This device is the approver now. The old one can do nothing any more.', '这台设备现在是审批人，旧设备不再有任何权限。'));
      go('/approve?vault=' + v);
    })];
}

function openVault(q) {
  // a retry after a lost answer goes on with the same key and the same words
  const clerk_ = q.get('clerk'), old = store().vaultDraft, draft = old?.clerk === clerk_ ? old : { clerk: clerk_, seed: rb.deviceKey().seed, kit: rb.newPaperWords() };
  save({ vaultDraft: draft });
  const kit = draft.kit, ok = h('input', { type: 'checkbox' });
  const name = q.get('name') || '', clerk = q.get('clerk'), usd = BigInt(q.get('usd') || 0), okb = BigInt(q.get('okb') || 0);
  if (!isAddress(clerk) || !name) return [h('h1', null, L('This code is damaged', '二维码已损坏')), h('p', null, L('Please scan it again.', '请重新扫描。'))];
  return [
    h('h1', null, L(`You approve payments for ${name}`, `您负责审批 ${name} 的付款`)),
    h('div.two', null, h('div.panel', null, h('p', null, L('Write these twelve words on paper. If this device is lost, they make a new approver.', '把这十二个词写在纸上。这台设备丢了，用它们设立新的审批人。')), h('ol.kit', null, kit.split(' ').map((w) => h('li', null, w))),
      h('label.check', null, ok, h('span', null, L('I have written them down', '我已经抄好'))),
      h('div.row', null, action(L('Open the vault', '开通金库'), async () => {
        if (!ok.checked) return toast(L('Please write the words down first, then tick the box.', '请先抄下这些词，再打勾。'), true);
        await sleep(30);
        const key = keyFrom(draft.seed), recovery = rb.paperKit(kit).pk;
        if (NONE.test(await read('vaultOfKey', [key.hash]))) await relay(contract(), rb.openVaultCall(contract(), key, { name, recovery, clerk, usdLimit: usd, okbLimit: okb }));
        const vault = await read('vaultOfKey', [key.hash]);
        addApprover({ vault, seed: key.seed, name, clerk, fresh: true }); save({ vaultDraft: undefined });
        go('/approve?vault=' + vault + (q.get('back') ? '&back=1' : ''));
      }, 'go'))),
    h('div', null, h('p', null, L('The clerk\'s computer can pay suppliers you have approved, up to:', '付款电脑可以付给您批准过的供应商，每日最多：')), h('p', { style: 'font-size:24px;font-weight:700' }, `${money(rb.USDT0, usd)} · ${money(rb.OKB, okb)}`), h('p', null, L('Everything else needs this device.', '其他一切都需要这台设备。')))),
  ];
}

async function approverBoard(a, back, all) {
  const key = keyFrom(a.seed), listBox = h('div.stack'), money_ = h('div.numbers');
  const book = () => read('books', [a.vault]);
  const steps = (p, info) => h('div.strip-more', null,
    BigInt(p.version) !== info.version ? h('p.note.bad', null, L('Their wallet changed after this payment. It can only go back.', '付款后对方更换了钱包，这笔款只能退回。')) : [
      h('p', null, h('b', null, L(`Call ${quoted(info.name)} on a number you already had. Ask: "Which three words do you see?"`, `用您原来就有的号码打给 ${quoted(info.name)}，问：“您看到哪三个词？”`))),
      waitingWords(p, L('Never take the number from the invoice. Let them say the words first.', '不要用发票上的号码。让对方先念词。')),
      h('p', null, wholeWallet(info.wallet))],
    h('div.row', null, BigInt(p.version) === info.version && action(L('They read back the same words: approve', '对方念的词一样：批准'), async () => {
      const now = await read('cardInfo', [BigInt(p.card)]); const [, , nonce] = await book();
      await relay(contract(), rb.approveCall(contract(), key, { payer: a.vault, card: p.card, name: now.name, wallet: p.wallet, version: p.version, nonce, deadline: soon() }, [p.id]));
      toast(L('Approved and paid.', '已批准并付款。')); await refresh();
    }, 'go'), action(L('Not the same: refuse', '词不一样：拒绝'), async () => {
      await relay(contract(), rb.refuseCall(contract(), key, { payer: a.vault, payment: p.id, deadline: soon() }));
      toast(L('Refused. The money is back in the vault.', '已拒绝，钱已回到金库。')); await refresh();
    }, 'plain')));
  async function refresh() {
    nameCache.clear();
    const [r, b] = await Promise.all([vaultStrips(a.vault, steps), balances(a.vault)]);
    put(money_, b.map(([t, x]) => h('div', null, h('b', null, money(t, x).split(' ')[0]), money(t, x).split(' ')[1])));
    if (changed(listBox, r.list, r.versions)) put(listBox, r.els.length ? r.els : h('p', null, L('Nothing is waiting for you.', '没有等待您处理的付款。')));
  }
  await refresh(); every(6000, async () => { if (!listBox.querySelector('.busy')) await refresh(); });
  const symbol = h('select', null, ['USDT', 'USDC', 'OKB'].map((x) => h('option', null, x))), amt = h('input', { inputmode: 'decimal' }), to = h('input.mono', { placeholder: '0x…', maxlength: 42 }), usdL = h('input', { inputmode: 'decimal' }), okbL = h('input', { inputmode: 'decimal' }), clerkIn = h('input.mono', { placeholder: '0x…', maxlength: 42, value: a.clerk || '' });
  const [key_, now] = await Promise.all([book(), readVault(a.vault, 'limits')]);
  if (key_[0] !== key.hash) return [h('h1', null, theirs(a.name)), h('p.note.bad', null, L('Another device is the approver now. This one can do nothing any more.', '现在由另一台设备审批，这台设备已没有权限。')), details(L('Make this device the approver again', '重新让这台设备成为审批人'), rescueForm())];
  const plain = (x) => x.split(' ')[0].replace(/,/g, '');
  usdL.value = plain(money(rb.USDT0, now[0])); okbL.value = plain(money(rb.OKB, now[1]));
  const known = await Promise.all((all || []).filter((x) => x.vault !== a.vault).map(async (x) => x));
  const order = async (type, m) => { const nonce = await readVault(a.vault, 'nonce'); await relay(a.vault, rb.vaultOrder(a.vault, key, type, { ...m, nonce, deadline: soon() })); toast(L('Done.', '完成。')); await refresh(); };
  const limitOf = (v, sym) => (/^0*(\.0*)?$/.test(v.trim()) && v.trim() ? 0n : amountOf(v, sym));
  const clerkOrder = async (allowed) => { const c = clerkIn.value.trim(); if (!isAddress(c, { strict: false })) return toast(L('This is not an address.', '这不是地址。'), true); await order('SetClerk', { clerk: getAddress(c), allowed }); };
  return [
    h('h1', null, L(`Approve for ${a.name}`, `审批：${a.name}`)),
    a.rescued && !now[0] && !now[1] && h('p.note', null, L('The old approver\'s clerks, limits and approved suppliers ended with the old key. Please set the daily limit and the clerk\'s computer again below.', '旧审批人的付款电脑、限额和已批准供应商已随旧密钥失效。请在下方重新设置每日限额和付款电脑。')),
    a.fresh && h('div.note.good', { style: 'margin-bottom:18px' }, h('p', null, h('b', null, L('The vault is open. The clerk\'s computer must show the same words:', '金库已开通。付款电脑应显示同样的词：'))), h('p', { style: 'font-weight:700;font-size:21px;margin:0' }, pairWords(a.vault).join('  '))),
    back && h('div.row', { style: 'margin:0 0 18px' }, h('a.button.go', { href: '/desk', 'data-go': '' }, L('Go to the paying side', '前往付款页面'))),
    money_, listBox,
    h('section', null,
      details(L('Take money out', '取出资金'), amountField(L('Amount', '金额'), amt, symbol), field(L('To wallet', '到钱包'), to), action(L('Take out', '取出'), async () => {
        if (!isAddress(to.value.trim(), { strict: false })) return toast(L('This is not a wallet address.', '这不是钱包地址。'), true);
        await order('Withdraw', { token: rb.TOKENS[symbol.value].address, to: getAddress(to.value.trim()), amount: amountOf(amt.value, symbol.value) });
      })),
      details(L('Change the daily limit', '更改每日限额'), field(L('Dollars per day, USDT and USDC together', '每日美元限额，USDT 和 USDC 合计'), usdL), field(L('OKB per day', '每日 OKB 限额'), okbL), action(L('Change', '更改'), () => order('SetLimits', { usdPerDay: limitOf(usdL.value, 'USDT'), okbPerDay: limitOf(okbL.value, 'OKB') }))),
      details(L('Who may pay invoices', '谁可以付发票'), h('p', null, L('The clerk\'s computer shows its own address on the vault page.', '付款电脑在金库页面显示自己的地址。')), field(L('Address of the clerk\'s computer', '付款电脑的地址'), clerkIn), h('div.row', { style: 'margin-top:0' }, action(L('Allow it', '允许'), () => clerkOrder(true)), action(L('Stop it', '停用'), () => clerkOrder(false), 'plain')))),
    known.length ? h('section', null, h('h2', null, L('Your other vaults', '您的其他金库')), known.map((x) => h('p', null, h('a', { href: '/approve?vault=' + x.vault, 'data-go': '' }, theirs(x.name))))) : null,
  ];
}
