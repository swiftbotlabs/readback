// Every flow in a real browser, against the private copy of the chain (scripts/local.mjs + wrangler dev).
import { createRequire } from 'node:module'; import { readFileSync, mkdirSync } from 'node:fs';
import { privateKeyToAccount } from 'viem/accounts';
import { createWalletClient, createPublicClient, http } from 'viem';
const { chromium, devices } = createRequire(process.env.PLAYWRIGHT || import.meta.url)('playwright');
const APP = process.env.APP || 'http://127.0.0.1:28795', RPC = 'http://127.0.0.1:28545', OUT = new URL('../shots/', import.meta.url).pathname; mkdirSync(OUT, { recursive: true });
const local = JSON.parse(readFileSync(new URL('../local.log', import.meta.url), 'utf8').split('\n').find((l) => l.startsWith('{')));
const chain = { id: 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const payer = privateKeyToAccount(local.testPayerKey), wal = createWalletClient({ chain, transport: http(RPC), account: payer }), pub = createPublicClient({ chain, transport: http(RPC), pollingInterval: 300 });
let bad = 0; const check = (what, ok, extra = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${ok ? '' : extra}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
async function person(name, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts, bypassCSP: true, locale: opts.locale || 'en-GB' }); const p = await ctx.newPage(); p.setDefaultTimeout(12000);
  p.on('pageerror', (e) => { bad++; console.log('PAGE ERROR', name, e.message); }); p.on('console', (m) => { if (m.type() === 'error') console.log('console', name, m.text().slice(0, 200)); });
  p.on('dialog', (d) => d.accept());
  p.shot = async (n) => { await p.waitForTimeout(450); const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); check(`${n}: no sideways scroll`, wide <= 0, `${wide}px`); await p.screenshot({ path: `${OUT}${n}.png`, fullPage: true }); };
  return p;
}
async function giveWallet(p) {
  await p.exposeFunction('__wallet', async (method, params) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [payer.address];
    if (method === 'eth_chainId') return '0xc4';
    if (method === 'eth_signTypedData_v4') { const d = JSON.parse(params[1]); delete d.types.EIP712Domain; return payer.signTypedData({ ...d }); }
    if (method === 'eth_sendTransaction') { const t = params[0]; return wal.sendTransaction({ to: t.to, data: t.data, value: BigInt(t.value || 0) }); }
    return pub.request({ method, params });
  });
  await p.addInitScript(() => { const provider = { request: ({ method, params }) => window.__wallet(method, params), on() {}, removeListener() {} }; const say = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: { uuid: '1', name: 'OKX Wallet', rdns: 'com.okex.wallet', icon: '' }, provider }) })); window.addEventListener('eip6963:requestProvider', say); say(); });
}
const words = async (p, sel) => { await p.waitForSelector(`${sel} .tiles:not(.wait) .tile`); return p.$$eval(`${sel} .tiles:not(.wait) .tile`, (e) => e.map((x) => x.textContent).slice(0, 3)); };
const btn = (p, name) => p.getByRole('button', { name });
const newAddr = () => privateKeyToAccount('0x' + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')).address;

// ---- home, practice run
const v = await person('visitor'); await v.goto(APP); await v.shot('home');
await btn(v, 'Pay 4,200 USDT').click(); await btn(v, 'Call Acme').click(); await v.shot('home-call');
await btn(v, 'Not the same: take it back').click(); check('practice: thief gets nothing', await v.getByText('The thief got nothing').isVisible());
await btn(v, 'Next invoice').click(); await btn(v, 'Pay 1,150 USDT').click(); await btn(v, 'Call Acme').click();
const [a, b] = await v.$$eval('.practice .tiles', (t) => t.map((x) => x.textContent)); check('practice: real Acme reads the same words', a === b);
await btn(v, 'Same words: send it').click(); check('practice: Acme is paid', await v.getByText('Acme is paid').isVisible());

// ---- payee on a phone: card, paper kit, welcome payment, call
const acme = await person('acme', devices['iPhone 13']); await acme.goto(APP + '/me');
const acmeWallet = newAddr(); await acme.getByLabel('Name').fill('Acme Tools'); await acme.getByLabel('Wallet that gets the money').fill('0x12'); await btn(acme, 'Open my pay link').click();
check('a bad address is refused', await acme.getByText('This is not a wallet address').isVisible());
await acme.shot('me-form'); await acme.getByLabel('Wallet that gets the money').fill(acmeWallet); await btn(acme, 'Open my pay link').click();
const t0 = Date.now(); await btn(acme, 'Show my three words').waitFor(); console.log(`     link open and our question there after ${((Date.now() - t0) / 1000).toFixed(1)} s`); await acme.shot('me-call');
await btn(acme, 'Show my three words').click(); const w1 = await words(acme, '.call'); check('the words come alone, no buttons to match them with', (await acme.locator('.pad').count()) === 0); await acme.shot('me-words'); await btn(acme, 'I can say them').click(); check('and they are covered when we ask', (await acme.locator('.call .tiles').count()) === 0); await acme.shot('me-ask'); const wrong = await acme.$$eval('.pad button', (l) => l.map((x) => x.textContent)); const not = wrong.filter((x) => !w1.includes(x)).slice(0, 3);
for (const x of not) await acme.locator('.pad').getByRole('button', { name: x, exact: true }).click(); await acme.getByText('Those were not the words').waitFor(); check('wrong words are refused', true);
for (const x of w1) await acme.locator('.pad').getByRole('button', { name: x, exact: true }).click(); await acme.getByText('are in your wallet').waitFor();
check('welcome OKB arrived', (await pub.getBalance({ address: acmeWallet })) === 500000000000000n); await acme.shot('me-board');
await acme.getByText('Show the words').click(); const kit = await acme.$$eval('.kit li', (l) => l.map((x) => x.textContent)); check('paper kit has 12 words', kit.length === 12); await acme.shot('me-kit');
await btn(acme, 'Done, forget them here').click(); await acme.getByText('write the words down first').waitFor(); check('must tick the box first', true); await acme.getByLabel('I have written them down').check(); await btn(acme, 'Done, forget them here').click(); await acme.waitForFunction(() => !JSON.parse(localStorage.getItem('readback/1')).card.kit && !document.querySelector('.kit')); check('the words are gone from the phone', true);
const link = await acme.locator('.copy code').first().textContent(); const id = link.match(/\d+$/)[0];

// ---- a stranger pays from a wallet
const pay = await person('payer'); await giveWallet(pay); await pay.goto(`${APP}/p/${id}`); await pay.shot('pay-form');
await pay.getByLabel('Amount').first().fill('0'); await btn(pay, 'Pay with OKX Wallet').click(); check('zero is refused', await pay.getByText('above zero').isVisible());
await pay.locator('.inline input').fill('250'); await pay.getByLabel('Note').fill('INV-2041'); await btn(pay, 'Pay with OKX Wallet').click();
const w2 = await words(pay, '.strip.held'); await pay.shot('pay-held'); await acme.waitForSelector('.strip.held'); const w3 = await words(acme, '.strip.held'); check('payer and payee see the same three words', w2.join() === w3.join(), w2 + ' / ' + w3); await acme.shot('me-held');
await btn(pay, 'They read back the same words').click(); await pay.waitForSelector('.strip.paid'); 
const erc = [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }]; const bal = (t, w) => pub.readContract({ address: t, abi: erc, functionName: 'balanceOf', args: [w] }); const USDT = '0x779Ded0c9e1022225f8E0630b35a9b54bE713736';
check('250 USDT arrived in full', (await bal(USDT, acmeWallet)) === 250_000000n);
await pay.locator('.inline input').fill('10'); await btn(pay, /^Pay (from|with)/).click(); await pay.waitForFunction(() => document.querySelectorAll('.strip.paid').length === 2); check('second payment is instant', (await bal(USDT, acmeWallet)) === 260_000000n);
await pay.locator('.inline select').selectOption('OKB'); await pay.locator('.inline input').fill('0.01'); await btn(pay, /^Pay (from|with)/).click(); await pay.waitForFunction(() => document.querySelectorAll('.strip.paid').length === 3); check('OKB payment works', true); await pay.shot('pay-done');

