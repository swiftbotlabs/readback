// The relay against a private, empty chain, with a proxy that can lose answers. Run: node --test worker/test/relay.test.mjs
import test, { after, before } from 'node:test'; import assert from 'node:assert/strict';
import { spawn } from 'node:child_process'; import http from 'node:http'; import { readFileSync } from 'node:fs'; import { DatabaseSync } from 'node:sqlite';
import { createPublicClient, createWalletClient, http as vhttp, encodeDeployData, toHex } from 'viem'; import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import * as rb from '../../core/src/index.js'; import { Relay, network } from '../src/index.js';
const A = 28646, P = 28647, U = `http://127.0.0.1:${A}`, NONE = '0x' + '00'.repeat(32);
let anvil, proxy, lose = 0, pub, C, vault, env, acct, relay;
const chain = { id: 196, name: 'X', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [U] } } };
const state = () => { const db = new DatabaseSync(':memory:'); return { storage: { sql: { exec: (q, ...a) => { const s = db.prepare(q); let rows = []; if (/^\s*select/i.test(q)) rows = s.all(...a); else s.run(...a); return { toArray: () => rows }; } } } }; };
const post = async (path, body, ip = '1.2.3.4', r = relay) => { const x = await r.fetch(new Request('https://x.test' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: typeof body === 'string' ? body : JSON.stringify(body) })); return { status: x.status, ...(await x.json()) }; };
const fresh = () => privateKeyToAccount(generatePrivateKey()).address;
async function card(ip) { const k = rb.deviceKey(), wallet = fresh(); const r = await post('/api/relay', { to: C, data: rb.openCardCall(C, k, { name: 'V', wallet, recovery: NONE }) }, ip); return { k, wallet, id: Number(r.events[0].args.card) }; }
const count = (id) => pub.readContract({ address: C, abi: rb.readbackAbi, functionName: 'countForCard', args: [BigInt(id)] });
const info = (id) => pub.readContract({ address: C, abi: rb.readbackAbi, functionName: 'paymentInfo', args: [BigInt(id)] });
async function right(payment) { const p = await info(payment); for (;;) { try { const b = await pub.getBlock({ blockNumber: p.firstBlock + 1n }); return rb.threeWords({ contract: C, first: p.first, card: p.card, version: p.version, wallet: p.wallet, payer: p.payer, laterBlockHash: b.hash }).join(' '); } catch { await new Promise((r) => setTimeout(r, 300)); } } }
const say = (c, words, k = c.k) => ({ card: c.id, words, pk: k.pk, sig: rb.answerSig(C, k, { card: c.id, words }) });

