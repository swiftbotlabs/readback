import { h, put, L, strip, ext, walletA, changed, theirs } from './ui.js';
import { rb, state, read, api, contract, addressLink, tidy, money } from './lib.js';
import { every } from './main.js';

export async function proof() {
  const nums = h('div'), listBox = h('div.stack');
  const cell = (n, t) => h('div', null, h('b', null, String(n)), t);
  const big = (v, t) => money(t, BigInt(v)).split(' ')[0];
  async function refresh() {
    const [c, pays] = await Promise.all([api('numbers'), read('paymentCount')]), o = c.others, w = c.welcome;
    if (changed(nums, { ...c, at: 0, block: 0 })) put(nums,
      h('h2', null, L('Other people', '其他人的使用')),
      h('div.numbers', null, cell(o.links, L(`payees who opened a pay link, ${o.payees} paid by somebody other than us`, `位收款人开通了链接，其中 ${o.payees} 位收到过我们以外的付款`)), cell(o.vaults, L('company vaults', '公司金库')), cell(o.payers, L('payers', '付款人')), cell(o.paid, L(`payments paid, ${o.waiting} waiting, ${o.returned} went back`, `已付款，${o.waiting} 笔等待，${o.returned} 笔退回`)), cell(o.repeat, L('pairs who paid more than once', '多次付款的付款人和收款人组合')), cell(big(o.usdt, rb.USDT0), L(`USDT paid out, ${big(o.usdc, rb.USDC)} USDC and ${big(o.okb, rb.OKB)} OKB`, `USDT 已付出，另有 ${big(o.usdc, rb.USDC)} USDC 和 ${big(o.okb, rb.OKB)} OKB`))),
      h('p', null, L(`Not counted above, because they are ours: ${w.payments} welcome payments of 0.0005 OKB, a gift from us to each new pay link, and ${c.film.payments} payments for our film. For all of it together, X Layer has accepted ${c.checks} post-quantum signatures.`, `以上不含我们自己的付款：${w.payments} 笔 0.0005 OKB 欢迎付款（我们送给每个新收款链接的礼物），以及影片用的 ${c.film.payments} 笔付款。全部加起来，X Layer 已验证通过 ${c.checks} 个抗量子签名。`)));
    const n = Number(pays), ids = Array.from({ length: Math.min(n, 12) }, (_, i) => n - i);
    const list = await Promise.all(ids.map(async (id) => tidy(id, await read('paymentInfo', [BigInt(id)]))));
    const names = await Promise.all(list.map(async (p) => (await read('cardInfo', [BigInt(p.card)])).name));
    if (changed(listBox, list)) put(listBox, list.map((p, i) => strip(p, theirs(names[i]))));
  }
  await refresh(); every(9000, refresh);
  return [
    h('h1', null, L('Everything Readback says is on X Layer', 'Readback 的一切都在 X Layer 上')),
    h('p', null, L('Counted straight from the contract, other people apart from us.', '直接从合约统计，其他人的使用与我们自己的分开。')),
    nums,
    h('div.two', null,
      h('div.panel', null, h('h2', null, L('The contract', '合约')), h('p', null, ext(addressLink(contract()), contract())), h('p', null, L('No owner, no upgrade, no pause. A payment can reach its payee or go back to its payer, and nobody else.', '没有所有者，不可升级，不可暂停。一笔付款只能到收款人，或退回付款人。')), h('p', null, L('Our welcome vault: ', '我们的欢迎金库：'), walletA(state.config.welcomeVault)), h('p', null, L('The fee goes to ', '手续费付给 '), walletA(await read('feeTo')))),
      h('div.panel', null, h('h2', null, L('Two signature checks', '两种签名验证')), h('p', null, h('b', null, 'ML-DSA-65'), ' ', h('code', null, '0x786c…0100'), ' ', L('for the keys on phones: opening a card, moving its wallet, approving a payee, vault orders.', '用于手机上的密钥：开卡、更换钱包、批准收款人、金库指令。')), h('p', null, h('b', null, 'SLH-DSA-SHA2-128s'), ' ', h('code', null, '0x786c…0101'), ' ', L('for the paper kit.', '用于纸质备份。')), h('p', null, L('One post-quantum signature per supplier, not one per payment. The signatures are 3,309 bytes, and X Layer blocks fill up at about 109 transfers that each carry one.', '每个供应商一次抗量子签名，而不是每笔付款一次。签名长 3,309 字节，如果每笔转账都带一个，X Layer 一个区块约 109 笔就满了。'), ' ', ext('https://ethresear.ch/t/a-dos-with-no-attacker-two-inscription-mints-left-x-layer-128-mb-behind/26545', L('The measurement', '测量来源'))))),
    h('section', null, h('h2', null, L('The latest payments', '最近的付款')), listBox),
    h('section', null, h('h2', null, L('Check it yourself', '自己验证')), h('p', null, L('Node 22 is all you need. The first command runs the whole product inside X Layer mainnet\'s own engine without sending anything, forged signatures included. The second one reads our live contract and tries to break it.', '只需要 Node 22。第一条命令在 X Layer 主网的执行环境中运行整个产品，包括伪造签名，但不发送任何交易。第二条读取线上合约并尝试攻破它。')), h('pre', null, 'git clone https://github.com/swiftbotlabs/readback\ncd readback && npm install\nnpm run dry-run\nnpm run verify')),
  ];
}