// ---- Acme moves wallet: held again, taken back
const acmeNew = newAddr(); await acme.getByText('Move payouts to another wallet').click(); await acme.getByLabel('New wallet').fill(acmeNew); await btn(acme, 'Move payouts').click(); await acme.getByText('changed 1 time').waitFor();
await pay.reload(); await pay.getByText('Their wallet has changed since you last called').waitFor(); check('payer is told about the change', true);
const before = await bal(USDT, payer.address); await pay.locator('.inline input').fill('99'); await btn(pay, /^Pay (from|with)/).click(); await pay.waitForSelector('.strip.held'); await btn(pay, 'Not the same: take it back').click(); await pay.waitForSelector('.strip.returned'); check('taken back in full, fee included', (await bal(USDT, payer.address)) === before);

// ---- vault: clerk on a computer, approver on a phone
const clerk = await person('clerk'); await clerk.goto(APP + '/desk'); await clerk.shot('desk-form'); await clerk.getByLabel('Company').fill('Globex'); await btn(clerk, 'Pair the approver').click(); const pair = await clerk.locator('.copy code').textContent(); await clerk.shot('desk-pair');
const boss = await person('boss', devices['Pixel 7']); await boss.goto(pair.replace(/^https?:\/\/[^/]+/, APP)); const bk = (await boss.$$eval('.kit li', (l) => l.map((x) => x.textContent))).join(' '); await boss.getByLabel('I have written them down').check(); await btn(boss, 'Open the vault').click(); await boss.getByText('The vault is open').waitFor(); await clerk.getByText('The vault is open').waitFor();
const same = (await clerk.locator('.note.good p').nth(1).textContent()) === (await boss.locator('.note.good p').nth(1).textContent()); check('both screens show the same pairing words', same); await boss.shot('approve-new'); await btn(clerk, 'Yes, the same').click();
const vault = await clerk.locator('.deposit code').textContent(); await wal.sendTransaction({ to: vault, value: 10n ** 17n }); await wal.writeContract({ address: USDT, abi: [{ type: 'function', name: 'transfer', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] }], functionName: 'transfer', args: [vault, 3000_000000n] });
await clerk.waitForFunction(() => document.querySelector('.numbers b')?.textContent === '3,000'); await clerk.getByLabel('To', { exact: true }).fill(link); await clerk.locator('.inline input').fill('4000'); await btn(clerk, 'Pay').click(); await clerk.getByText('The vault has too little').waitFor(); check('too much for the vault is refused before sending', true);
await clerk.locator('.inline input').fill('1200'); await clerk.getByRole('textbox', { name: 'Note', exact: true }).fill('INV-77'); await btn(clerk, 'Pay').click(); const w4 = await words(clerk, '.strip.held'); await clerk.shot('desk-held'); await boss.waitForSelector('.strip.held'); const w5 = await words(boss, '.strip.held'); const w6 = await words(acme, '.strip.held'); check('clerk, approver and supplier see the same words', w4.join() === w5.join() && w5.join() === w6.join()); await boss.shot('approve-held');
await btn(boss, 'They read back the same words').click(); await boss.waitForSelector('.strip.paid'); check('supplier is paid at the new wallet', (await bal(USDT, acmeNew)) === 1200_000000n);
await clerk.locator('.inline input').fill('5'); await btn(clerk, 'Pay').click(); await clerk.getByText('Paid at once').waitFor(); check('next invoice is instant', true);
await boss.getByText('Take money out').click(); await boss.locator('details[open] .inline input').fill('100'); const out = newAddr(); await boss.getByLabel('To wallet').fill(out); await btn(boss, 'Take out').click(); await boss.getByText('Done.').waitFor(); check('approver takes 100 USDT out', (await bal(USDT, out)) === 100_000000n);
await boss.getByText('Take money out').click(); await boss.getByText('Change the daily limit').click(); await boss.getByLabel('Dollars per day').fill('1206'); await btn(boss, 'Change').click(); await boss.waitForTimeout(3500); await clerk.waitForTimeout(6500); await clerk.locator('.inline input').fill('50'); await btn(clerk, 'Pay').click(); await clerk.getByText('daily limit').last().waitFor(); check('daily limit holds', true);

