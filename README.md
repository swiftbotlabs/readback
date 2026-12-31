# Readback

**Call them. If they read back the same three words, the money is going to them.**

An invoice says "our wallet has changed". Somebody pays it in USDT, and the money is gone. The FBI counted about $3 billion in reported losses to business email compromise in 2025. Finance teams know the cure: ring the supplier on a number you already had. But a wallet address cannot be checked over a phone, and nothing stops the payment when somebody skips the call.

Readback is a payment layer on **X Layer mainnet** that waits for that call.

1. A payee opens a **pay link**: a name, a wallet, and a post-quantum key made in their browser.
2. The first payment to it, and the first one after its wallet changes, is **held in the contract**.
3. The payer's page and the payee's page show the **same three words**. The payer calls. Same words: one signature, and the money goes out. Later payments to that wallet are instant. Otherwise the money goes back, fee included.

A thief can write to you, but he cannot answer your supplier's phone. A payment to his wallet shows its words on his page. Your supplier sees nothing, and says so.

**Try it:** https://readback.swiftbotlab.workers.dev (English and Chinese). It takes about a minute, with no wallet app and no gas. We give your new link its first 0.0005 OKB, and our machine asks you for the three words, on the page, the way a payer will ask on the phone. [Film, 93 seconds](https://youtu.be/RN6qbAZJRFo).

For daily use: invoice links with the amount filled in, company vaults with a paying computer and an approving phone, and a whole list of payments at once.

## What is post-quantum here, and why

Every permission that decides *where money may go* is a post-quantum signature, checked by X Layer's own precompiles inside our contract.

| Key | Scheme | What only this key can do |
|---|---|---|
| The payee's phone | ML-DSA-65 (`0x786c…0100`) | Open the pay link, move its payouts to another wallet |
| The approver's phone | ML-DSA-65 | Approve a payee for a company vault, refuse a payment, take money out, set clerks and limits |
| Twelve words on paper | SLH-DSA-SHA2-128s (`0x786c…0101`) | Put a new key in place when a phone is lost |

