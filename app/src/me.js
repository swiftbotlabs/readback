import { h, put, L, action, field, copyBox, qr, toast, strip, waitingWords, wordTiles, wholeWallet, txA, short, walletA, day, say, changed, theirs, quoted } from './ui.js';
import { rb, state, store, save, read, relay, api, keyFrom, contract, soon, payments, words, isAddress, getAddress, wallets, connect, sleep, money, payerName, speck, tidy } from './lib.js';
import { bubble } from './home.js';
import { payFields, invoiceLink } from './pay.js';
import { go, every } from './main.js';

export const payLink = (id) => `${location.origin}/p/${id}`;
const GOAL = L('Your pay link', '您的收款链接');

export async function me() {
  const s = store();
  if (!s.card) return form();
  return board(s.card);
}

// ------------------------------------------------------------ open a card
function form() {
  const name = h('input', { maxlength: 48, autocomplete: 'organization', placeholder: L('Acme Tools', 'Acme 工具') });
  const wallet = h('input.mono', { spellcheck: 'false', autocomplete: 'off', placeholder: '0x…', maxlength: 42 });
  const half = store().pendingCard;
  if (half) { name.value = half.name; wallet.value = half.wallet; }
  const list = wallets();
  const out = h('div');
  const submit = action(L('Open my pay link', '开通收款链接'), async () => {
    const n = name.value.trim(), w = wallet.value.trim();
    if (!n) { name.focus(); return toast(L('Please give a name people know you by.', '请填写别人认识您的名称。'), true); }
    if (new TextEncoder().encode(n).length > 48) return toast(L('This name is too long.', '名称太长。'), true);
    if (!isAddress(w, { strict: false }) || /^0x0{40}$/.test(w)) { wallet.focus(); return toast(L('This is not a wallet address. It starts with 0x and has 42 characters.', '这不是钱包地址。它以 0x 开头，共 42 个字符。'), true); }
    const old = store().pendingCard, same = old && old.name === n && old.wallet === getAddress(w);
    // stored before it is sent: a retry after a lost answer goes on with the same key and the same paper kit
    const p = same ? old : { name: n, wallet: getAddress(w), seed: rb.deviceKey().seed, kit: rb.newPaperWords() };
    save({ pendingCard: p });
    put(out, h('p.hint', null, L('Making your key and opening the link on X Layer. About five seconds…', '正在生成密钥并在 X Layer 上开通链接，大约五秒…')));
    await sleep(40);
    try { await openNow(p); } finally { put(out); }
    go('/me');
  }, 'go');
  return [
    h('h1', null, L('Get a pay link that nobody can redirect', '领取一个谁也改不了的收款链接')),
    h('div.two', null,
      h('div.panel', null,
        field(L('Name', '名称'), name, L('What the person who pays you calls you. It is public.', '付款人怎么称呼您。公开可见。')),
        field(L('Wallet that gets the money (X Layer)', '收款钱包(X Layer)'), wallet, L('Any X Layer address, also one from an exchange that lists X Layer deposits.', '任意 X Layer 地址，也可以是支持 X Layer 充值的交易所地址。')),
        list.length ? h('div.row', { style: 'margin:-6px 0 18px' }, list.slice(0, 3).map((w) => h('button.quiet', { type: 'button', onclick: async () => { try { wallet.value = (await connect(w)).address; } catch (e) { toast(say(e), true); } } }, L(`Use my ${w.name} address`, `使用 ${w.name} 的地址`)))) : null,
        submit, out),
      h('div', null, h('h2', null, L('What happens next', '接下来')),
        h('p', null, L('Your browser makes a post-quantum key. It stays on this device.', '浏览器会生成一把抗量子密钥，只留在这台设备上。')),
        h('p', null, L('We send your card to X Layer and pay the gas.', '我们把您的收款卡发送到 X Layer,gas 由我们付。')),
        h('p', null, L('Then we pay you 0.0005 OKB. It waits until you have answered one question, here on this page. No phone rings. Later, people who pay you ask you the same on the phone.', '然后我们付您 0.0005 OKB。它会等您在本页回答一个问题，不会有真的电话。以后付款给您的人会在电话里问同样的问题。')),
        details(L('I have a pay link and lost my phone or laptop', '我有收款链接，但手机或电脑丢了'), recoverForm()))),
  ];
}
const details = (title, ...body) => h('details', null, h('summary', null, title), h('div', null, ...body));