// ---- the approver's phone is lost too
const bossKit = bk; const boss2 = await person('boss2', devices['Pixel 7']); await boss2.goto(APP + '/approve'); await boss2.getByText('phone or laptop is lost').click(); await boss2.getByLabel('The vault').fill(vault); await boss2.getByLabel('The 12 words').fill(bossKit); await btn(boss2, 'Make this device the approver').click(); await boss2.getByText('ended with the old key').waitFor(); await boss2.shot('approve-rescued');
await clerk.reload(); await clerk.getByText('Pay an invoice').waitFor(); await clerk.getByLabel('To', { exact: true }).fill(link); await clerk.locator('.inline input').fill('1'); await btn(clerk, 'Pay').click(); await clerk.locator('#toast.bad').waitFor(); check('clerk is out after the approver was replaced', true);
const clerkAddr = await clerk.locator('p.hint code').last().textContent(); await boss2.getByText('Who may pay invoices').click(); await boss2.getByLabel('Address of the clerk').fill(clerkAddr); await btn(boss2, 'Allow it').click(); await boss2.getByText('Done.').waitFor(); await boss2.getByText('Change the daily limit').click(); await boss2.getByLabel('Dollars per day').fill('5000'); await btn(boss2, 'Change').click(); await boss2.waitForTimeout(4000); await btn(clerk, 'Pay').click(); await clerk.getByText('Held. Now the approver calls them').waitFor(); check('named again, the clerk pays, and the old approval is gone: held', true); await boss.reload(); await boss.getByText('Another device is the approver now').waitFor(); check('the old approver phone is out', true);

