// Readback core: keys, signatures, three words, call data. Used by the web app, the relay, the scripts and the tests.
import { encodeFunctionData, hashTypedData, keccak256, encodeAbiParameters, encodePacked, getContractAddress, toHex, hexToBytes, stringToHex, concat } from 'viem';
import { english } from 'viem/accounts';
import * as ml from 'xlayer-pqc/ml-dsa';
import * as slh from 'xlayer-pqc/slh-dsa';
import { sha256 } from '@noble/hashes/sha2.js';
import { readbackAbi, vaultAbi } from './abi.js';

export { readbackAbi, vaultAbi };
export const CHAIN_ID = 196;
export const OKB = '0x0000000000000000000000000000000000000000';
export const USDT0 = '0x779Ded0c9e1022225f8E0630b35a9b54bE713736';
export const USDC = '0x74b7F16337b8972027F6196A17a631aC6dE26d22';
export const TOKENS = {
  USDT: { address: USDT0, decimals: 6, eip712: { name: 'USD₮0', version: '1' } },
  USDC: { address: USDC, decimals: 6, eip712: { name: 'USD Coin', version: '2' } },
  OKB: { address: OKB, decimals: 18 },
};
export const STATUS = ['none', 'held', 'paid', 'returned'];

// ------------------------------------------------------------------ keys

/** The key a phone signs with: ML-DSA-65, kept as its 32-byte seed. */
export function deviceKey(seed = crypto.getRandomValues(new Uint8Array(32))) {
  const { secretKey, publicKey } = ml.keygenFromSeed(seed);
  const pk = toHex(publicKey);
  return { seed: toHex(seed), pk, hash: keccak256(pk), sign: (digest) => toHex(ml.sign(secretKey, hexToBytes(digest))) };
}

/** The paper kit: 12 words (128 bits) that become an SLH-DSA-SHA2-128s key. Its public key is 32 bytes. */
export function paperKit(words = newPaperWords()) {
  const entropy = wordsToEntropy(words);
  const part = (i) => sha256(concatBytes(new TextEncoder().encode('readback/paper/1'), Uint8Array.of(i), entropy));
  const seed = concatBytes(part(0), part(1)).slice(0, 48);
  const { secretKey, publicKey } = slh.keygenFromSeed(seed);
  return { words: normalise(words), pk: toHex(publicKey), sign: (digest) => toHex(slh.sign(secretKey, hexToBytes(digest))) };
}

const normalise = (w) => (Array.isArray(w) ? w.join(' ') : w).trim().toLowerCase().split(/\s+/).join(' ');

export function newPaperWords(entropy = crypto.getRandomValues(new Uint8Array(16))) {
  let bits = [...entropy].map((b) => b.toString(2).padStart(8, '0')).join('');
  bits += sha256(entropy)[0].toString(2).padStart(8, '0').slice(0, 4);
  return bits.match(/.{11}/g).map((b) => english[parseInt(b, 2)]).join(' ');
}

/** Throws with a plain reason if the 12 words cannot be a kit. */
export const checkPaperWords = (words) => { wordsToEntropy(words); };

function wordsToEntropy(words) {
  const list = normalise(words).split(' ');
  if (list.length !== 12) throw new Error('The paper kit has 12 words.');
  const bits = list.map((w) => {
    const i = english.indexOf(w);
    if (i < 0) throw new Error(`"${w}" is not one of the kit's possible words.`);
    return i.toString(2).padStart(11, '0');
  }).join('');
  const entropy = Uint8Array.from(bits.slice(0, 128).match(/.{8}/g).map((b) => parseInt(b, 2)));
  if (sha256(entropy)[0].toString(2).padStart(8, '0').slice(0, 4) !== bits.slice(128)) throw new Error('These 12 words do not fit together. Check the spelling and the order.');
  return entropy;
}

