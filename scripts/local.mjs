// A private copy of X Layer mainnet for working on the app: anvil forks the chain, and two stand-ins answer for the post-quantum
// precompiles, which anvil does not have (they check lengths only; real signatures are tested by mainnet-dry-run.mjs).
//   node scripts/local.mjs            starts the fork, deploys, opens the welcome vault, writes worker/.dev.vars
//   npx wrangler dev -c worker/wrangler.jsonc --port 28795     then serves the app and the relay
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, encodeDeployData, toHex, keccak256, encodeAbiParameters } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import * as rb from '../core/src/index.js';
const PORT = process.env.ANVIL_PORT || '28545', URL_ = `http://127.0.0.1:${PORT}`;
const anvil = spawn('anvil', ['--fork-url', 'https://rpc.xlayer.tech', '--port', PORT, '--chain-id', '196', '--block-time', '1', '--silent', '--hardfork', 'prague'], { stdio: 'inherit' });
process.on('exit', () => anvil.kill()); process.on('SIGTERM', () => process.exit()); process.on('SIGINT', () => process.exit());
const chain = { id: 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [URL_] } } };
const pub = createPublicClient({ chain, transport: http(URL_), pollingInterval: 300 });
for (let i = 0; ; i++) { try { await pub.getBlockNumber(); break; } catch { if (i > 60) throw new Error('anvil did not start'); await new Promise((r) => setTimeout(r, 500)); } }
// yes(): returns 1 when the input is as long as pk + sig + 32-byte digest, else 0
const yes = (len) => `0x36${'61' + len.toString(16).padStart(4, '0')}1460005260206000f3`;
await pub.request({ method: 'anvil_setCode', params: ['0x786c617965720000000000000000000000000100', yes(5293)] });
await pub.request({ method: 'anvil_setCode', params: ['0x786c617965720000000000000000000000000101', yes(7920)] });
const key = process.env.RELAY_KEY || generatePrivateKey(), acct = privateKeyToAccount(key);
await pub.request({ method: 'anvil_setBalance', params: [acct.address, toHex(10n ** 18n)] });
const w = createWalletClient({ chain, transport: http(URL_), account: acct });
const bin = JSON.parse(readFileSync(new URL('../contracts/readback.bin.json', import.meta.url)));
const wait = async (hash) => { const r = await pub.waitForTransactionReceipt({ hash }); if (r.status !== 'success') throw new Error('failed ' + hash); return r; };
const dep = await wait(await w.sendTransaction({ data: encodeDeployData({ abi: rb.readbackAbi, bytecode: bin.readback, args: ['0x1e9ad398C4254709201766f41e8B50dd666c6E00', rb.USDT0, rb.USDC] }) }));
const C = dep.contractAddress, seed = toHex(crypto.getRandomValues(new Uint8Array(32))), boss = rb.deviceKey(Uint8Array.from(Buffer.from(seed.slice(2), 'hex')));
await wait(await w.sendTransaction({ to: C, data: rb.openVaultCall(C, boss, { name: 'Readback Welcome', recovery: rb.paperKit().pk, clerk: acct.address, usdLimit: 0n, okbLimit: 10n ** 17n }) }));
const vault = await pub.readContract({ address: C, abi: rb.readbackAbi, functionName: 'vaultOfKey', args: [boss.hash] });
await wait(await w.sendTransaction({ to: vault, value: 5n * 10n ** 16n }));
writeFileSync(new URL('../worker/.dev.vars', import.meta.url), `CONTRACT=${C}\nWELCOME_VAULT=${vault}\nRELAY_KEY=${key}\nWELCOME_SEED=${seed}\nRPC=${URL_}\nRPC2=${URL_}\nWELCOME_PER_IP=9999\nRELAY_PER_IP=9999\n`);
// a test payer with 10,000 USDT0
const payerKey = '0x' + '11'.repeat(32), payer = privateKeyToAccount(payerKey).address;
for (let i = 0n; i < 60n; i++) {
  const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [payer, i]));
  const old = await pub.getStorageAt({ address: rb.USDT0, slot });
  await pub.request({ method: 'anvil_setStorageAt', params: [rb.USDT0, slot, toHex(10_000_000000n, { size: 32 })] });
  const b = await pub.readContract({ address: rb.USDT0, abi: [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }], functionName: 'balanceOf', args: [payer] });
  if (b === 10_000_000000n) break;
  await pub.request({ method: 'anvil_setStorageAt', params: [rb.USDT0, slot, old || toHex(0n, { size: 32 })] });
}
await pub.request({ method: 'anvil_setBalance', params: [payer, toHex(10n ** 18n)] });
console.log(JSON.stringify({ ready: true, contract: C, vault, relay: acct.address, testPayerKey: payerKey, testPayer: payer }));