// ---- dust cannot bury a payment
const cardAbi = (await import('../core/src/abi.js')).readbackAbi; const C = local.contract; for (let i = 0; i < 120; i++) await wal.writeContract({ address: C, abi: cardAbi, functionName: 'pay', args: [BigInt(id), '0x0000000000000000000000000000000000000000', 1n, 'dust'], value: 1n, gas: 700000n });
await acme.waitForTimeout(2500); await acme.reload(); await acme.waitForSelector('.strip'); const top = await acme.locator('.strip').first().textContent(); check('the real waiting payment stays on top of 120 specks of dust', /1 USDT/.test(top) && /HELD/.test(top), top);

// ---- lost phone
const again = await person('new phone', devices['iPhone 13']); await again.goto(APP + '/me'); await again.getByText('I have a pay link and lost my phone or laptop').click(); await again.getByLabel('Your pay link or card number').fill(link); await again.getByLabel('The 12 words').fill(kit.join(' ')); await btn(again, 'Put a new key on my card').click(); await again.getByRole('heading', { name: 'Payments to you' }).waitFor(); check('the paper kit moves the card to a new phone', !(await again.getByText('newer key').isVisible())); await acme.reload(); await acme.getByText('newer key on another device').waitFor(); check('the old phone is out', true);

// ---- proof, missing page, Chinese
await v.goto(APP + '/proof'); await v.waitForSelector('.strip'); await v.shot('proof'); await v.goto(APP + '/p/999999'); await v.getByText('There is no such card').waitFor(); check('unknown card says so', true);
const zh = await person('zh', { ...devices['iPhone 13'], locale: 'zh-CN' }); await zh.goto(APP); await zh.shot('zh-home'); await zh.goto(APP + '/p/' + id); await zh.getByText('付款给').first().waitFor(); await zh.shot('zh-pay');
await browser.close(); console.log(bad ? `${bad} FAILED` : 'ALL GOOD'); process.exit(bad ? 1 : 0);
