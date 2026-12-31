import test from 'node:test';
import assert from 'node:assert/strict';
import * as rb from '../src/index.js';
import * as ml from 'xlayer-pqc/ml-dsa';
import * as slh from 'xlayer-pqc/slh-dsa';
import { hexToBytes, keccak256 } from 'viem';

const C = '0x00000000000000000000000000000000000000c1';
const d = keccak256('0x1234');

test('a device key signs what the official SDK accepts, and nothing else', () => {
  const k = rb.deviceKey();
  const sig = hexToBytes(k.sign(d));
  assert.equal(sig.length, 3309);
  assert.ok(ml.verify(hexToBytes(k.pk), hexToBytes(d), sig));
  sig[100] ^= 1;
  assert.ok(!ml.verify(hexToBytes(k.pk), hexToBytes(d), sig));
  assert.equal(rb.deviceKey(hexToBytes(k.seed)).hash, k.hash);
});

test('the paper kit: 12 words bring back the same SLH-DSA key', () => {
  const kit = rb.paperKit();
  assert.equal(kit.words.split(' ').length, 12);
  assert.equal(rb.paperKit('  ' + kit.words.toUpperCase().replaceAll(' ', '\n ')).pk, kit.pk);
  assert.ok(slh.verify(hexToBytes(kit.pk), hexToBytes(d), hexToBytes(kit.sign(d))));
  assert.throws(() => rb.paperKit('one two'), /12 words/);
  const w = kit.words.split(' '); w[3] = 'zzzz';
  assert.throws(() => rb.paperKit(w.join(' ')), /"zzzz"/);
});

test('most mistyped kits are caught before a wrong key is made', () => {
  let caught = 0;
  const w = rb.newPaperWords().split(' ');
  for (let i = 0; i < 40; i++) {
    const x = [...w]; x[i % 12] = rb.newPaperWords().split(' ')[0];
    if (x.join() === w.join()) { caught++; continue; }
    try { rb.checkPaperWords(x); } catch { caught++; }
  }
  assert.ok(caught >= 28, `${caught} of 40`);
});

test('three words: same payment same words, anything else different words', () => {
  const p = { contract: C, first: 7, card: 3, version: 1, wallet: '0x00000000000000000000000000000000000000aa', payer: '0x00000000000000000000000000000000000000bb', laterBlockHash: d };
  const w = rb.threeWords(p).join();
  assert.equal(rb.threeWords({ ...p }).join(), w);
  for (const change of [{ first: 8 }, { card: 4 }, { version: 2 }, { wallet: p.payer }, { payer: p.wallet }, { laterBlockHash: keccak256('0x99') }, { contract: p.wallet }]) {
    assert.notEqual(rb.threeWords({ ...p, ...change }).join(), w);
  }
});

test('fees match the contract: 0.1%, at most 1 dollar, OKB free', () => {
  assert.equal(rb.feeFor(rb.USDT0, 250_000000n), 250000n);
  assert.equal(rb.feeFor(rb.USDT0, 50_000_000000n), 1_000000n);
  assert.equal(rb.feeFor(rb.OKB, 10n ** 18n), 0n);
});

test('only the card\'s own key can answer our call', () => {
  const k = rb.deviceKey(), other = rb.deviceKey(), m = { card: 3, words: 'few special stone' };
  const sig = rb.answerSig(C, k, m);
  assert.ok(rb.answerFits(C, k.pk, sig, m));
  assert.ok(!rb.answerFits(C, other.pk, sig, m));
  assert.ok(!rb.answerFits(C, k.pk, sig, { ...m, card: 4 }));
  assert.ok(!rb.answerFits(C, k.pk, sig, { ...m, words: 'few special stones' }));
  assert.ok(!rb.answerFits(C, k.pk, '0x12', m));
});
