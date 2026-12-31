// The relay. It pays the gas so that a person needs no wallet to open a card or to answer a call. It holds no power over anybody's
// money: every call it sends carries the signature of the person it is for, and the contract checks that signature, not the sender.
// It also runs our own welcome vault, which pays every new card its first gas and calls back by itself.
import { createPublicClient, fallback, http, decodeErrorResult, decodeEventLog, decodeFunctionData, toFunctionSelector, isAddress, isHex, keccak256, stringToHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import * as rb from '../../core/src/index.js';
import deployment from '../../deployments/xlayer.json' with { type: 'json' };
import { withText } from './text.js';

const chain = { id: rb.CHAIN_ID, name: 'X Layer', nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 }, rpcUrls: { default: { http: ['https://rpc.xlayer.tech'] } } };
const CORE_CALLS = ['openCard', 'changeWallet', 'recoverCard', 'setApprover', 'recoverApprover', 'approvePayee', 'revokePayee', 'payWithAuthorization', 'release', 'refuse', 'sweepBack', 'sendFees', 'openVault'];
const VAULT_CALLS = ['paySigned', 'takeBackSigned', 'withdraw', 'setClerk', 'setLimits'];
const selectors = (abi, names) => new Set(abi.filter((x) => x.type === 'function' && names.includes(x.name)).map((x) => toFunctionSelector(x)));
const coreSel = selectors(rb.readbackAbi, CORE_CALLS), vaultSel = selectors(rb.vaultAbi, VAULT_CALLS);
const MAX_GAS = 1_500_000n, MAX_BODY = 60_000, MAX_DATA = 44_000; // the longest honest call carries two signatures and a key

export const REASONS = {
  BadSignature: 'The signature does not fit. Nothing was sent.',
  BadInput: 'Something in the request is not valid. Nothing was sent.',
  KeyInUse: 'This key already has a card or a vault.',
  Expired: 'The signature is too old. Please sign again.',
  NotHeld: 'This payment is not waiting any more.',
  NotApproved: 'The payee has not been approved, or their wallet has changed since.',
  OverLimit: 'This is over the vault\'s daily limit.',
  NotAllowed: 'This key may not do that.',
  TransferFailed: 'The money could not be moved. Is there enough in the wallet or vault?',
  TokenNotListed: 'Readback takes USDT, USDC and OKB.',
  Failed: 'The money could not be moved.',
};

const json = (body, status = 200) => new Response(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v)), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
class Say extends Error { constructor(message, status = 400) { super(message); this.status = status; } }

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return withText(request, env, url);
    if (url.pathname === '/api/config') return json({ contract: env.CONTRACT, rpc: [env.RPC, env.RPC2], welcomeVault: env.WELCOME_VAULT, welcomeWei: env.WELCOME_WEI });
    const stub = env.RELAY.get(env.RELAY.idFromName('one'));
    return stub.fetch(request);
  },
  /** Once an hour: payments nobody approved within seven days go back to their payers. */
  async scheduled(event, env) {
    await env.RELAY.get(env.RELAY.idFromName('one')).fetch('https://relay/internal/sweep', { method: 'POST' });
  },
};

/** One person, one address: an IPv6 home has endless addresses under one /64. */
export function network(ip) {
  if (!ip.includes(':')) return ip;
  const [a, b = ''] = ip.split('::'), left = a ? a.split(':') : [], right = b ? b.split(':') : [];
  const all = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
async function readBody(request) {
  const reader = request.body?.getReader(); if (!reader) throw new Say('Not readable');
  const parts = []; let size = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > MAX_BODY) { await reader.cancel(); throw new Say('Too large', 413); } parts.push(value); }
  const all = new Uint8Array(size); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
  try { return JSON.parse(new TextDecoder().decode(all)) ?? {}; } catch { throw new Say('Not readable'); }
}

