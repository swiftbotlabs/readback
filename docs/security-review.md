# Security review, 31 December 2026

This was an internal review. A reviewer on our side who had not written the code went through the contracts, the relay and the page before anything was deployed, with one task: break the promises in the README. Nobody outside our team has audited it.

**Result:** no way was found to send a held payment to a stranger, or to take vault money with an ordinary (ECDSA) key. There were 19 findings. All are fixed as described here.

| # | Finding | Severity | What changed | Test |
|---|---|---|---|---|
| 1 | Junk requests could use up the relay's daily total for everybody | high | Only transactions that go out count for the total; requests count against their sender; an IPv6 home counts as one; the page sends directly when the relay cannot | `relay.test.mjs`: junk closes the relay for nobody but its sender |
| 2 | A thief could put a newcomer's key on his own card before their card landed | medium | The new key must sign a recovery too; the page accepts a card only if name, wallet and paper key are its own | `test_nobody_can_put_somebody_elses_key_on_their_card` |
| 3 | What a stolen approver phone had allowed survived the paper kit | medium | Every change of approver starts a new epoch: approvals, clerks and limits of the old one end | `test_the_paper_kit_ends_everything_a_stolen_approver_key_allowed` |
| 4 | A lost answer from the node could pay a welcome twice | medium | The record is never deleted; the chain is asked before anything is sent again | `relay.test.mjs`: a lost answer does not pay twice |
| 5 | A stranger could answer our call wrongly and send a newcomer's money back | medium | Answers are signed by the card's own ML-DSA-65 key | `relay.test.mjs`: a stranger cannot answer |
| 6 | 25 specks of dust hid a real payment from the page | medium | Waiting payments come first, largest on top; any payment can be opened by its number | browser run with 120 specks |
| 7 | Approver keys could be lost in the page | medium | A recovery screen; keys are stored before they are used and never overwritten; no deposit address before both screens are compared | browser run |
| 8 | OKB stuck when a paying contract cannot take it back | low | `refuseTo`, for the payer only | `test_okb_is_never_stuck` |
| 9 | A frozen fee wallet would stop payouts | low | The fee waits in the contract, the payee is paid | `test_a_frozen_fee_wallet_never_stops_a_payee` |
| 10 | A stolen clerk key could look for matching words by making many payments | low | The words belong to a payer and a card version, not to a payment: more payments give no new words | `test_word_seed_depends_on_the_later_block_and_the_payment` |
| 11 | A stolen wallet key could void the approver's signatures | low | It no longer touches the approver's number | `test_a_stolen_wallet_key_cannot_void_the_approver` |
| 12 | Anybody could act for the relay's own address | low | The relay refuses calls where it would be the payer | `relay.test.mjs`: only our calls |
| 13, 14 | Size and fee limits of the relay; stuck records | low | Byte limits, a price cap, replacement of a transaction that does not land | `relay.test.mjs` |
| 15 | The daily limit was per currency | low | One limit for all dollars together | `test_approved_supplier_is_paid_at_once_within_the_limit` |
| 16 | Nothing sent old payments back "by itself" | low | The relay does it every hour; anybody else can too | `relay.test.mjs`: after seven days |
| 17 | Names could hold line breaks and direction marks | low | Refused by the contract, removed by the page, names shown in quotes | `test_no_line_breaks_in_names_and_notes` |
| 18 | No content security policy | low | Set for every page | `app/public/_headers` |
| 19 | Smart accounts had no direct way in the page | low | They pay, approve and take back with ordinary calls, and sign no message anywhere | `e2e/smart.mjs` |

The random test plays payers, a clerk, thieves, lost phones and new approvers against the contract, in dollars and OKB. We planted a fault in the release rule to see whether it notices: it does.

## What remains

- Keys live in the browser's storage. Malware on the device can read them.
- Somebody who presses "same words" without calling is not protected.
- A clerk whose key is stolen can pay approved suppliers up to the daily limit, and can fill the list with waiting payments, which the approver refuses.
- Dollars sent to the contract's address by hand, outside a payment, cannot be taken out again.