- **A stolen wallet key cannot redirect a pay link.** The wallet's own ECDSA key has no say in it.
- **No ordinary key can empty a company vault.** The clerk's ECDSA key reaches approved suppliers within a daily limit, and nobody else. That stays true if a quantum computer works the key out one day.
- **Two kinds of mathematics.** ML-DSA rests on lattices, SLH-DSA on hash functions alone. One discovery cannot break the daily key and the paper key together.
- **One post-quantum signature per supplier, not per payment.** A signature is 3,309 bytes. [Measurements on X Layer](https://ethresear.ch/t/a-dos-with-no-attacker-two-inscription-mints-left-x-layer-128-mb-behind/26545) show that about 109 transfers that each carry one fill a block. Here a supplier who has been called once is paid with ordinary small transactions from then on.
- **Ready for upgraded OKX Wallets.** A payer whose address has become a smart account pays, approves and takes back with ordinary calls. No ECDSA message is asked for, and the contract never falls back to the retired key. `e2e/smart.mjs` runs this in a browser with an account that refuses to sign messages.

Keys are made and signatures are created with OKX's own SDK, `xlayer-pqc` (in `vendor/`, unchanged).

## The three words

They come from the payer, the pay link and its present wallet, and the hash of the block *after* their first held payment: 33 bits, as three words from the BIP-39 list, or ten digits for a call in another language. Both pages work them out from the chain; nobody sends them.

Why the later block: a thief who sees your payment could otherwise send your supplier a payment of his own, prepared so that it shows *your* three words. With the later hash he learns his words only when his payment is on the chain, and further payments between the same two parties give no new words. He would need about 8.6 billion tries, each a new payer or a new pay link.

## Check it yourself

Node 22 is all you need. Neither command sends anything or needs a key.

```
git clone https://github.com/swiftbotlabs/readback && cd readback && npm install
npm run dry-run   # the whole product inside X Layer mainnet's own EVM, in one eth_call
npm run verify    # our live contract against this code, then attacks on it
```

`dry-run` lends our code to an empty address for one read-only call. The real precompiles check real signatures, and real USDT0 moves by its real EIP-3009 rule. All 29 steps must come out as written. Nine of them are attacks that must be refused, among them a flipped bit, a redirected payment, a stolen clerk key and a wrong paper kit.

`npm test` runs the tests of the keys and words, `npm run test:relay` those of the relay (needs `anvil`). `cd contracts && forge test` runs the contract tests and random sequences of calls. After every sequence the contract must hold exactly the money of the waiting payments, and no payment may have reached a wallet its payer had not approved.

## Live on X Layer mainnet

| What | Where |
|---|---|
| Readback, the contract | [`0xacc22128298258ac3c322e5cdbe52f94fefd5e2e`](https://web3.okx.com/explorer/x-layer/evm/address/0xacc22128298258ac3c322e5cdbe52f94fefd5e2e) |
| It was created in | [`0xcbd74c67e5a033ae…`](https://web3.okx.com/explorer/x-layer/evm/tx/0xcbd74c67e5a033ae1e10bb997a4ea82b7ed5c847d64457c23cb1c0526e18c5db) |
| Our welcome vault, opened with an ML-DSA-65 signature | [`0xf01619313b369F891539E3e9bD198C0Da46e04f9`](https://web3.okx.com/explorer/x-layer/evm/address/0xf01619313b369F891539E3e9bD198C0Da46e04f9), [`0xf970eb4110e5e0b7…`](https://web3.okx.com/explorer/x-layer/evm/tx/0xf970eb4110e5e0b7e46c4514d3f1163d3fc1fe90314aa4749d08689e4fd89944) |
| ML-DSA-65 check used | `0x786c617965720000000000000000000000000100` |
| SLH-DSA-SHA2-128s check used | `0x786c617965720000000000000000000000000101` |

Live numbers, counted from the contract: https://readback.swiftbotlab.workers.dev/proof. Other people's use is counted apart from ours. Ours are the welcome gifts of 0.0005 OKB and the payments in our film; the addresses are listed in [deployments/xlayer.json](deployments/xlayer.json).

## Who pays for it

Getting paid is free. The payer adds 0.1%, at most 1 dollar per payment, and gets it back with a payment that goes back. OKB payments are free. The first customers are companies and teams that pay suppliers and freelancers in USDT or USDC: a company that pays 200 invoices a month at an average of 1,500 dollars pays about 200 dollars a month. Every one of its suppliers gets a pay link, and sends it to their other customers.

## How it is built

- `contracts/src/Readback.sol`: pay links, held payments, approvals. No owner, no upgrade, no pause, no outside dependency.
- `contracts/src/Vault.sol`: company money. One vault per approver key, at an address that depends on that key only.
- `core/`: keys, typed messages, the three words. One file for page, relay, scripts and tests.
- `app/`: the page. Keys stay in the browser.
- `worker/`: the relay that pays the gas. It holds no power over anybody's money: the contract checks the signatures and does not care who sends them. It also runs our welcome vault and its automatic call back.

## What it does not do

- No outside firm has audited it. Our internal review, by a reviewer who had not written the code, and what we changed after it are in [docs/security-review.md](docs/security-review.md). Start with amounts you can afford to lose.
- The contract cannot hear the call. If somebody presses "same words" without calling, the money goes out.
- Keys live in the browser's storage. Malware on the phone can read them, which is why the paper kit exists.
- Names on pay links are not checked. Anybody can type "Acme". The call is the check.
- X Layer accounts still sign ordinary transactions with ECDSA until the OKX Wallet upgrade. What Readback protects is where payments may go.
- A clerk whose key is stolen can still pay approved suppliers up to the daily limit.

## Earlier work

The idea of holding a first payment until somebody has called comes from our own Ringback, a testnet project on another chain from December 2026. Everything in this repository was written for this event, from 31 December 2026: the contracts, the three words, the pay links, the paper kit, the vault clones, the relay and the page. None of Ringback's code is used.

MIT licence. `vendor/xlayer-pqc` is OKX's, MIT or Apache-2.0.
