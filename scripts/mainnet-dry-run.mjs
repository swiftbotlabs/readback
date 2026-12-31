// The whole product inside X Layer mainnet's own EVM, in one eth_call. Nothing is sent and nothing is paid.
// Real: the ML-DSA-65 and SLH-DSA precompiles, USDT0 and its EIP-3009 check, the chain's rules and gas prices.
// Lent for the call: an empty address gets the DryRun code and some OKB, and the payer gets a USDT0 balance.
import { readFileSync } from 'node:fs';
import { createPublicClient, http, encodeFunctionData, decodeFunctionResult, decodeAbiParameters, getContractAddress, keccak256, encodeAbiParameters, toHex, parseSignature, decodeErrorResult, pad } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import * as rb from '../core/src/index.js';

const RPC = process.env.XLAYER_RPC || 'https://rpc.xlayer.tech';
const client = createPublicClient({ transport: http(RPC, { timeout: 60000 }) });
const bin = JSON.parse(readFileSync(new URL('../contracts/readback.bin.json', import.meta.url)));
const D = privateKeyToAccount(generatePrivateKey()).address;                     // empty address that borrows the driver code
const C = getContractAddress({ from: D, nonce: 1n });                            // where Readback will sit
const vaultCode = getContractAddress({ from: C, nonce: 1n });
const FEE_TO = '0x000000000000000000000000000000000000dEaD';
const payer = privateKeyToAccount(generatePrivateKey()), clerk = privateKeyToAccount(generatePrivateKey());
const acmeWallet = privateKeyToAccount(generatePrivateKey()).address, newWallet = privateKeyToAccount(generatePrivateKey()).address, thiefWallet = privateKeyToAccount(generatePrivateKey()).address;
const acme = rb.deviceKey(), acme2 = rb.deviceKey(), thief = rb.deviceKey(), boss = rb.deviceKey();
const acmeKit = rb.paperKit(), bossKit = rb.paperKit();
const now = BigInt(Math.floor(Date.now() / 1000)), deadline = now + 3600n;
const vault = rb.vaultAddress(C, vaultCode, boss.hash);
const NONE = pad('0x', { size: 32 });

const steps = [];
const step = (what, expect, to, data, value = 0n) => steps.push({ what, expect, to, data, value });
const ok = (what, data, to = C, value) => step(what, true, to, data, value);
const no = (what, data, to = C, value) => step(what, false, to, data, value);
const flip = (hex, at) => { const b = Buffer.from(hex.slice(2), 'hex'); b[b.length - at] ^= 1; return toHex(b); };

const args = encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'address' }], [FEE_TO, rb.USDT0, rb.USDC]);
step('Readback is created', true, rb.OKB, bin.readback + args.slice(2));
const open = rb.openCardCall(C, acme, { name: 'Acme Tools', wallet: acmeWallet, recovery: acmeKit.pk });
no('a card with one flipped bit in its signature is refused', flip(open, 40));
ok('Acme opens card 1 (ML-DSA-65 checked by the chain)', open);
ok('the thief opens card 2, also called "Acme Tools"', rb.openCardCall(C, thief, { name: 'Acme Tools', wallet: thiefWallet, recovery: NONE }));

// a wallet pays with one signature and no gas
const amount = 250_000000n, fee = rb.feeFor(rb.USDT0, amount), salt = keccak256('0x01'), memo = 'INV-2041';
const auth = parseSignature(await payer.signTypedData(rb.payTyped(C, rb.TOKENS.USDT, { payer: payer.address, card: 1, wallet: acmeWallet, memo, salt, total: amount + fee, validBefore: deadline })));
const payArgs = (card) => [payer.address, card, rb.USDT0, amount, memo, salt, deadline, Number(auth.v), auth.r, auth.s];
no('the relay tries to send the payment to the thief instead', rb.call('payWithAuthorization', payArgs(2n)));
ok('a wallet pays Acme 250 USDT with one signature: held', rb.call('payWithAuthorization', payArgs(1n)));
no('nobody can release it before the call', rb.call('release', [1n]));
const am = rb.approveMessage({ payer: payer.address, card: 1, name: 'Acme Tools', wallet: acmeWallet, version: 1, nonce: 0, deadline });
const walletYes = await payer.signTypedData(rb.typed(C, 'ApprovePayee', am));
ok('"same three words": the payer signs, the 250 USDT arrive', rb.call('approvePayee', [payer.address, 1n, 1n, { deadline, pk: '0x', sig: walletYes }, [1n]]));

// a company vault: ordinary clerk key, post-quantum approver
ok('Globex opens a vault, approver key ML-DSA-65', rb.openVaultCall(C, boss, { name: 'Globex', recovery: bossKit.pk, clerk: clerk.address, usdLimit: 5000_000000n, okbLimit: 10n ** 18n }));
ok('the vault receives 1 OKB', '0x', vault, 10n ** 18n);
const clerkPay = async (card, amt, m, nonce) => rb.vaultCall('paySigned', [card, rb.OKB, amt, m, deadline, rb.clerkSig(clerk.address, await clerk.signTypedData(rb.typed(vault, 'ClerkPay', { card, token: rb.OKB, amount: amt, memo: m, nonce, deadline }, 'Readback Vault')))]);
ok('"our wallet has changed": the clerk pays the thief\'s card: held', await clerkPay(2n, 10n ** 17n, 'new bank details', 0n), vault);
no('a stolen clerk key cannot approve the thief', rb.call('approvePayee', [vault, 2n, 1n, { deadline, pk: '0x', sig: walletYes }, [2n]]));
no('the thief\'s own post-quantum key cannot approve the thief', rb.approveCall(C, thief, { payer: vault, card: 2, name: 'Acme Tools', wallet: thiefWallet, version: 1, nonce: 0, deadline }, [2]));
ok('the approver refuses: the money is back in the vault', rb.refuseCall(C, boss, { payer: vault, payment: 2, deadline }));
ok('the clerk pays the real Acme: held', await clerkPay(1n, 10n ** 17n, 'INV-77', 1n), vault);
ok('the approver has called Acme and signs: paid', rb.approveCall(C, boss, { payer: vault, card: 1, name: 'Acme Tools', wallet: acmeWallet, version: 1, nonce: 0, deadline }, [3]));
ok('the next invoice is paid at once', await clerkPay(1n, 10n ** 16n, 'INV-78', 2n), vault);
no('the clerk cannot pass the daily limit', await clerkPay(1n, 10n ** 18n, '', 3n), vault);
ok('the approver takes 0.1 OKB out of the vault', rb.vaultOrder(vault, boss, 'Withdraw', { token: rb.OKB, to: newWallet, amount: 10n ** 17n, nonce: 0n, deadline }), vault);