async function openNow(p) {
  const key = keyFrom(p.seed), recovery = rb.paperKit(p.kit).pk;
  let id = Number(await read('cardOfKey', [key.hash])), tx;
  if (id) { // a card with this key exists already: it must be the very one we asked for
    const c = await read('cardInfo', [BigInt(id)]);
    if (c.wallet !== p.wallet || c.name !== p.name || c.recovery !== recovery) { save({ pendingCard: undefined }); throw new Error(L('Somebody else used this key. Nothing was opened; please press the button again.', '有人用了这把密钥。没有开卡，请再按一次。')); }
  } else {
    const r = await relay(contract(), rb.openCardCall(contract(), key, { name: p.name, wallet: p.wallet, recovery }));
    tx = r.tx; id = Number(r.events.find((e) => e.name === 'CardOpened').args.card);
  }
  save({ card: { id, seed: p.seed, tx, kit: p.kit }, pendingCard: undefined, welcome: 'new' });
}

/** Asked for once the link works and the first payment is there. The words leave this device when they are on paper. */
function paperPanel(card, info) {
  const kit = card.kit.split(' '), ok = h('input', { type: 'checkbox' });
  const text = () => `Readback paper kit\n${info.name}\nPay link: ${payLink(card.id)}\n\n${kit.map((w, i) => `${i + 1}. ${w}`).join('\n')}\n\nThese 12 words put a new key on your card if this device is lost.\nAnyone who has them can take over the card. Keep them on paper.\n${location.origin}/me\n`;
  return h('section', null, h('div.panel', null, h('h2', null, L('One thing left: twelve words on paper', '还差一步：把十二个词写在纸上')),
    h('p', null, L('If this device is lost, these words put a new key on your link. Nobody can look them up for you. Do it before larger amounts come in.', '这台设备丢了，用这些词给链接换新密钥。没有人能替您查到它们。请在收大额款之前完成。')),
    details(L('Show the words', '显示这些词'), h('ol.kit', null, kit.map((w) => h('li', null, w))),
      h('div.row', { style: 'margin:0 0 18px' }, h('button.quiet', { type: 'button', onclick: () => { const a = h('a', { href: URL.createObjectURL(new Blob([text()], { type: 'text/plain' })), download: 'readback-paper-kit.txt' }); a.click(); } }, L('Download to print', '下载打印')), h('button.quiet', { type: 'button', onclick: () => print() }, L('Print', '打印'))),
      h('label.check', null, ok, h('span', null, L('I have written them down', '我已经抄好'))),
      h('div.row', null, action(L('Done, forget them here', '完成，从本机删除'), async () => {
        if (!ok.checked) return toast(L('Please write the words down first, then tick the box.', '请先抄下这些词，再打勾。'), true);
        const c = store().card; delete c.kit; save({ card: c }); go('/me');
      })))));
}

/** Amount and note go into the link, so the payer has nothing to type. */
function invoiceMaker(id) {
  const f = payFields(), out = h('div', { style: 'margin-top:16px' });
  return h('div.panel', null, h('div.two', null, h('div', null, f.el, action(L('Make the link', '生成链接'), async () => {
    const x = f.get(), link = invoiceLink(id, { amount: f.amount.value.trim().replace(/,/g, ''), symbol: x.symbol, memo: x.memo });
    put(out, h('p', null, h('b', null, `${money(x.token, x.amount)}${x.memo ? ' · ' + x.memo : ''}`)), copyBox(link), h('div', { style: 'margin-top:14px' }, qr(link)));
  })), h('div', null, h('p', null, L('The payer opens it, sees the amount and your note, and pays in USDT, USDC or OKB. The first time, they call you for the three words.', '付款人打开后就能看到金额和备注，用 USDT、USDC 或 OKB 付款。第一次付款时，他们会打电话向您核对三个词。')), out)));
}