before(async () => {
  anvil = spawn('anvil', ['--port', String(A), '--chain-id', '196', '--block-time', '1', '--silent', '--hardfork', 'cancun']);
  proxy = http.createServer((q, r) => { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', async () => { const m = JSON.parse(b); const x = await (await fetch(U, { method: 'POST', headers: { 'content-type': 'application/json' }, body: b })).text(); if (m.method === 'eth_sendRawTransaction' && lose > 0) { lose--; r.statusCode = 400; return r.end('lost'); } r.setHeader('content-type', 'application/json'); r.end(x); }); }).listen(P, '127.0.0.1');
  pub = createPublicClient({ chain, transport: vhttp(U), pollingInterval: 200 });
  for (let i = 0; i < 60; i++) { try { await pub.getBlockNumber(); break; } catch { await new Promise((r) => setTimeout(r, 300)); } }
  const yes = (len) => `0x3661${len.toString(16).padStart(4, '0')}1460005260206000f3`;
  await pub.request({ method: 'anvil_setCode', params: ['0x786c617965720000000000000000000000000100', yes(5293)] }); await pub.request({ method: 'anvil_setCode', params: ['0x786c617965720000000000000000000000000101', yes(7920)] });
  const key = generatePrivateKey(), dep = privateKeyToAccount(generatePrivateKey()); acct = privateKeyToAccount(key);
  for (const a of [acct, dep]) await pub.request({ method: 'anvil_setBalance', params: [a.address, toHex(10n ** 18n)] });
  const w = createWalletClient({ chain, transport: vhttp(U), account: dep }), wait = async (h) => pub.waitForTransactionReceipt({ hash: await h });
  const bin = JSON.parse(readFileSync(new URL('../../contracts/readback.bin.json', import.meta.url)));
  C = (await wait(w.sendTransaction({ data: encodeDeployData({ abi: rb.readbackAbi, bytecode: bin.readback, args: [dep.address, rb.USDT0, rb.USDC] }) }))).contractAddress;
  const seed = toHex(crypto.getRandomValues(new Uint8Array(32))), boss = rb.deviceKey(Uint8Array.from(Buffer.from(seed.slice(2), 'hex')));
  await wait(w.sendTransaction({ to: C, data: rb.openVaultCall(C, boss, { name: 'W', recovery: NONE, clerk: acct.address, usdLimit: 0n, okbLimit: 10n ** 17n }) }));
  vault = await pub.readContract({ address: C, abi: rb.readbackAbi, functionName: 'vaultOfKey', args: [boss.hash] });
  await wait(w.sendTransaction({ to: vault, value: 5n * 10n ** 16n }));
  env = { CONTRACT: C, WELCOME_VAULT: vault, WELCOME_WEI: '500000000000000', RELAY_KEY: key, WELCOME_SEED: seed, RPC: `http://127.0.0.1:${P}`, RPC2: `http://127.0.0.1:${P}` };
  relay = new Relay(state(), env);
});
after(() => { anvil.kill(); proxy.close(); proxy.closeAllConnections(); });

test('one welcome per card, also when two requests come together', async () => {
  const a = await card('9.9.9.1'); const [x, y] = await Promise.all([post('/api/welcome', { card: a.id }), post('/api/welcome', { card: a.id })]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409]); assert.equal((await post('/api/welcome', { card: a.id })).state, 'held'); assert.equal(await count(a.id), 1n);
});
test('a lost answer from the node does not pay twice', async () => {
  const b = await card('9.9.9.2'); lose = 9; const r = await post('/api/welcome', { card: b.id }, '9.9.9.2'); lose = 0;
  assert.equal(r.state, 'held', JSON.stringify(r)); await post('/api/welcome', { card: b.id }, '9.9.9.2'); assert.equal(await count(b.id), 1n);
});
test('a stranger cannot answer for a card; its own phone can', async () => {
  const c = await card('9.9.9.3'), w = await post('/api/welcome', { card: c.id }, '9.9.9.3'), words = await right(w.payment);
  for (let i = 0; i < 4; i++) assert.equal((await post('/api/answer', say(c, 'x y z', rb.deviceKey()), '6.6.6.6')).status, 403);
  assert.equal((await post('/api/answer', { card: c.id, words })).status, 403);
  assert.equal((await post('/api/answer', say(c, 'one two three'))).left, 2);
  assert.equal((await post('/api/answer', say(c, words))).state, 'paid'); assert.equal(await pub.getBalance({ address: c.wallet }), 500000000000000n);
});
test('three wrong answers send the money back', async () => {
  const c = await card('9.9.9.4'); await post('/api/welcome', { card: c.id }, '9.9.9.4'); let r; for (let i = 0; i < 3; i++) r = await post('/api/answer', say(c, 'one two three'));
  assert.equal(r.state, 'returned', JSON.stringify(r)); assert.equal(await pub.getBalance({ address: c.wallet }), 0n);
});
test('junk closes the relay for nobody but its sender', async () => {
  const r2 = new Relay(state(), env), junk = rb.call('release', [999999n]); let refused = 0, stopped = 0;
  for (let i = 0; i < 13; i++) await Promise.all(Array.from({ length: 50 }, async (_, j) => { const s = (await post('/api/relay', { to: C, data: junk }, `2001:db8:1:2::${(i * 50 + j).toString(16)}`, r2)).status; if (s === 429) stopped++; else refused++; }));
  assert.equal(stopped, 50); assert.equal(refused, 600);
  assert.equal((await post('/api/relay', { to: C, data: rb.openCardCall(C, rb.deviceKey(), { name: 'Honest', wallet: vault, recovery: NONE }) }, '8.8.8.8', r2)).status, 200);
});
test('only our calls, only our contract and its vaults, never as the payer itself', async () => {
  const k = rb.deviceKey(), no = async (b) => assert.ok((await post('/api/relay', b)).status >= 400);
  await no({ to: C, data: rb.call('setApprover', [acct.address, k.hash, k.hash, rb.NO_AUTH]) }); await no({ to: C, data: rb.call('approvePayee', [acct.address, 1n, 1n, rb.NO_AUTH, []]) });
  await no({ to: C, data: rb.call('pay', [1n, rb.OKB, 1n, '']) }); await no({ to: rb.USDT0, data: '0xa9059cbb' + '00'.repeat(64) }); await no({ to: vault, data: rb.vaultCall('pay', [1n, rb.OKB, 1n, '']) }); await no({ to: vault, data: rb.vaultCall('takeBack', [1n]) });
  await no({ to: fresh(), data: rb.vaultCall('withdraw', [rb.OKB, vault, 0n, 0n, '0x', '0x']) }); await no({}); await no('nonsense'); await no({ to: 5, data: [] }); await no({ to: C, data: '0x' + 'ab'.repeat(40000) });
});
test('waiting payments go back after seven days by themselves', async () => {
  const c = await card('9.9.9.5'); const w = await post('/api/welcome', { card: c.id }, '9.9.9.5'); assert.equal((await relay.sweep()).back, 0);
  await pub.request({ method: 'evm_increaseTime', params: [toHex(7 * 86400 + 5)] }); await new Promise((r) => setTimeout(r, 1500));
  const s = await relay.sweep(); assert.ok(s.back >= 1); assert.equal((await info(w.payment)).status, 3);
});
test('one IPv6 home is one person', () => { assert.equal(network('2001:db8:1:2::9'), network('2001:db8:1:2:aaaa:bbbb:cccc:dddd')); assert.notEqual(network('2001:db8:1:3::9'), network('2001:db8:1:2::9')); assert.equal(network('::1'), '0:0:0:0::/64'); assert.equal(network('1.2.3.4'), '1.2.3.4'); });
