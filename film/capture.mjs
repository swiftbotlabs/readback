// Plays the film's story on the live site and photographs every screen. Real payments, tiny ones (0.001 OKB), from a vault of ours.
//   KEY_FILE=… APP=https://readback.swiftbotlab.workers.dev node film/capture.mjs      -> film/takes/*.png, takes.json
// It sends one transaction itself: 0.005 OKB from the relay's key into the film's vault. Everything else goes through the page.
import { createRequire } from 'node:module'; import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, parseEther } from 'viem'; import { privateKeyToAccount } from 'viem/accounts';
const { chromium, devices } = createRequire(process.env.PLAYWRIGHT || import.meta.url)('playwright');
const APP = process.env.APP || 'https://readback.swiftbotlab.workers.dev', RPC = process.env.XLAYER_RPC || 'https://rpc.xlayer.tech';
const OUT = new URL('./takes/', import.meta.url).pathname; mkdirSync(OUT, { recursive: true });
const key = readFileSync(process.env.KEY_FILE, 'utf8').match(/^RELAY_KEY=(0x[0-9a-f]{64})/m)[1], acct = privateKeyToAccount(key);
const chain = { id: 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC) }), wal = createWalletClient({ chain, transport: http(RPC), account: acct });
const log = { app: APP, at: new Date().toISOString(), shots: {}, relay: [] }, keep = () => writeFileSync(OUT + 'takes.json', JSON.stringify(log, null, 1));
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
async function person(who, phone) {
  const c = await b.newContext(phone ? { ...devices['iPhone 13'], deviceScaleFactor: 3, locale: 'en-GB' } : { viewport: { width: 1200, height: 860 }, deviceScaleFactor: 2, locale: 'en-GB' });
  const p = await c.newPage(); p.setDefaultTimeout(45000);
  p.on('response', async (r) => { if (r.url().includes('/api/') && r.request().method() === 'POST') { try { const j = await r.json(); log.relay.push({ who, path: r.url().split('/api/')[1], ...j }); keep(); } catch {} } });
  p.snap = async (name, sel) => { if (sel) await p.locator(sel).first().evaluate((e) => scrollTo({ top: e.getBoundingClientRect().top + scrollY - 90 })); await p.evaluate(() => { document.getElementById('toast').className = ''; }); await p.waitForTimeout(700); await p.screenshot({ path: OUT + name + '.png' }); log.shots[name] = await p.evaluate(() => [...document.querySelectorAll('button,.tiles,.tag,.strip,.call,.note')].map((e) => { const r = e.getBoundingClientRect(); return { t: e.textContent.slice(0, 46), c: e.className, x: r.x, y: r.y, w: r.width, h: r.height }; }).filter((r) => r.w && r.y < innerHeight && r.y + r.h > 0)); keep(); console.log('take', name); };
  return p;
}
const btn = (p, n) => p.getByRole('button', { name: n });
const fresh = () => privateKeyToAccount('0x' + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')).address;
async function card(p, name, tag) {
  await p.goto(APP + '/me'); await p.getByLabel('Name').fill(name); await p.getByLabel('Wallet that gets the money').fill(fresh()); if (tag) await p.snap(tag + '-form');
  await btn(p, 'Open my pay link').click(); if (tag) await p.snap(tag + '-kit'); await p.getByLabel('I have written them down').check(); await btn(p, 'Open the card').click();
  await p.waitForSelector('.pad button'); if (tag) await p.snap(tag + '-call', '.call');
  const w = await p.$$eval('.call .tiles .tile', (l) => l.map((x) => x.textContent).slice(0, 3));
  for (const [i, x] of w.entries()) { await p.locator('.pad').getByRole('button', { name: x, exact: true }).click(); if (tag && i === 1) await p.snap(tag + '-say', '.call'); }
  await p.getByText('are in your wallet').waitFor(); if (tag) await p.snap(tag + '-paid');
  return (await p.locator('.copy code').first().textContent()).trim();
}
const acme = await person('acme', true), thief = await person('thief', true), clerk = await person('clerk'), boss = await person('boss', true);
const acmeLink = await card(acme, 'Acme Tools (film)', 'acme'), thiefLink = await card(thief, 'Acme Tools (film)');
await clerk.goto(APP + '/desk'); await clerk.getByLabel('Company').fill('Globex (film)'); await btn(clerk, 'Pair the approver').click(); await clerk.snap('pair');
await boss.goto(await clerk.locator('.copy code').textContent()); await boss.getByLabel('I have written them down').check(); await btn(boss, 'Open the vault').click(); await boss.getByText('The vault is open').waitFor(); await boss.snap('boss-open');
await clerk.getByText('The vault is open').waitFor(); await btn(clerk, 'Yes, the same').click();
const vault = (await clerk.locator('.deposit code').textContent()).trim(); log.vault = vault;
const fund = await wal.sendTransaction({ to: vault, value: parseEther('0.005') }); await pub.waitForTransactionReceipt({ hash: fund }); log.fund = fund; keep();
await clerk.waitForFunction(() => document.querySelectorAll('.numbers b')[2]?.textContent === '0.005');
async function pay(link, memo, tag) { await clerk.evaluate(() => scrollTo(0, 0)); await clerk.getByLabel('To', { exact: true }).fill(link); await clerk.locator('.inline select').selectOption('OKB'); await clerk.locator('.inline input').fill('0.001'); await clerk.getByRole('textbox', { name: 'Note', exact: true }).fill(memo); await clerk.snap(tag + '-form'); await btn(clerk, 'Pay').click(); }
await pay(thiefLink, 'INV-2041, our wallet has changed', 'fraud'); await clerk.waitForSelector('.strip.held .tiles:not(.wait)'); await clerk.snap('fraud-held', '.strip.held');
await boss.waitForSelector('.strip.held .tiles:not(.wait)'); await boss.snap('fraud-boss', '.strip.held'); await acme.waitForTimeout(7000); await acme.evaluate(() => scrollTo(0, 0)); await acme.snap('fraud-acme', 'section'); await thief.waitForSelector('.strip.held .tiles:not(.wait)'); await thief.snap('fraud-thief', '.strip.held');
await btn(boss, 'Not the same: refuse').click(); await boss.waitForSelector('.strip.returned'); await boss.snap('fraud-refused', '.strip.returned');
await pay(acmeLink, 'INV-2042', 'real'); await clerk.waitForSelector('.strip.held .tiles:not(.wait)'); await clerk.snap('real-held', '.strip.held'); await boss.waitForSelector('.strip.held .tiles:not(.wait)'); await boss.snap('real-boss', '.strip.held'); await acme.waitForSelector('.strip.held .tiles:not(.wait)'); await acme.snap('real-acme', '.strip.held');
await btn(boss, 'They read back the same words').click(); await boss.waitForSelector('.strip.paid'); await boss.snap('real-approved', '.strip.paid'); await acme.waitForFunction(() => document.querySelectorAll('.strip.paid').length > 1); await acme.snap('real-arrived', '.strip.paid');
await pay(acmeLink, 'INV-2043', 'next'); await clerk.getByText('Paid at once').waitFor(); await clerk.snap('next-paid', '.strip.paid');
await clerk.goto(APP + '/proof'); await clerk.waitForSelector('.strip'); await clerk.snap('proof'); log.done = true; keep(); await b.close(); console.log('DONE', vault);