/** The payer reads out the number on their screen: open exactly that payment, however many others there are. */
function finder(card) {
  const n = h('input', { inputmode: 'numeric' }), out = h('div', { style: 'margin-top:14px' });
  return [field(L('Payment number', '付款编号'), n), action(L('Show it', '查看'), async () => {
    const id = Number(n.value.trim());
    const p = Number.isSafeInteger(id) && id > 0 ? await read('paymentInfo', [BigInt(id)]).then((x) => tidy(id, x)).catch(() => null) : null;
    put(out, !p || p.card !== card ? h('p.note.bad', null, L('That payment is not to you. Tell them so: they should take it back.', '这笔款不是付给您的。请告诉对方收回。')) : strip(p, walletA(p.payer), p.state === 'held' && h('div.strip-more', null, waitingWords(p))));
  }), out];
}

function recoverForm() {
  const link = h('input', { placeholder: `${location.host}/p/12` }), kit = h('textarea.mono', { rows: 3, spellcheck: 'false', autocapitalize: 'off' });
  return [field(L('Your pay link or card number', '收款链接或卡号'), link), field(L('The 12 words from your paper kit', '纸质备份上的 12 个词'), kit),
    action(L('Put a new key on my card', '给收款卡换新密钥'), async () => {
      const id = Number((link.value.match(/(\d+)\/?\s*$/) || [])[1]);
      if (!id) return toast(L('Please enter the number at the end of your pay link.', '请输入收款链接末尾的数字。'), true);
      const k = rb.paperKit(kit.value), info = await read('cardInfo', [BigInt(id)]);
      if (info.recovery !== k.pk) return toast(L('These words belong to another card.', '这些词属于另一张卡。'), true);
      // the new key is stored before it is sent, so a lost answer never leaves the card with a key nobody has
      const draft = store().rescue?.id === id ? store().rescue : { id, seed: rb.deviceKey().seed };
      save({ rescue: draft });
      const key = keyFrom(draft.seed);
      await sleep(30);
      if (info.key !== key.hash) await relay(contract(), rb.recoverCardCall(contract(), k, key, { card: id, nonce: info.nonce }));
      save({ card: { id, seed: key.seed }, rescue: undefined, pendingCard: undefined, welcome: 'done' });
      toast(L('Your card has a new key. The old device can no longer change it.', '收款卡已换新密钥，旧设备不能再更改它。'));
      go('/me');
    })];
}

