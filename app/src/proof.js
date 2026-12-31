import { h, put, L, strip, ext, walletA, changed, theirs } from './ui.js';
import { rb, state, read, api, contract, addressLink, tidy } from './lib.js';
import { every } from './main.js';

export async function proof() {
  const nums = h('div.numbers'), listBox = h('div.stack');
  const cell = (n, t) => h('div', null, h('b', null, String(n)), t);
  async function refresh() {
    const [cards, pays, vaults, checks] = await Promise.all(['cardCount', 'paymentCount', 'vaultCount', 'postQuantumChecks'].map((f) => read(f)));
    put(nums, cell(cards, L('pay links', '收款链接')), cell(pays, L('payments, waiting ones included', '付款(含等待中)')), cell(vaults, L('vaults, one of them ours', '金库(其中一个是我们的)')), cell(checks, L('post-quantum signatures accepted by X Layer', 'X Layer 验证通过的抗量子签名')));
    const n = Number(pays), ids = Array.from({ length: Math.min(n, 12) }, (_, i) => n - i);
    const list = await Promise.all(ids.map(async (id) => tidy(id, await read('paymentInfo', [BigInt(id)]))));
    const names = await Promise.all(list.map(async (p) => (await read('cardInfo', [BigInt(p.card)])).name));
    if (changed(listBox, list)) put(listBox, list.map((p, i) => strip(p, theirs(names[i]))));
  }
  await refresh(); every(9000, refresh);
  return [
    h('h1', null, L('Everything Readback says is on X Layer', 'Readback 的一切都在 X Layer 上')),
    h('p', null, L('These numbers come straight from the contract. Our welcome payments are among them: every new card gets one.', '这些数字直接来自合约，其中包括我们的欢迎付款：每张新卡都有一笔。')),
    nums,
    h('div.two', null,
      h('div.panel', null, h('h2', null, L('The contract', '合约')), h('p', null, ext(addressLink(contract()), contract())), h('p', null, L('No owner, no upgrade, no pause. A payment can reach its payee or go back to its payer, and nobody else.', '没有所有者，不可升级，不可暂停。一笔付款只能到收款人，或退回付款人。')), h('p', null, L('Our welcome vault: ', '我们的欢迎金库：'), walletA(state.config.welcomeVault)), h('p', null, L('The fee goes to ', '手续费付给 '), walletA(await read('feeTo')))),
      h('div.panel', null, h('h2', null, L('Two signature checks', '两种签名验证')), h('p', null, h('b', null, 'ML-DSA-65'), ' ', h('code', null, '0x786c…0100'), ' ', L('for the keys on phones: opening a card, moving its wallet, approving a payee, vault orders.', '用于手机上的密钥：开卡、更换钱包、批准收款人、金库指令。')), h('p', null, h('b', null, 'SLH-DSA-SHA2-128s'), ' ', h('code', null, '0x786c…0101'), ' ', L('for the paper kit.', '用于纸质备份。')), h('p', null, L('One post-quantum signature per supplier, not one per payment. The signatures are 3,309 bytes, and X Layer blocks fill up at about 109 transfers that each carry one.', '每个供应商一次抗量子签名，而不是每笔付款一次。签名长 3,309 字节，如果每笔转账都带一个，X Layer 一个区块约 109 笔就满了。'), ' ', ext('https://ethresear.ch/t/a-dos-with-no-attacker-two-inscription-mints-left-x-layer-128-mb-behind/26545', L('The measurement', '测量来源'))))),
    h('section', null, h('h2', null, L('The latest payments', '最近的付款')), listBox),
    h('section', null, h('h2', null, L('Check it yourself', '自己验证')), h('p', null, L('Node 22 is all you need. The first command runs the whole product inside X Layer mainnet\'s own engine without sending anything, forged signatures included. The second one reads our live contract and tries to break it.', '只需要 Node 22。第一条命令在 X Layer 主网的执行环境中运行整个产品，包括伪造签名，但不发送任何交易。第二条读取线上合约并尝试攻破它。')), h('pre', null, 'git clone https://github.com/swiftbotlabs/readback\ncd readback && npm install\nnpm run dry-run\nnpm run verify')),
  ];
}
