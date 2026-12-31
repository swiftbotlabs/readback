import { h, put, L, wordTiles, stateTag } from './ui.js';
import { rb } from './lib.js';

const phone = () => { const s = h('span.ring'); s.innerHTML = '<svg viewBox="0 0 24 24" fill="#0b1f2a"><path d="M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>'; return s; };
/** For our own question on the page: a speech bubble, because no phone rings. */
export const bubble = () => { const s = h('span.ring'); s.innerHTML = '<svg viewBox="0 0 24 24" fill="#0b1f2a"><path d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>'; return s; };
export { phone };
const pick = () => rb.newPaperWords().split(' ').slice(0, 3);

/** Two invoices, one of them from a thief. The person plays the one who pays. No chain, no money. */
function practice() {
  const left = h('div.mail'), right = h('div.call'), box = h('div.practice', null, left, right);
  const rounds = [
    { thief: true, from: 'accounts@acme-tools.co', text: L('Hello, please note our wallet has changed. Kindly send invoice 2041 to the new one today, or we cannot ship.', '您好，我们的钱包已更换。请今天把 2041 号发票款付到新钱包，否则无法发货。'), amount: '4,200 USDT' },
    { thief: false, from: 'accounts@acme-tools.com', text: L('Hi, here is invoice 2042 for the drill heads. Same people, our first invoice in USDT.', '您好，这是钻头的 2042 号发票。还是我们，第一次用 USDT 收款。'), amount: '1,150 USDT' },
  ];
  const quiet = (text) => put(right, h('div.caller', null, (() => { const p = phone(); p.classList.add('still'); return p; })(), h('div', null, h('b', null, L('Acme\'s phone', 'Acme 的电话')), h('div.hint', { style: 'margin:0' }, text))));
  function start(i) {
    const r = rounds[i], w = pick();
    quiet(L('You have had this number for years.', '这个号码您存了很多年。'));
    put(left, h('header', null, L('From ', '发件人 '), h('b', null, 'Acme Tools'), ` <${r.from}>`), h('blockquote', null, r.text),
      h('div.row', null, h('button.go', { type: 'button', onclick: () => held(i, w) }, L(`Pay ${r.amount}`, `支付 ${r.amount}`))));
  }
  function held(i, w) {
    const r = rounds[i];
    put(left, h('div.row', { style: 'margin:0 0 14px;justify-content:space-between' }, h('b', { style: 'font-size:22px' }, r.amount), stateTag('held')),
      h('p', null, L('You have never paid this wallet, so the money waits. These are your three words:', '您从没向这个钱包付过款，所以钱先等着。这是您的三个词：')), wordTiles(w),
      h('div.row', null, h('button.go', { type: 'button', onclick: () => calling(i, w) }, L('Call Acme', '打电话给 Acme'))));
  }
  function calling(i, w) {
    const r = rounds[i];
    put(right, h('div.caller', null, phone(), h('div', null, h('b', null, 'Acme Tools'), h('div.hint', { style: 'margin:0' }, L('on the number you already had', '用您原来就有的号码')))),
      r.thief
        ? [h('p', { style: 'font-size:20px' }, L('"Our wallet has not changed. My Readback page says nobody is waiting to pay us. I see no words."', '“我们的钱包没换过。我的 Readback 页面显示没有人要付款给我们，我没看到任何词。”'))]
        : [h('p', { style: 'font-size:20px' }, L('"Yes, there is a payment waiting. I see:"', '“对，有一笔付款在等。我看到的是：”')), wordTiles(w)]);
    const same = h('button.plain', { type: 'button', onclick: () => done(i, !r.thief, true) }, L('Same words: send it', '词一样：付款'));
    const other = h('button.plain', { type: 'button', onclick: () => done(i, r.thief, false) }, L('Not the same: take it back', '词不一样：收回'));
    left.querySelector('.row:last-child').replaceWith(h('div.row', null, same, other));
    if (innerWidth < 821) right.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function done(i, right_, sent) {
    const r = rounds[i];
    const text = r.thief
      ? (sent ? L('That money went to the thief. The words were your chance to stop it.', '钱到了骗子手里。那三个词就是您拦下它的机会。') : L('4,200 USDT are back with you. The thief got nothing.', '4,200 USDT 回到您手里，骗子什么都没拿到。'))
      : (sent ? L('Acme is paid. Their next invoice goes out at once, without a call, until their wallet changes.', 'Acme 收到了。以后的发票立即付出，不用再打电话，直到钱包变更。') : L('You sent it back to yourself. Acme will ask where it is; you can pay again.', '您把钱收回来了。Acme 会来问，您可以再付一次。'));
    put(left, h('div.note.' + (right_ ? 'good' : 'bad'), null, h('b', null, text)),
      h('div.row', null, i === 0 ? h('button.go', { type: 'button', onclick: () => start(1) }, L('Next invoice', '下一张发票')) : [h('a.button.go', { href: '/me', 'data-go': '' }, L('Now with real money', '现在用真钱试')), h('button.plain', { type: 'button', onclick: () => start(0) }, L('Play again', '再来一次'))]));
    quiet(L('The call is over.', '通话结束。'));
    if (innerWidth < 821) left.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  start(0);
  return box;
}

export function home() {
  return [
    h('h1', { style: 'margin-top:22px' }, L('Call them. If they read back the same three words, the money is going to them.', '打个电话。对方念出同样的三个词，钱就是付给他的。')),
    h('p.lead', null, L('Readback holds the first payment to every new or changed wallet on X Layer until somebody has called.', '在 X Layer 上，付给新钱包或变更过的钱包的第一笔钱，Readback 会先留住，直到有人打过电话。')),
    h('div.row', null, h('a.button.go', { href: '/me', 'data-go': '' }, L('Get your pay link', '领取您的收款链接')), h('a.button.plain', { href: '/desk', 'data-go': '' }, L('Pay suppliers from a vault', '用金库付供应商'))),
    h('p.hint', { style: 'margin-top:12px' }, L('No wallet app and no gas needed. Your first payment comes from us: 0.0005 OKB, enough gas for hundreds of transfers.', '不需要钱包应用，也不需要 gas。第一笔款由我们付：0.0005 OKB,够几百次转账的 gas。')),
    h('section', null, h('span.badge', null, L('PRACTICE RUN: no real money', '练习：不是真钱')), h('h2', null, L('You pay the bills. An invoice has just come in.', '您负责付款。刚收到一张发票。')), practice()),
    h('section', null, h('h2', null, L('Why the call works', '为什么一个电话就够')),
      h('div.facts', null,
        h('div', null, h('h3', null, L('The thief can write to you. He cannot answer their phone.', '骗子能给您写信，但接不了对方的电话。')), h('p', null, L('A payment to his wallet shows its words on his page, not on your supplier\'s. Your supplier sees nothing, and says so.', '付给他的钱，词只出现在他的页面上，不会出现在您供应商那里。供应商什么都看不到，会直接告诉您。'))),
        h('div', null, h('h3', null, L('The words cannot be arranged in advance.', '这三个词无法事先安排。')), h('p', null, L('They are made from the payment and a block that comes after it. Matching them by trial would take about eight billion paid tries.', '它们由付款和其后的一个区块生成。靠试碰出同样的词，大约要付费尝试八十亿次。'))),
        h('div', null, h('h3', null, L('One call, then never again.', '打一次，以后不用。')), h('p', null, L('Later payments to the same wallet go out at once. When the wallet changes, the next payment waits again.', '以后付给同一钱包立即到账。钱包一旦变更，下一笔又会等待。'))))),
    h('section', null, h('h2', null, L('Why the keys are post-quantum', '为什么用抗量子密钥')),
      h('div.facts', null,
        h('div', null, h('h3', null, L('A stolen wallet key cannot redirect your pay link.', '钱包私钥被盗，也改不了您的收款链接。')), h('p', null, L('Only your ML-DSA-65 key can change where your link pays. X Layer checks that signature itself.', '只有您的 ML-DSA-65 密钥能更改收款钱包，签名由 X Layer 主网直接验证。'))),
        h('div', null, h('h3', null, L('A vault no ordinary key can empty.', '普通私钥掏不空的金库。')), h('p', null, L('The person who pays has a normal key. It reaches approved suppliers within a daily limit, even if a quantum computer works it out one day.', '付款人用普通密钥，只能在每日限额内付给已批准的供应商。即使有一天量子计算机算出这把密钥，也是如此。'))),
        h('div', null, h('h3', null, L('Twelve words on paper replace a lost phone or laptop.', '手机或电脑丢了，纸上的十二个词能找回。')), h('p', null, L('They make an SLH-DSA key, which rests on different mathematics from the daily key, so one discovery cannot break both.', '它们生成 SLH-DSA 密钥，数学基础与日常密钥不同，一次突破不会同时攻破两把。'))))),
    h('section', null, h('h2', null, L('What it costs', '费用')), h('p', null, L('Getting paid is free. The payer adds 0.1%, at most 1 dollar per payment. OKB payments are free. A payment that goes back returns the fee too.', '收款免费。付款方加付 0.1%,每笔最多 1 美元。OKB 付款免费。退回的付款连手续费一起退。')),
      h('div.row', null, h('a.button.go', { href: '/me', 'data-go': '' }, L('Get your pay link', '领取您的收款链接')))),
  ];
}