// --------------------------------------------------------------- my card
async function board(card) {
  const [info] = await Promise.all([read('cardInfo', [BigInt(card.id)])]);
  const key = keyFrom(card.seed);
  const mine = info.key === key.hash;
  const callBox = h('div'), listBox = h('div.stack');
  const link = payLink(card.id);
  async function refresh() {
    const list = await payments('card', BigInt(card.id));
    const welcome = state.config.welcomeVault.toLowerCase();
    const names = Object.fromEntries(await Promise.all([...new Set(list.map((p) => p.payer))].map(async (a) => [a, await payerName(a)])));
    const held = list.filter((p) => p.state === 'held');
    const shown = list.filter((p) => !speck(p)).slice(0, 60), specks = list.filter(speck);
    if (changed(listBox, list)) put(listBox, list.length ? [...shown, ...specks.slice(0, 5)].map((p) => strip(p, p.payer.toLowerCase() === welcome ? L('Readback Welcome', 'Readback 欢迎金库') : names[p.payer] ? [theirs(names[p.payer]), walletA(p.payer)] : walletA(p.payer),
      p.state === 'held' && p.payer.toLowerCase() !== welcome && h('div.strip-more', null, h('p', null, h('b', null, L('When they call you, read these words to them:', '对方来电时，把这些词念给他：'))), waitingWords(p, L('Do you know this payer? If you expect no money, tell them so. Nothing is lost.', '您认识这位付款人吗？如果您没有在等这笔钱，就直接告诉对方，不会有损失。')))))
      : h('p', null, L('No payments yet. Send somebody your link.', '还没有付款。把链接发给别人吧。')));
    return held;
  }
  const s = store();
  if (mine && s.welcome !== 'done') welcome(callBox, card.id, refresh);
  await refresh();
  every(6000, refresh);

  const to = h('input.mono', { placeholder: '0x…', maxlength: 42, spellcheck: 'false', autocomplete: 'off' });
  return [
    h('h1', null, GOAL),
    !mine && h('p.note.bad', null, L('This card has a newer key on another device. This device can no longer change it.', '这张卡在另一台设备上有了更新的密钥，本设备不能再更改它。')),
    callBox,
    h('div.two', { style: 'margin-top:20px' },
      h('div.panel', null, h('p', null, L('Send this to anybody who pays you. The first time, they will call you.', '把它发给付款给您的人。第一次付款时，他们会打电话给您。')), copyBox(link),
        h('div.row', null, navigator.share ? h('button', { type: 'button', onclick: () => navigator.share({ title: 'Readback', text: L(`Pay ${info.name} on X Layer`, `在 X Layer 上付款给 ${info.name}`), url: link }).catch(() => {}) }, L('Share', '分享')) : null, h('a.button.plain', { href: '/p/' + card.id, 'data-go': '' }, L('See it as a payer', '以付款人身份查看'))),
        h('div', { style: 'margin-top:20px' }, qr(link))),
      cardFace(card.id, info)),
    mine && card.kit ? paperPanel(card, info) : null,
    h('section', null, h('h2', null, L('Send an invoice', '发送发票')), invoiceMaker(card.id)),
    h('section', null, h('h2', null, L('Payments to you', '付给您的款')), listBox, details(L('They name a payment number and you do not see it', '对方报了付款编号，但您没看到'), finder(card.id))),
    mine && h('section', null,
      details(L('Move payouts to another wallet', '更换收款钱包'), h('p', null, L('Signed with the post-quantum key on this device. Everybody who pays you will call once more before their next payment.', '用本机的抗量子密钥签名。每位付款人在下次付款前都会再打一次电话。')),
        field(L('New wallet', '新钱包'), to), action(L('Move payouts', '更换'), async () => {
          const w = to.value.trim();
          if (!isAddress(w, { strict: false })) return toast(L('This is not a wallet address.', '这不是钱包地址。'), true);
          const now = await read('cardInfo', [BigInt(card.id)]);
          await relay(contract(), rb.changeWalletCall(contract(), key, { card: card.id, wallet: getAddress(w), nonce: now.nonce, deadline: soon() }));
          toast(L('Done. Your link now pays the new wallet.', '完成。您的链接现在付到新钱包。')); go('/me');
        })),
      details(L('Take this card off this device', '从本设备移除这张卡'), h('p', null, L('The card stays on X Layer. You will need your 12 words to manage it again.', '收款卡仍在 X Layer 上。要再次管理它，需要您的 12 个词。')), h('button.plain', { type: 'button', onclick: () => { if (confirm(L('Do you have the 12 words on paper?', '12 个词已抄在纸上了吗？'))) { save({ card: undefined, welcome: undefined }); go('/me'); } } }, L('Remove from this device', '从本设备移除')))),
  ];
}

export function cardFace(id, info, extra) {
  return h('div.cardface', null, h('p', { style: 'margin:0 0 6px;color:#b7cbd5' }, L(`Card ${id}`, `收款卡 ${id}`)), h('h2', null, theirs(info.name)), wholeWallet(info.wallet),
    h('dl', null, h('dt', null, L('Open since', '开通于')), h('dd', null, day(Number(info.openedAt))),
      h('dt', null, L('Wallet', '钱包')), h('dd', null, info.version === 1n ? L('never changed', '从未变更') : L(`changed ${info.version - 1n} time${info.version > 2n ? 's' : ''}, last on ${day(Number(info.changedAt))}`, `变更过 ${info.version - 1n} 次，最近 ${day(Number(info.changedAt))}`)),
      h('dt', null, L('Key', '密钥')), h('dd', null, L('ML-DSA-65, checked by X Layer', 'ML-DSA-65，由 X Layer 验证')), extra));
}

