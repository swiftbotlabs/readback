// Puts Readback on X Layer mainnet: the contract, our welcome vault, its first OKB. Run once; run again to continue after a stop.
//   KEY_FILE=/path/keys.env node scripts/deploy.mjs            (add --dry to see the plan and the cost without sending)
// keys.env holds RELAY_KEY (pays gas, clerk of the welcome vault) and WELCOME_SEED (ML-DSA-65 approver of the welcome vault).
// If the file does not exist it is made, readable by its owner only. Keys are never printed.
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, encodeDeployData, toHex, formatEther, parseEther, isAddressEqual } from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import * as rb from '../core/src/index.js';
const RPC = process.env.XLAYER_RPC || 'https://rpc.xlayer.tech', DRY = process.argv.includes('--dry');
const FEE_TO = process.env.FEE_TO || '0x1e9ad398C4254709201766f41e8B50dd666c6E00';
const FUND = parseEther(process.env.WELCOME_OKB || '0.06');
const keyFile = process.env.KEY_FILE; if (!keyFile) throw new Error('KEY_FILE is not set');
const out = new URL(process.env.DEPLOYMENT || '../deployments/xlayer.json', import.meta.url);
if (!existsSync(keyFile)) {
  writeFileSync(keyFile, `RELAY_KEY=${generatePrivateKey()}\nWELCOME_SEED=${toHex(crypto.getRandomValues(new Uint8Array(32)))}\nWELCOME_PAPER="${rb.newPaperWords()}"\n`, { mode: 0o600 }); chmodSync(keyFile, 0o600);
}
const env = Object.fromEntries(readFileSync(keyFile, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim().replace(/^"|"$/g, '')]));
const acct = privateKeyToAccount(env.RELAY_KEY), boss = rb.deviceKey(Uint8Array.from(Buffer.from(env.WELCOME_SEED.slice(2), 'hex')));
const chain = { id: 196, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pub = createPublicClient({ chain, transport: http(RPC), pollingInterval: 700 }), w = createWalletClient({ chain, transport: http(RPC), account: acct });
if ((await pub.getChainId()) !== 196) throw new Error('not X Layer mainnet');
const bin = JSON.parse(readFileSync(new URL('../contracts/readback.bin.json', import.meta.url)));
const d = existsSync(out) ? JSON.parse(readFileSync(out)) : { chainId: 196 };
const keep = () => writeFileSync(out, JSON.stringify(d, null, 2) + '\n');
const gasPrice = await pub.getGasPrice(), have = await pub.getBalance({ address: acct.address });
console.log(`relay and deployer ${acct.address}: ${formatEther(have)} OKB; gas price ${Number(gasPrice) / 1e9} gwei; fees go to ${FEE_TO}`);
const need = (d.contract ? 0n : 6_000_000n * gasPrice) + (d.funded ? 0n : FUND) + parseEther('0.005');
if (have < need) { console.log(`NEEDS ${formatEther(need)} OKB at that address (${formatEther(FUND)} of it for the welcome vault). Nothing sent.`); process.exit(2); }
if (DRY) { console.log('dry: enough OKB is there. Nothing sent.'); process.exit(0); }
const wait = async (hash, what) => { const r = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 }); if (r.status !== 'success') throw new Error(`${what} failed: ${hash}`); console.log(`${what}: ${hash} (${r.gasUsed} gas)`); return r; };
if (!d.contract) {
  const r = await wait(await w.sendTransaction({ data: encodeDeployData({ abi: rb.readbackAbi, bytecode: bin.readback, args: [FEE_TO, rb.USDT0, rb.USDC] }) }), 'Readback created');
  Object.assign(d, { contract: r.contractAddress, deployTx: r.transactionHash, deployBlock: Number(r.blockNumber), feeTo: FEE_TO, usdt0: rb.USDT0, usdc: rb.USDC }); keep();
}
if (!d.welcomeVault) {
  await wait(await w.sendTransaction({ to: d.contract, data: rb.openVaultCall(d.contract, boss, { name: 'Readback Welcome', recovery: rb.paperKit(env.WELCOME_PAPER).pk, clerk: acct.address, usdLimit: 0n, okbLimit: parseEther('0.15') }) }), 'welcome vault opened (ML-DSA-65 checked by X Layer)').then((r) => { d.vaultTx = r.transactionHash; });
  d.welcomeVault = await pub.readContract({ address: d.contract, abi: rb.readbackAbi, functionName: 'vaultOfKey', args: [boss.hash] }); d.relay = acct.address; keep();
}
if (!d.funded) { d.fundTx = (await wait(await w.sendTransaction({ to: d.welcomeVault, value: FUND }), `welcome vault gets ${formatEther(FUND)} OKB`)).transactionHash; d.funded = true; keep(); }
const feeTo = await pub.readContract({ address: d.contract, abi: rb.readbackAbi, functionName: 'feeTo' });
if (!isAddressEqual(feeTo, FEE_TO)) throw new Error('fee address differs');
console.log(JSON.stringify(d));
