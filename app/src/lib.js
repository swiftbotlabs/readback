// chain reads, the relay, keys in this browser, wallets
import { createPublicClient, fallback, http, createWalletClient, custom, numberToHex, formatUnits, parseUnits, getAddress, isAddress, decodeEventLog } from 'viem';
import * as rb from '../../core/src/index.js';
export { rb, formatUnits, parseUnits, getAddress, isAddress };

export const state = { config: null, client: null, wallet: null };
const chain = (rpc) => ({ id: rb.CHAIN_ID, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
export const EXPLORER = 'https://web3.okx.com/explorer/x-layer/evm';
export const txLink = (h) => `${EXPLORER}/tx/${h}`;
export const addressLink = (a) => `${EXPLORER}/address/${a}`;

export async function setup() {
  if (state.config) return state.config;
  const r = await fetch('/api/config');
  if (!r.ok) throw new Error('config');
  state.config = await r.json();
  const rpcs = state.config.rpc || ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'];
  state.chain = chain(rpcs[0]);
  state.client = createPublicClient({ chain: state.chain, transport: fallback(rpcs.map((u) => http(u, { batch: { wait: 12 } }))) });
  return state.config;
}
export const contract = () => state.config.contract;
export const read = (functionName, args = []) => state.client.readContract({ address: contract(), abi: rb.readbackAbi, functionName, args });
export const readVault = (address, functionName, args = []) => state.client.readContract({ address, abi: rb.vaultAbi, functionName, args });
const payerNames = new Map();
/** A vault carries the name its company gave it. Like every name here it is a claim, not a proof. */
export async function payerName(a) {
  if (!payerNames.has(a)) payerNames.set(a, await readVault(a, 'name').catch(() => ''));
  return payerNames.get(a);
}
export const soon = (s = 1800) => BigInt(Math.floor(Date.now() / 1000) + s);

export async function api(path, body) {
  let r;
  try { r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined); } catch { throw new Error('offline'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'The relay did not answer.'), { status: r.status });
  return j;
}
/** The relay sends and pays. If it cannot, a connected wallet can send the very same call itself. */
export async function relay(to, data) {
  try { return await api('relay', { to, data }); } catch (e) {
    if (!state.wallet || !(e.status === 429 || e.status >= 500 || e.message === 'offline') || e.status === 504) throw e;
    const hash = await state.wallet.client.sendTransaction({ to, data });
    const r = await state.client.waitForTransactionReceipt({ hash });
    if (r.status !== 'success') throw new Error('The chain refused it. Nothing was moved.');
    return { tx: hash, events: events(r) };
  }
}
const events = (receipt) => receipt.logs.flatMap((l) => { try { const d = decodeEventLog({ abi: rb.readbackAbi, data: l.data, topics: l.topics }); return [{ name: d.eventName, args: d.args }]; } catch { return []; } });

// ------------------------------------------------------------------ keys here
const KEY = 'readback/1';
export function store() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
export function save(patch) { const s = { ...store(), ...patch }; localStorage.setItem(KEY, JSON.stringify(s)); return s; }
const bytes = (hex) => Uint8Array.from(hex.slice(2).match(/../g).map((x) => parseInt(x, 16)));
export const keyFrom = (seed) => rb.deviceKey(bytes(seed));

// ------------------------------------------------------------------ payments
const TOKEN_BY = Object.fromEntries(Object.entries(rb.TOKENS).map(([sym, t]) => [t.address.toLowerCase(), { sym, ...t }]));
export const tokenOf = (address) => TOKEN_BY[address.toLowerCase()];
export function money(address, amount) {
  const t = tokenOf(address);
  const s = formatUnits(amount, t.decimals);
  const [a, b = ''] = s.split('.');
  const whole = a.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${whole}${b ? '.' + b : t.decimals === 6 ? '' : ''} ${t.sym}`;
}
export function tidy(id, p) {
  return { ...p, id: Number(id), card: Number(p.card), version: Number(p.version), state: rb.STATUS[p.status], at: Number(p.madeAt), first: Number(p.first) };
}
/** Every waiting payment must be findable: we read the newest 600, waiting ones first, the largest of them on top. Specks that somebody
 *  sends to bury a real payment go to the end. An older one can always be opened by its number. */
export async function payments(kind, who, max = 600) {
  const f = kind === 'card' ? 'paymentsForCard' : 'paymentsForPayer', out = [];
  for (let skip = 0; skip < max; skip += 100) {
    const [ids, list] = await read(f, [who, BigInt(skip), 100n]);
    out.push(...ids.map((id, i) => tidy(id, list[i])));
    if (ids.length < 100) break;
  }
  const held = (p) => (p.state === 'held' ? (speck(p) ? 0 : 1) : 0);
  return out.sort((a, b) => held(b) - held(a) || speck(a) - speck(b) || (held(a) && held(b) ? worth(b) - worth(a) : 0) || b.id - a.id);
}
// rough dollars, for sorting only
const worth = (p) => Number(p.amount) / 10 ** tokenOf(p.token).decimals * (p.token === rb.OKB ? 80 : 1);
export const speck = (p) => worth(p) < 0.01;
const wordCache = new Map();
/** The hash of the later block is read two blocks on, when it no longer changes. */
export async function words(p) {
  if (wordCache.has(p.first)) return wordCache.get(p.first);
  const want = BigInt(p.firstBlock) + 1n;
  for (let i = 0; i < 40; i++) {
    if ((await state.client.getBlockNumber({ cacheTime: 0 })) > want) {
      const b = await state.client.getBlock({ blockNumber: want });
      const w = rb.threeWords({ contract: contract(), first: p.first, card: p.card, version: p.version, wallet: p.wallet, payer: p.payer, laterBlockHash: b.hash });
      wordCache.set(p.first, w);
      return w;
    }
    await sleep(600);
  }
  throw new Error('The chain is slow. Please reload in a moment.');
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, tries = 40, gap = 700) { for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(gap); } return null; }

// ------------------------------------------------------------------- wallets
const found = new Map();
if (typeof window !== 'undefined') {
  window.addEventListener('eip6963:announceProvider', (e) => { if (e.detail?.info?.uuid) found.set(e.detail.info.rdns, e.detail); });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
}
export function wallets() {
  const list = [...found.values()].map((d) => ({ name: d.info.name, icon: d.info.icon, rdns: d.info.rdns, provider: d.provider }));
  if (window.okxwallet && !list.some((w) => /okx|okex/i.test(w.rdns + w.name))) list.unshift({ name: 'OKX Wallet', rdns: 'com.okex.wallet', provider: window.okxwallet });
  if (!list.length && window.ethereum) list.push({ name: 'Browser wallet', rdns: 'injected', provider: window.ethereum });
  return list.sort((a, b) => /okx|okex/i.test(b.rdns) - /okx|okex/i.test(a.rdns));
}
export async function connect(w) {
  const [address] = await w.provider.request({ method: 'eth_requestAccounts' });
  const id = numberToHex(rb.CHAIN_ID);
  if ((await w.provider.request({ method: 'eth_chainId' })) !== id) {
    try { await w.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: id }] }); } catch (e) {
      if (e?.code === 4001) throw e;
      await w.provider.request({ method: 'wallet_addEthereumChain', params: [{ chainId: id, chainName: 'X Layer', nativeCurrency: state.chain.nativeCurrency, rpcUrls: ['https://rpc.xlayer.tech'], blockExplorerUrls: [EXPLORER] }] });
    }
  }
  state.wallet = { name: w.name, address: getAddress(address), client: createWalletClient({ chain: state.chain, transport: custom(w.provider), account: getAddress(address) }) };
  save({ lastPayer: state.wallet.address });
  return state.wallet;
}
const ERC20 = [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }, { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] }];
const isSmart = async (a) => Boolean(await state.client.getCode({ address: a }));
async function direct(functionName, args) {
  const hash = await state.wallet.client.writeContract({ address: contract(), abi: rb.readbackAbi, functionName, args });
  if ((await state.client.waitForTransactionReceipt({ hash })).status !== 'success') throw new Error('The chain refused it. Nothing was moved.');
  return { tx: hash };
}
export const balance = (token, who) => (token === rb.OKB ? state.client.getBalance({ address: who }) : state.client.readContract({ address: token, abi: ERC20, functionName: 'balanceOf', args: [who] }));

/** Pay a card from the connected wallet. USDT and USDC: one signature, no gas. OKB: an ordinary transaction. */
export async function payFromWallet({ card, wallet, token, amount, memo }) {
  const { client, address } = state.wallet;
  const t = tokenOf(token), total = amount + rb.feeFor(token, amount);
  // A smart account, such as an address upgraded to a post-quantum key, pays with ordinary calls: it needs no ECDSA signature anywhere.
  if (token !== rb.OKB && (await isSmart(address))) {
    const ok = await client.writeContract({ address: token, abi: ERC20, functionName: 'approve', args: [contract(), total] });
    await state.client.waitForTransactionReceipt({ hash: ok });
    const hash = await client.writeContract({ address: contract(), abi: rb.readbackAbi, functionName: 'pay', args: [BigInt(card), token, amount, memo] });
    if ((await state.client.waitForTransactionReceipt({ hash })).status !== 'success') throw new Error('The chain refused the payment.');
    return { tx: hash };
  }
  if (token === rb.OKB) {
    const hash = await client.writeContract({ address: contract(), abi: rb.readbackAbi, functionName: 'pay', args: [BigInt(card), token, amount, memo], value: amount });
    const r = await state.client.waitForTransactionReceipt({ hash });
    if (r.status !== 'success') throw new Error('The chain refused the payment.');
    return { tx: hash };
  }
  const salt = rb.deviceSalt(), validBefore = soon();
  const sig = await client.signTypedData(rb.payTyped(contract(), t, { payer: address, card, wallet, memo, salt, total, validBefore }));
  const r = sig.slice(0, 66), s = '0x' + sig.slice(66, 130), v = parseInt(sig.slice(130, 132), 16);
  if (sig.length !== 132) throw new Error('This wallet signs in a form that dollar payments cannot take yet. Please pay in OKB.');
  return relay(contract(), rb.call('payWithAuthorization', [address, BigInt(card), token, amount, memo, salt, validBefore, v < 27 ? v + 27 : v, r, s]));
}
export async function walletApprove({ card, info, ids }) {
  const { client, address } = state.wallet;
  const [key, , nonce] = await read('books', [address]);
  if (!/^0x0+$/.test(key)) throw new Error('This wallet has a post-quantum approver. Please approve on the approver\'s phone.');
  if (await isSmart(address)) return direct('approvePayee', [address, BigInt(card), info.version, rb.NO_AUTH, ids.map(BigInt)]);
  const m = rb.approveMessage({ payer: address, card, name: info.name, wallet: info.wallet, version: info.version, nonce, deadline: soon() });
  const sig = await client.signTypedData(rb.typed(contract(), 'ApprovePayee', m));
  return relay(contract(), rb.call('approvePayee', [address, m.card, m.version, { deadline: m.deadline, pk: '0x', sig }, ids.map(BigInt)]));
}
export async function walletRefuse(id) {
  const { client, address } = state.wallet;
  const deadline = soon();
  const [key] = await read('books', [address]);
  // the wallet can always call its own payment back with a plain transaction
  if (!/^0x0+$/.test(key) || (await isSmart(address))) return direct('refuse', [BigInt(id), rb.NO_AUTH]);
  const sig = await client.signTypedData(rb.typed(contract(), 'RefusePayment', { payer: address, payment: BigInt(id), deadline }));
  return relay(contract(), rb.call('refuse', [BigInt(id), { deadline, pk: '0x', sig }]));
}