// ------------------------------------------- our welcome payment and call
async function welcome(box, card, refresh) {
  const seen = (text) => put(box, h('div.call', null, h('div.caller', null, bubble(), h('b', null, text))));
  try {
    seen(L('Your card is open. We are sending your first payment…', '收款卡已开通。我们正在付第一笔款…'));
    let r;
    try { r = await api('welcome', { card }); } catch (e) { save({ welcome: 'done' }); return put(box, h('p.note', null, say(e))); }
    if (r.state === 'paid' || r.state === 'returned') { save({ welcome: 'done' }); put(box); return refresh(); }
    const p = (await payments('card', BigInt(card), 50)).find((x) => x.id === Number(r.payment));
    await refresh();
    const right = await words(p);
    const others = [...right];
    while (others.length < 9) { const w = rb.allWords[crypto.getRandomValues(new Uint32Array(1))[0] % 2048]; if (!others.includes(w)) others.push(w); }
    const pad = h('div.pad'), said = h('div.said'), msg = h('p.hint', null, L('Tap the three words in order.', '按顺序点这三个词。'));
    let mine = [];
    const asks = (title, text) => h('div.caller', null, bubble(), h('div', null, h('b', null, title), h('div', null, text)));
    // 1. the question is on this page; 2. the words, alone; 3. the words are covered, and are said from memory
    const first = () => put(box, h('div.call', null,
      asks(L(`Waiting for you: ${money(p.token, p.amount)}`, `等您确认：${money(p.token, p.amount)}`), L('Before it leaves, we check that we are paying the right person. We ask here on this page. No phone rings.', '付出之前，我们要确认付对了人。我们就在本页提问，不会有真的电话。')),
      h('div.row', null, h('button.go', { type: 'button', onclick: show }, L('Show my three words', '显示我的三个词')))));
    const show = () => put(box, h('div.call', null, h('p', null, L('These are on your page and on ours. A thief with another link would see others.', '这三个词同时在您和我们的页面上。用别的链接的骗子看到的是别的词。')), wordTiles(right), h('p', null, L('Keep them in mind for a moment.', '请记住片刻。')),
      h('div.row', null, h('button.go', { type: 'button', onclick: ask }, L('I can say them', '我能念出来')))));
    const draw = () => {
      put(said, mine.length ? mine.map((w) => h('span.tile', { style: 'font-size:20px;padding:10px 12px;animation:none' }, w)) : h('span.hint', { style: 'margin:0' }, L('You say…', '您念的是…')));
      put(pad, [...others].sort().map((w) => h('button' + (mine.includes(w) ? '.on' : ''), { type: 'button', onclick: async () => { if (mine.includes(w) || mine.length > 2) return; mine.push(w); draw(); if (mine.length === 3) await answer(); } }, w)));
    };
    const ask = () => { mine = []; draw(); put(box, h('div.call', null, asks(L('Readback asks', 'Readback 提问'), L('"We are about to pay you. Which three words do you see?"', '“我们正要付款给您。您看到哪三个词？”')), said, pad, msg, h('button.link', { type: 'button', style: 'color:#fff', onclick: show }, L('Look at my words again', '再看一次我的词')))); };
    const answer = async () => {
      msg.textContent = L('Checking your words. Our approver signs with ML-DSA-65…', '正在核对。我们的审批人正用 ML-DSA-65 签名…');
      try {
        const said_ = mine.join(' '), key = keyFrom(store().card.seed);
        const a = await api('answer', { card, words: said_, pk: key.pk, sig: rb.answerSig(contract(), key, { card, words: said_ }) });
        if (a.state === 'paid') {
          save({ welcome: 'done' });
          put(box, h('div.note.good', { style: 'font-size:19px' }, h('b', null, L(`${money(p.token, p.amount)} are in your wallet.`, `${money(p.token, p.amount)} 已到您的钱包。`)), ' ', L('That was a readback. The first time somebody pays you, they phone you and ask the same question.', '这就是一次回读。以后有人第一次付款给您，会打电话问同样的问题。'), ' ', a.tx && txA(a.tx)));
        } else if (a.state === 'returned') { save({ welcome: 'done' }); put(box, h('p.note.bad', null, L('Three times wrong, so the money went back. That is what a thief gets. Your pay link works all the same.', '错了三次，钱已退回。骗子得到的就是这个结果。您的收款链接照常可用。'))); } else {
          msg.textContent = L(`Those were not the words. ${a.left} more ${a.left === 1 ? 'try' : 'tries'}, then the money goes back.`, `词不对。还可以试 ${a.left} 次，之后钱会退回。`); mine = []; draw();
        }
        refresh();
      } catch (e) { msg.textContent = say(e); mine = []; draw(); }
    };
    first();
  } catch (e) { put(box, h('p.note', null, say(e), ' ', h('button.quiet', { type: 'button', onclick: () => welcome(box, card, refresh) }, L('Try again', '重试')))); }
}