function concatBytes(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// ------------------------------------------------------------ three words

/**
 * Both phones work these out for themselves from the chain. `first` is the first held payment from this payer to this version of
 * the card, `laterBlockHash` the hash of the block after it. One pair of people has one set of words, however many payments wait.
 */
export function threeWords({ contract, first, card, version, wallet, payer, laterBlockHash, chainId = CHAIN_ID }) {
  const seed = keccak256(encodeAbiParameters(
    [{ type: 'string' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'bytes32' }],
    ['readback/words/1', BigInt(chainId), contract, BigInt(first), BigInt(card), BigInt(version), wallet, payer, laterBlockHash]));
  const bits = BigInt(seed) >> 223n; // the first 33 bits
  return [22n, 11n, 0n].map((s) => english[Number((bits >> s) & 2047n)]);
}

// ------------------------------------------------------------- typed data

const T = {
  OpenCard: 'string name,address wallet,bytes32 key,bytes32 recovery',
  ChangeWallet: 'uint256 card,address wallet,uint256 nonce,uint256 deadline',
  RecoverCard: 'uint256 card,bytes32 newKey,uint256 nonce',
  ApprovePayee: 'address payer,uint256 card,string name,address wallet,uint256 version,uint256 nonce,uint256 deadline',
  RevokePayee: 'address payer,uint256 card,uint256 nonce,uint256 deadline',
  RefusePayment: 'address payer,uint256 payment,uint256 deadline',
  SetApprover: 'address payer,bytes32 key,bytes32 recovery,uint256 nonce,uint256 deadline',
  RecoverApprover: 'address payer,bytes32 newKey,uint256 nonce',
  OpenVault: 'string name,bytes32 key,bytes32 recovery,address clerk,uint256 usdLimit,uint256 okbLimit',
  PayIntent: 'uint256 card,address wallet,bytes32 memo,bytes32 salt',
  ClerkPay: 'uint256 card,address token,uint256 amount,string memo,uint256 nonce,uint256 deadline',
  ClerkTakeBack: 'uint256 payment,uint256 nonce,uint256 deadline',
  Withdraw: 'address token,address to,uint256 amount,uint256 nonce,uint256 deadline',
  SetClerk: 'address clerk,bool allowed,uint256 nonce,uint256 deadline',
  SetLimits: 'uint256 usdPerDay,uint256 okbPerDay,uint256 nonce,uint256 deadline',
  WelcomeAnswer: 'uint256 card,string words',
};
const fields = (s) => s.split(',').map((f) => { const [type, name] = f.split(' '); return { name, type }; });

/** EIP-712 data for a wallet to show, or to hash and sign with a post-quantum key. */
export function typed(contract, primaryType, message, domainName = 'Readback', chainId = CHAIN_ID) {
  return { domain: { name: domainName, version: '1', chainId, verifyingContract: contract }, types: { [primaryType]: fields(T[primaryType]) }, primaryType, message };
}
export const digest = (contract, type, message, domainName) => hashTypedData(typed(contract, type, message, domainName));

export function payNonce(contract, { card, wallet, memo, salt }) {
  return digest(contract, 'PayIntent', { card: BigInt(card), wallet, memo: keccak256(stringToHex(memo)), salt });
}

/** What a wallet signs to pay in USDT or USDC without gas (EIP-3009). */
export function payTyped(contract, token, { payer, card, wallet, memo, salt, total, validBefore }) {
  return {
    domain: { ...token.eip712, chainId: CHAIN_ID, verifyingContract: token.address },
    types: { ReceiveWithAuthorization: fields('address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce') },
    primaryType: 'ReceiveWithAuthorization',
    message: { from: payer, to: contract, value: total, validAfter: 0n, validBefore, nonce: payNonce(contract, { card, wallet, memo, salt }) },
  };
}

export const feeFor = (tokenAddress, amount) => (tokenAddress.toLowerCase() === OKB ? 0n : amount / 1000n > 1000000n ? 1000000n : amount / 1000n);

/** The address a vault will have, known before it exists: it depends on the approver's key only. */
export const vaultAddress = (contract, vaultCode, keyHash) => getContractAddress({
  opcode: 'CREATE2', from: contract, salt: keyHash,
  bytecode: concat(['0x3d602d80600a3d3981f3363d3d373d3d3d363d73', vaultCode, '0x5af43d82803e903d91602b57fd5bf3']),
});

export const call = (functionName, args) => encodeFunctionData({ abi: readbackAbi, functionName, args });
export const vaultCall = (functionName, args) => encodeFunctionData({ abi: vaultAbi, functionName, args });
export const NO_AUTH = { deadline: 0n, pk: '0x', sig: '0x' };

// ----------------------------------------------- post-quantum signed calls

export function openCardCall(contract, key, { name, wallet, recovery }) {
  return call('openCard', [name, wallet, recovery, key.pk, key.sign(digest(contract, 'OpenCard', { name, wallet, key: key.hash, recovery }))]);
}
export function changeWalletCall(contract, key, { card, wallet, nonce, deadline }) {
  return call('changeWallet', [BigInt(card), wallet, deadline, key.pk, key.sign(digest(contract, 'ChangeWallet', { card: BigInt(card), wallet, nonce: BigInt(nonce), deadline }))]);
}
/** The paper kit names the new key, and the new key signs too. */
export function recoverCardCall(contract, kit, newKey, { card, nonce }) {
  const d = digest(contract, 'RecoverCard', { card: BigInt(card), newKey: newKey.hash, nonce: BigInt(nonce) });
  return call('recoverCard', [BigInt(card), newKey.pk, newKey.sign(d), kit.sign(d)]);
}
export function recoverApproverCall(contract, kit, newKey, { payer, nonce }) {
  const d = digest(contract, 'RecoverApprover', { payer, newKey: newKey.hash, nonce: BigInt(nonce) });
  return call('recoverApprover', [payer, newKey.pk, newKey.sign(d), kit.sign(d)]);
}
/** What a new card's own key signs to answer our call, so that nobody else can answer for it. */
export const answerSig = (contract, key, { card, words }) => key.sign(digest(contract, 'WelcomeAnswer', { card: BigInt(card), words }));
export function answerFits(contract, pk, sig, { card, words }) {
  try { return ml.verify(hexToBytes(pk), hexToBytes(digest(contract, 'WelcomeAnswer', { card: BigInt(card), words })), hexToBytes(sig)); } catch { return false; }
}
export function openVaultCall(contract, key, { name, recovery, clerk, usdLimit, okbLimit }) {
  return call('openVault', [name, recovery, clerk, usdLimit, okbLimit, key.pk, key.sign(digest(contract, 'OpenVault', { name, key: key.hash, recovery, clerk, usdLimit, okbLimit }))]);
}
export function approveMessage({ payer, card, name, wallet, version, nonce, deadline }) {
  return { payer, card: BigInt(card), name, wallet, version: BigInt(version), nonce: BigInt(nonce), deadline };
}
export function approveCall(contract, key, m, paymentIds) {
  const msg = approveMessage(m);
  return call('approvePayee', [m.payer, msg.card, msg.version, { deadline: m.deadline, pk: key.pk, sig: key.sign(digest(contract, 'ApprovePayee', msg)) }, paymentIds.map(BigInt)]);
}
export function refuseCall(contract, key, { payer, payment, deadline }) {
  return call('refuse', [BigInt(payment), { deadline, pk: key.pk, sig: key.sign(digest(contract, 'RefusePayment', { payer, payment: BigInt(payment), deadline })) }]);
}
/** An approver's order to its vault: Withdraw, SetClerk or SetLimits. */
export function vaultOrder(vault, key, type, message) {
  const sig = key.sign(digest(vault, type, message, 'Readback Vault'));
  const fn = type[0].toLowerCase() + type.slice(1);
  const { nonce: _n, deadline, ...rest } = message;
  return vaultCall(fn, [...Object.values(rest), deadline, key.pk, sig]);
}
/** A clerk's signature in the form the vault expects: clerk address, r, s, v. */
export const clerkSig = (clerk, sig65) => encodePacked(['address', 'bytes'], [clerk, sig65]);
export const deviceSalt = () => toHex(crypto.getRandomValues(new Uint8Array(32)));
/** The same 33 bits as ten digits, for a call in any language. */
export function tenDigits(threeWordList) {
  const n = threeWordList.reduce((a, w) => (a << 11n) | BigInt(english.indexOf(w)), 0n);
  return n.toString().padStart(10, '0').replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3');
}
export const allWords = english;
