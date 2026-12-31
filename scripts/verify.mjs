// Checks the live contract and tries to break it. Reads only: no key, no transaction, no money.
import { readFileSync } from 'node:fs';
import { createPublicClient, http, decodeErrorResult, formatEther, formatUnits, keccak256 } from 'viem';
import * as rb from '../core/src/index.js';
const RPC = process.env.XLAYER_RPC || 'https://rpc.xlayer.tech';
const d = JSON.parse(readFileSync(new URL(process.env.DEPLOYMENT || '../deployments/xlayer.json', import.meta.url)));
const client = createPublicClient({ transport: http(RPC, { batch: { batchSize: 20 }, retryCount: 5 }) }), C = d.contract;
const read = (functionName, args = []) => client.readContract({ address: C, abi: rb.readbackAbi, functionName, args });
let bad = 0; const check = (what, ok, extra = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? '  ' + extra : ''}`); };
const why = (e) => { for (let x = e; x; x = x.cause) { const data = typeof x.data === 'string' ? x.data : x.data?.data; if (data?.length >= 10) { try { return decodeErrorResult({ abi: [...rb.readbackAbi, ...rb.vaultAbi], data }).errorName; } catch {} } } return e.shortMessage || 'refused'; };
const refused = async (what, to, data) => { try { await client.call({ to, data }); check(what, false, 'IT WENT THROUGH'); } catch (e) { const r = why(e); check(what, /BadSignature|BadInput|NotAllowed|NotApproved|NotHeld/.test(r), '-> ' + r); } };

// 1. the code on the chain is the code in this repo (addresses written in at creation are masked)
const art = JSON.parse(readFileSync(new URL('../contracts/readback.code.json', import.meta.url)));
const mask = (hex, refs) => { let s = hex.slice(2); for (const { start, length } of refs) s = s.slice(0, start * 2) + '0'.repeat(length * 2) + s.slice((start + length) * 2); return keccak256('0x' + s); };
const vaultCode = await read('vaultCode');
check('the contract is the one in this repo', mask(await client.getCode({ address: C }), art.readback.refs) === mask(art.readback.code, art.readback.refs), C);
check('the vault code is the one in this repo', mask(await client.getCode({ address: vaultCode }), art.vault.refs) === mask(art.vault.code, art.vault.refs), vaultCode);

// 2. X Layer's own signature check answers, and says no to one wrong bit
const k = rb.deviceKey(), digest = keccak256('0x01'), good = k.pk + k.sign(digest).slice(2) + digest.slice(2);
const P = '0x786c617965720000000000000000000000000100', ask = async (data) => BigInt((await client.call({ to: P, data })).data || '0x0');
check('ML-DSA-65 precompile accepts a good signature', (await ask(good)) === 1n);
check('and refuses it with one bit flipped', (await ask(good.slice(0, 5000) + ((parseInt(good[5000], 16) ^ 1).toString(16)) + good.slice(5001))) === 0n);

// 3. the money in the contract is exactly the money of the waiting payments
const n = Number(await read('paymentCount')), cards = Number(await read('cardCount')); const list = [];
for (let i = 1; i <= n; i += 40) list.push(...(await Promise.all(Array.from({ length: Math.min(40, n - i + 1) }, (_, j) => read('paymentInfo', [BigInt(i + j)])))));
const owed = (t) => list.filter((p) => p.status === 1 && p.token.toLowerCase() === t.toLowerCase()).reduce((a, p) => a + p.amount + p.fee, 0n);
const erc = [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }];
for (const [s, t] of Object.entries(rb.TOKENS)) { const has = t.address === rb.OKB ? await client.getBalance({ address: C }) : await client.readContract({ address: t.address, abi: erc, functionName: 'balanceOf', args: [C] }); const due = owed(t.address) + (await read('feesWaiting', [t.address])); check(`${s}: the contract holds what is waiting, and no less`, has >= due, `holds ${formatUnits(has, t.decimals)}, waiting ${formatUnits(due, t.decimals)}`); }

// 4. attacks on the live contract, as a stranger with a post-quantum key of their own
const thief = '0x000000000000000000000000000000000000bEEF', deadline = BigInt(Math.floor(Date.now() / 1000) + 600), V = d.welcomeVault;
if (cards) {
  const c = await read('cardInfo', [1n]);
  await refused('a stranger cannot move card 1 to their own wallet', C, rb.changeWalletCall(C, k, { card: 1, wallet: thief, nonce: c.nonce, deadline }));
  await refused('a stranger\'s paper kit cannot take over card 1', C, rb.recoverCardCall(C, rb.paperKit(), k, { card: 1, nonce: c.nonce }));
  await refused('a stranger cannot approve card 1 for our vault', C, rb.approveCall(C, k, { payer: V, card: 1, name: c.name, wallet: c.wallet, version: c.version, nonce: (await read('books', [V]))[2], deadline }, []));
}
await refused('a stranger cannot take money out of our vault', V, rb.vaultOrder(V, k, 'Withdraw', { token: rb.OKB, to: thief, amount: 1n, nonce: await client.readContract({ address: V, abi: rb.vaultAbi, functionName: 'nonce' }), deadline }));
await refused('a stranger cannot pay from our vault', V, rb.vaultCall('pay', [1n, rb.OKB, 1n, '']));

// 5. use, with our own part named
const ours = new Set([V, ...(d.ours?.payers || [])].map((a) => a.toLowerCase())), paid = list.filter((p) => p.status === 2), theirs = list.filter((p) => !ours.has(p.payer.toLowerCase()));
const ourCards = new Set(d.ours?.cards || []), opened = cards - ourCards.size, gifts = new Set(list.filter((p) => p.status === 2 && p.payer.toLowerCase() === V.toLowerCase() && !ourCards.has(Number(p.card))).map((p) => p.card)).size;
console.log(`\nOther people. Payees: ${opened} opened a pay link, ${gifts} of them received our welcome gift, ${new Set(theirs.filter((p) => p.status === 2).map((p) => p.card)).size} were paid by somebody else. Payers: ${new Set(theirs.map((p) => p.payer)).size}, with ${theirs.length} payments.`);
console.log(`Ours: ${ourCards.size} pay links, ${list.length - theirs.length} payments (welcome gifts and our film). All together: ${paid.length} paid out, ${list.filter((p) => p.status === 3).length} went back, ${list.filter((p) => p.status === 1).length} waiting, ${await read('postQuantumChecks')} post-quantum signatures accepted. Welcome vault: ${formatEther(await client.getBalance({ address: V }))} OKB.`);
console.log(bad ? `${bad} FAILED` : 'All checks passed. Nothing was sent.'); process.exit(bad ? 1 : 0);