// Acme loses the phone, then moves wallet
const rec = rb.recoverCardCall(C, acmeKit, acme2, { card: 1, nonce: 0 });
no('a wrong paper kit is refused', rb.recoverCardCall(C, bossKit, acme2, { card: 1, nonce: 0 }));
ok('Acme lost the phone: the 12-word paper kit (SLH-DSA) puts a new key on the card', rec);
ok('Acme moves its payouts to a new wallet', rb.changeWalletCall(C, acme2, { card: 1, wallet: newWallet, nonce: 1, deadline }));
ok('the next payment to Acme is held again until somebody calls', await clerkPay(1n, 10n ** 16n, 'INV-79', 3n), vault);
const boss2 = rb.deviceKey();
ok('the approver lost the phone: the paper kit puts a new approver in place', rb.recoverApproverCall(C, bossKit, boss2, { payer: vault, nonce: 1 }));
no('the clerk is out until the new approver names one again', await clerkPay(1n, 10n ** 16n, 'INV-80', 4n), vault);
no('the old approver key opens nothing any more', rb.vaultOrder(vault, boss, 'Withdraw', { token: rb.OKB, to: thiefWallet, amount: 1n, nonce: 1n, deadline }), vault);
step('read: payment 5', true, C, rb.call('paymentInfo', [5n]));
step('read: checks by the precompiles', true, C, rb.call('postQuantumChecks', []));
step("read: the seed of the three words", true, C, rb.call("wordSeed", [5n, D.padEnd(66, "0")]));

// lend the payer a USDT0 balance: find the balance slot by trying
async function balanceSlot() {
  for (let i = 0n; i < 120n; i++) {
    const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [payer.address, i]));
    try {
      const r = await client.request({ method: 'eth_call', params: [{ to: rb.USDT0, data: '0x70a08231' + payer.address.slice(2).padStart(64, '0') }, 'latest', { [rb.USDT0]: { stateDiff: { [slot]: toHex(777n, { size: 32 }) } } }] });
      if (BigInt(r) === 777n) return slot;
    } catch {}
  }
  throw new Error('USDT0 balance slot not found');
}
const slot = await balanceSlot();
const data = encodeFunctionData({ abi: bin.dryRunAbi, functionName: 'run', args: [steps.map((s) => ({ to: s.to, value: s.value, data: s.data }))] });
const out = await client.request({ method: 'eth_call', params: [
  { to: D, data, gas: toHex(60_000_000) }, 'latest',
  { [D]: { code: bin.dryRun, nonce: '0x1', balance: toHex(10n ** 19n) }, [rb.USDT0]: { stateDiff: { [slot]: toHex(1000_000000n, { size: 32 }) } } }] });
const res = decodeFunctionResult({ abi: bin.dryRunAbi, functionName: 'run', data: out });
let bad = 0;
const why = (hex) => { try { return decodeErrorResult({ abi: [...rb.readbackAbi, ...rb.vaultAbi], data: hex }).errorName; } catch { return hex.slice(0, 10); } };
steps.forEach((s, i) => {
  const good = res[i].ok === s.expect; if (!good) bad++;
  console.log(`${good ? 'ok  ' : 'FAIL'} ${s.what}${s.expect ? '' : ' -> refused: ' + (res[i].ok ? 'NO' : why(res[i].out))}${s.expect && !res[i].ok ? ' -> ' + why(res[i].out) : ''}  [${res[i].gasUsed} gas]`);
});
const five = decodeFunctionResult({ abi: rb.readbackAbi, functionName: 'paymentInfo', data: res.at(-3).out });
const checks = decodeFunctionResult({ abi: rb.readbackAbi, functionName: 'postQuantumChecks', data: res.at(-2).out });
// the words the web page works out must come from the same seed as the contract's
const { english } = await import('viem/accounts');
const words = rb.threeWords({ contract: C, first: five.first, card: 1, version: five.version, wallet: five.wallet, payer: five.payer, laterBlockHash: D.padEnd(66, '0') });
const bits = BigInt(res.at(-1).out) >> 223n;
if (words.join() !== [22n, 11n, 0n].map((x) => english[Number((bits >> x) & 2047n)]).join()) { bad++; console.log('FAIL the page and the contract disagree about the three words'); }
if (rb.STATUS[five.status] !== 'held') { bad++; console.log('FAIL payment 5 should be held'); }
console.log(`${steps.length - bad} of ${steps.length} steps as expected on X Layer mainnet block ${await client.getBlockNumber()}; ${checks} post-quantum signatures accepted by the precompiles; calldata ${data.length / 2 - 1} bytes. No transaction was sent.`);
process.exit(bad ? 1 : 0);