/** One instance for everything that sends: transactions leave one after the other, so their nonces never clash. */
export class Relay {
  constructor(state, env) {
    this.env = env;
    this.sql = state.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS hits (k TEXT, day INTEGER, n INTEGER, PRIMARY KEY (k, day))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS welcome (card INTEGER PRIMARY KEY, wallet TEXT, payment INTEGER, tries INTEGER DEFAULT 0, state TEXT, at INTEGER, data TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS waiting (id INTEGER PRIMARY KEY)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS marks (k TEXT PRIMARY KEY, n INTEGER)');
    this.sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS welcome_wallet ON welcome (wallet)');
    this.queue = Promise.resolve();
    this.length = 0;
    this.stuck = false;
  }

  setup() {
    if (this.client) return;
    const transport = fallback([http(this.env.RPC), http(this.env.RPC2)]);
    this.account = privateKeyToAccount(this.env.RELAY_KEY);
    this.client = createPublicClient({ chain, transport, pollingInterval: 700 });
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    try {
      this.setup();
      if (path === '/internal/sweep') return json(await this.sweep());
      if (path === '/api/numbers' && request.method === 'GET') return json(await this.numbers());
      if (path === '/api/status' && request.method === 'GET') return json(await this.status());
      if (request.method !== 'POST') throw new Say('Not found', 404);
      const origin = request.headers.get('origin');
      if (origin && new URL(origin).host !== new URL(request.url).host) throw new Say('Please use the Readback page.', 403);
      const ip = keccak256(stringToHex('readback/ip/' + network(request.headers.get('cf-connecting-ip') || 'local')));
      // cheap refusals come first, and they only ever count against the one who asks
      this.allow('ask/' + ip, Number(this.env.ASK_PER_IP || 600), 'That is a lot for one day. Please come back tomorrow, or send it from your own wallet.');
      const body = await readBody(request);
      if (path === '/api/relay') return json(await this.relay(body, ip));
      if (path === '/api/welcome') return json(await this.welcome(body, ip));
      if (path === '/api/answer') return json(await this.answer(body, ip));
      throw new Say('Not found', 404);
    } catch (e) {
      if (e instanceof Say) return json({ error: e.message }, e.status);
      console.error(e?.shortMessage || e?.message || String(e));
      return json({ error: 'The relay had a problem. Nothing was lost; please try again.' }, 502);
    }
  }

  /** Counts per day; refuses above `max`. Only a hash of the address is kept, and only for the day. */
  allow(key, max, message) {
    const day = Math.floor(Date.now() / 864e5);
    this.sql.exec('DELETE FROM hits WHERE day < ?', day);
    const n = this.sql.exec('SELECT n FROM hits WHERE k = ? AND day = ?', key, day).toArray()[0]?.n ?? 0;
    if (n >= max) throw new Say(message, 429);
    this.sql.exec('INSERT INTO hits VALUES (?, ?, 1) ON CONFLICT (k, day) DO UPDATE SET n = n + 1', key, day);
  }

  read(functionName, args = []) {
    return this.client.readContract({ address: this.env.CONTRACT, abi: rb.readbackAbi, functionName, args });
  }

  /** Try it first; send only what will work; wait for the receipt. `paid` runs only when a transaction is really going out. */
  send(to, data, paid = () => {}) {
    if (this.length >= 25) throw new Say('Many people are here right now. Please try again in a minute.', 503);
    this.length++;
    const run = async () => {
      let gas;
      try {
        gas = await this.client.estimateGas({ account: this.account, to, data });
      } catch (e) {
        throw new Say(explain(e));
      }
      if (gas > MAX_GAS) throw new Say('This call is too heavy for the relay.');
      paid();
      // The queue sends one at a time, so the next nonce is the confirmed count. After a transaction that did not land in time, the
      // same nonce goes out again at a higher price and takes its place.
      const [nonce, price] = await Promise.all([this.client.getTransactionCount({ address: this.account.address, blockTag: 'latest' }), this.client.getGasPrice()]);
      const gasPrice = (price * (this.stuck ? 30n : 12n)) / 10n;
      if (gasPrice > 50_000_000_000n) throw new Say('X Layer is very busy. Please try again later, or send it from your own wallet.', 503);
      this.stuck = true;
      const signed = await this.account.signTransaction({ chainId: chain.id, type: 'legacy', to, data, gas: gas + gas / 5n, gasPrice, nonce });
      const hash = keccak256(signed);
      // the answer to a send can get lost although the transaction lands: the receipt decides, not the answer
      await this.client.sendRawTransaction({ serializedTransaction: signed }).catch((e) => console.warn('send', e?.shortMessage || e?.message));
      const receipt = await this.client.waitForTransactionReceipt({ hash, timeout: 40_000 }).catch(() => { throw new Say('X Layer has not confirmed this yet. Please look again in a minute before you repeat it.', 504); });
      this.stuck = false;
      if (receipt.status !== 'success') throw new Say('The chain refused it. Nothing was moved.');
      return receipt;
    };
    const p = this.queue.then(run, run).finally(() => { this.length--; });
    this.queue = p.catch(() => {});
    return p;
  }

  async relay({ to, data }, ip) {
    if (typeof to !== 'string' || typeof data !== 'string' || !isAddress(to, { strict: false }) || !isHex(data) || data.length > MAX_DATA) throw new Say('Not readable');
    const sel = data.slice(0, 10);
    if (to.toLowerCase() === this.env.CONTRACT.toLowerCase()) {
      if (!coreSel.has(sel)) throw new Say('The relay does not send this call.');
      // where the contract trusts the sender, the sender would be us
      let args; try { ({ args } = decodeFunctionData({ abi: rb.readbackAbi, data })); } catch { throw new Say('Not readable'); }
      if (typeof args?.[0] === 'string' && args[0].toLowerCase() === this.account.address.toLowerCase()) throw new Say('The relay does not send this call.');
    } else {
      if (!vaultSel.has(sel)) throw new Say('The relay does not send this call.');
      if (!(await this.isVault(to))) throw new Say('This is not a Readback vault.');
    }
    const receipt = await this.send(to, data, () => {
      this.allow('relay/' + ip, Number(this.env.RELAY_PER_IP || 120), 'That is a lot for one day. Please come back tomorrow, or send it from your own wallet.');
      this.allow('relay/all', 8000, 'The relay is busy today. You can send it from your own wallet.');
    });
    const happened = events(receipt);
    this.note(happened);
    return { tx: receipt.transactionHash, block: receipt.blockNumber, events: happened };
  }

  note(happened) { for (const e of happened) if (e.name === 'Held') this.sql.exec('INSERT OR IGNORE INTO waiting VALUES (?)', Number(e.args.payment)); }

  /** Walks over payments made since the last run, keeps the waiting ones, and sends back what is older than seven days. */
  async sweep() {
    const seen = this.sql.exec("SELECT n FROM marks WHERE k = 'seen'").toArray()[0]?.n ?? 0, last = Number(await this.read('paymentCount'));
    const to = Math.min(last, seen + 300);
    for (let id = seen + 1; id <= to; id++) if ((await this.read('paymentInfo', [BigInt(id)])).status === 1) this.sql.exec('INSERT OR IGNORE INTO waiting VALUES (?)', id);
    this.sql.exec("INSERT INTO marks VALUES ('seen', ?) ON CONFLICT (k) DO UPDATE SET n = excluded.n", to);
    let back = 0;
    for (const { id } of this.sql.exec('SELECT id FROM waiting ORDER BY id LIMIT 60').toArray()) {
      const p = await this.read('paymentInfo', [BigInt(id)]);
      if (p.status !== 1) { this.sql.exec('DELETE FROM waiting WHERE id = ?', id); continue; }
      const { timestamp } = await this.client.getBlock();
      if (timestamp < p.madeAt + 604800n) break; // the list is in the order the payments were made
      try { await this.send(this.env.CONTRACT, rb.call('sweepBack', [BigInt(id)])); back++; } catch (e) { console.warn('sweep', id, e.message); }
      this.sql.exec('DELETE FROM waiting WHERE id = ?', id);
    }
    return { seen: to, back };
  }

  /** A vault's code is the 45-byte proxy to our vault code, nothing else. */
  async isVault(address) {
    const [code, impl] = await Promise.all([this.client.getCode({ address }), this.read('vaultCode')]);
    return code?.toLowerCase() === `0x363d3d373d3d3d363d73${impl.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`;
  }

  /**
   * Counts everything from the contract, other people's use apart from ours. Paid and returned payments never change again, so they
   * are read once and kept. "Ours" is written down in deployments/xlayer.json.
   */
  async numbers() {
    if (this.counted && Date.now() - this.counted.at < 45_000) return this.counted;
    this.sql.exec('CREATE TABLE IF NOT EXISTS pays (id INTEGER PRIMARY KEY, payer TEXT, card INTEGER, token TEXT, amount TEXT, status INTEGER, at INTEGER)');
    const [cards, last, vaults, checks] = (await Promise.all(['cardCount', 'paymentCount', 'vaultCount', 'postQuantumChecks'].map((f) => this.read(f)))).map(Number);
    const top = this.sql.exec('SELECT max(id) AS n FROM pays').toArray()[0]?.n ?? 0;
    const again = [...this.sql.exec('SELECT id FROM pays WHERE status = 1').toArray().map((r) => r.id).slice(0, 200), ...Array.from({ length: Math.min(300, last - top) }, (_, i) => top + 1 + i)];
    for (let i = 0; i < again.length; i += 25) await Promise.all(again.slice(i, i + 25).map(async (id) => { const p = await this.read('paymentInfo', [BigInt(id)]); this.sql.exec('INSERT OR REPLACE INTO pays VALUES (?, ?, ?, ?, ?, ?, ?)', id, p.payer.toLowerCase(), Number(p.card), p.token.toLowerCase(), p.amount.toString(), p.status, Number(p.madeAt)); }));
    const ours = new Set((deployment.ours?.payers || []).map((a) => a.toLowerCase())), ourCards = new Set(deployment.ours?.cards || []), welcome = this.env.WELCOME_VAULT.toLowerCase();
    const rows = this.sql.exec('SELECT * FROM pays').toArray(), sum = (list, token) => list.filter((r) => r.status === 2 && r.token === token.toLowerCase()).reduce((a, r) => a + BigInt(r.amount), 0n);
    const part = (list) => ({ payments: list.length, paid: list.filter((r) => r.status === 2).length, waiting: list.filter((r) => r.status === 1).length, returned: list.filter((r) => r.status === 3).length, payers: new Set(list.map((r) => r.payer)).size, payees: new Set(list.map((r) => r.card)).size, usdt: sum(list, rb.USDT0), usdc: sum(list, rb.USDC), okb: sum(list, rb.OKB) });
    const theirs = rows.filter((r) => !ours.has(r.payer)), pairs = new Map(); for (const r of theirs) if (r.status === 2) pairs.set(r.payer + r.card, (pairs.get(r.payer + r.card) || 0) + 1);
    this.counted = { at: Date.now(), block: Number(await this.client.getBlockNumber()), counted: rows.length, last, checks,
      others: { ...part(theirs), links: Math.max(0, cards - ourCards.size), vaults: Math.max(0, vaults - (deployment.ours?.vaults || 0)), repeat: [...pairs.values()].filter((n) => n > 1).length },
      welcome: part(rows.filter((r) => r.payer === welcome)), film: { ...part(rows.filter((r) => ours.has(r.payer) && r.payer !== welcome)), links: ourCards.size } };
    return this.counted;
  }

  async status() {
    const [relay, vault, cards, payments, checks] = await Promise.all([
      this.client.getBalance({ address: this.account.address }), this.client.getBalance({ address: this.env.WELCOME_VAULT }),
      this.read('cardCount'), this.read('paymentCount'), this.read('postQuantumChecks')]);
    const w = this.sql.exec("SELECT count(*) AS n, sum(state = 'paid') AS paid FROM welcome").toArray()[0];
    return { relay: this.account.address, relayWei: relay, welcomeWei: vault, cards, payments, checks, welcomes: w.n, welcomesPaid: w.paid ?? 0 };
  }

  /** The welcome payment that this card already has on the chain, if any. */
  async welcomeOnChain(card) {
    const [ids, list] = await this.read('paymentsForCard', [BigInt(card), 0n, 60n]);
    const i = list.findLastIndex((p) => p.payer.toLowerCase() === this.env.WELCOME_VAULT.toLowerCase());
    return i < 0 ? null : { payment: Number(ids[i]), state: rb.STATUS[list[i].status] };
  }

  /** The first payment to a new card: a little OKB from our own vault. It is held like any other first payment. */
  async welcome({ card }, ip) {
    const id = Number(card);
    if (!Number.isSafeInteger(id) || id < 1) throw new Say('Not readable');
    let row = this.sql.exec('SELECT * FROM welcome WHERE card = ?', id).toArray()[0];
    if (row?.payment) return { payment: row.payment, state: row.state };
    if (this.busy?.has(id)) throw new Say('Your payment is on its way. Please look again in a moment.', 409);
    (this.busy ??= new Set()).add(id);
    try {
      const vault = this.env.WELCOME_VAULT;
      if (!row) {
        const info = await this.read('cardInfo', [BigInt(id)]).catch(() => { throw new Say('There is no such card.', 404); });
        const wallet = info.wallet.toLowerCase();
        if (this.sql.exec('SELECT card FROM welcome WHERE wallet = ?', wallet).toArray().length) throw new Say('This wallet has had its welcome payment.', 409);
        if ((await this.client.getBalance({ address: vault })) < BigInt(this.env.WELCOME_WEI)) throw new Say('The welcome vault is empty right now. Your card works all the same.', 503);
        this.allow('welcome/' + ip, Number(this.env.WELCOME_PER_IP || 6), 'The welcome payment is for new people. Your card works all the same.');
        this.allow('welcome/all', 300, 'Today\'s welcome payments are used up. Your card works all the same.');
        this.sql.exec("INSERT INTO welcome (card, wallet, state, at) VALUES (?, ?, 'sending', ?)", id, wallet, Date.now());
        row = { card: id };
      }
      // The row stays from here on. Whatever happened to an earlier try, the chain says whether the payment was made.
      const done = await this.welcomeOnChain(id);
      if (done) { this.sql.exec('UPDATE welcome SET payment = ?, state = ? WHERE card = ?', done.payment, done.state, id); return done; }
      const nonce = await this.client.readContract({ address: vault, abi: rb.vaultAbi, functionName: 'clerkNonce', args: [this.account.address] });
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 90), amount = BigInt(this.env.WELCOME_WEI), memo = 'Welcome: your first gas';
      const sig = await this.account.signTypedData(rb.typed(vault, 'ClerkPay', { card: BigInt(id), token: rb.OKB, amount, memo, nonce, deadline }, 'Readback Vault'));
      const receipt = await this.send(vault, rb.vaultCall('paySigned', [BigInt(id), rb.OKB, amount, memo, deadline, rb.clerkSig(this.account.address, sig)]));
      const happened = events(receipt), held = happened.find((e) => e.name === 'Held' || e.name === 'Paid');
      this.note(happened);
      const payment = Number(held.args.payment), state = held.name === 'Held' ? 'held' : 'paid';
      this.sql.exec('UPDATE welcome SET payment = ?, state = ? WHERE card = ?', payment, state, id);
      return { payment, state, tx: receipt.transactionHash };
    } finally { this.busy.delete(id); }
  }

  /** Our machine makes the call back: say the three words you see, signed by the card's own key, and our approver key signs. */
  async answer({ card, words, pk, sig }, ip) {
    const row = this.sql.exec('SELECT * FROM welcome WHERE card = ?', Number(card) || 0).toArray()[0];
    if (!row?.payment) throw new Say('There is no welcome payment for this card.', 404);
    const [p, info] = await Promise.all([this.read('paymentInfo', [BigInt(row.payment)]), this.read('cardInfo', [BigInt(row.card)])]);
    if (p.status !== 1) { const state = rb.STATUS[p.status]; this.sql.exec('UPDATE welcome SET state = ? WHERE card = ?', state, row.card); return { state }; }
    const said = String(words || '').trim().toLowerCase().split(/\s+/).join(' ').slice(0, 80);
    if (!isHex(pk || '') || !isHex(sig || '') || keccak256(pk) !== info.key || !rb.answerFits(this.env.CONTRACT, pk, sig, { card: row.card, words: said })) throw new Say('Only the card\'s own phone can answer this call.', 403);
    let later;
    for (let i = 0; !later; i++) {
      later = await this.client.getBlock({ blockNumber: p.firstBlock + 1n }).catch(() => null);
      if (!later && i > 7) throw new Say('The words come with the next block. Please try again in a moment.', 425);
      if (!later) await new Promise((r) => setTimeout(r, 500));
    }
    const right = rb.threeWords({ contract: this.env.CONTRACT, first: p.first, card: p.card, version: p.version, wallet: p.wallet, payer: p.payer, laterBlockHash: later.hash }).join(' ');
    const boss = rb.deviceKey(Uint8Array.from(this.env.WELCOME_SEED.replace(/^0x/, '').match(/../g).map((x) => parseInt(x, 16))));
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    if (said !== right || p.version !== info.version) {
      const tries = row.tries + 1;
      this.sql.exec('UPDATE welcome SET tries = ? WHERE card = ?', tries, row.card);
      if (tries < 3 && p.version === info.version) return { state: 'held', wrong: true, left: 3 - tries };
      const r = await this.send(this.env.CONTRACT, rb.refuseCall(this.env.CONTRACT, boss, { payer: p.payer, payment: row.payment, deadline }));
      this.sql.exec("UPDATE welcome SET state = 'returned' WHERE card = ?", row.card);
      return { state: 'returned', wrong: true, left: 0, tx: r.transactionHash };
    }
    // one approval at a time: each uses the book's next number
    const go = async () => {
      const book = await this.read('books', [p.payer]);
      return this.send(this.env.CONTRACT, rb.approveCall(this.env.CONTRACT, boss, { payer: p.payer, card: p.card, name: info.name, wallet: info.wallet, version: p.version, nonce: book[2], deadline }, [row.payment]));
    };
    const turn = (this.approvals ?? Promise.resolve()).then(go, go);
    this.approvals = turn.catch(() => {});
    const r = await turn;
    this.sql.exec("UPDATE welcome SET state = 'paid' WHERE card = ?", row.card);
    return { state: 'paid', tx: r.transactionHash };
  }
}

export function explain(e) {
  let hex;
  for (let x = e; x; x = x.cause) { const d = typeof x.data === 'string' ? x.data : x.data?.data; if (isHex(d || '') && d.length >= 10) { hex = d; break; } }
  if (hex) {
    try { return REASONS[decodeErrorResult({ abi: [...rb.readbackAbi, ...rb.vaultAbi], data: hex }).errorName] || 'The contract refused this.'; } catch { /* another contract's error */ }
  }
  const text = String(e?.details || e?.shortMessage || e?.message || '');
  if (/exceeds balance|insufficient|balance/i.test(text)) return REASONS.TransferFailed;
  if (/invalid signature|authorization/i.test(text)) return REASONS.BadSignature;
  return 'The contract refused this. Nothing was sent.';
}

export function events(receipt) {
  return receipt.logs.flatMap((l) => {
    try { const d = decodeEventLog({ abi: rb.readbackAbi, data: l.data, topics: l.topics }); return [{ name: d.eventName, args: Object.fromEntries(Object.entries(d.args).map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v])) }]; } catch { return []; }
  });
}
