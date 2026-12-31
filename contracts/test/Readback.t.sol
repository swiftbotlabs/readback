// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base, Dollar} from "./Base.sol";
import {Readback} from "../src/Readback.sol";

contract SmartWallet {
    bytes32 good;
    function setGood(bytes32 h) external { good = h; }
    function isValidSignature(bytes32 h, bytes calldata) external view returns (bytes4) { return h == good ? bytes4(0x1626ba7e) : bytes4(0); }
    receive() external payable {}
}

contract Reenter {
    Readback rb; uint256 id; bool public tried; bool public got;
    function arm(Readback r, uint256 i) external { rb = r; id = i; }
    receive() external payable {
        if (address(rb) == address(0) || tried) return;
        tried = true;
        (got,) = address(rb).call(abi.encodeCall(Readback.release, (id)));
    }
}

contract ReadbackTest is Base {
    uint256 payerKey = 0xA11CE;
    address payer = vm.addr(0xA11CE);
    address acme = makeAddr("acme wallet");
    address thief = makeAddr("thief wallet");
    uint256 card;

    function setUp() public override {
        super.setUp();
        card = open("Acme", acme);
        usdt.mint(payer, 1_000_000e6);
        vm.deal(payer, 100 ether);
        vm.prank(payer);
        usdt.approve(address(rb), type(uint256).max);
    }

    function _pay(uint256 amount) internal returns (uint256) { vm.prank(payer); return rb.pay(card, address(usdt), amount, "INV-1"); }
    function _approve(uint256[] memory ids) internal {
        uint256 v = rb.cardInfo(card).version;
        vm.prank(payer); rb.approvePayee(payer, card, v, none(), ids);
    }

    // ---------------------------------------------------------------- cards

    function test_card_needs_its_own_key() public {
        bytes32 h = keccak256(abi.encode(rb.OPEN_CARD(), keccak256("Mallory"), thief, keyOf("Mallory"), paperOf("Mallory")));
        bytes memory good = ml("Mallory", typed(h));
        vm.expectRevert(Readback.BadSignature.selector); // signed for another wallet
        rb.openCard("Mallory", acme, paperOf("Mallory"), pkOf("Mallory"), good);
        vm.expectRevert(Readback.BadSignature.selector); // somebody else's public key
        rb.openCard("Mallory", thief, paperOf("Mallory"), pkOf("Someone"), good);
        rb.openCard("Mallory", thief, paperOf("Mallory"), pkOf("Mallory"), good);
        vm.expectRevert(Readback.KeyInUse.selector); // replay
        rb.openCard("Mallory", thief, paperOf("Mallory"), pkOf("Mallory"), good);
    }

    function test_card_input_limits() public {
        bytes memory junk = new bytes(3309);
        vm.expectRevert(Readback.BadInput.selector); rb.openCard("", acme, 0, pkOf("x"), junk);
        vm.expectRevert(Readback.BadInput.selector); rb.openCard("0123456789012345678901234567890123456789012345678", acme, 0, pkOf("x"), junk);
        vm.expectRevert(Readback.BadInput.selector); rb.openCard("x", address(0), 0, pkOf("x"), junk);
        vm.expectRevert(Readback.BadInput.selector); rb.openCard("x", address(rb), 0, pkOf("x"), junk);
        vm.expectRevert(Readback.BadSignature.selector); rb.openCard("x", acme, 0, new bytes(1951), junk);
        vm.expectRevert(Readback.BadInput.selector); rb.cardInfo(0);
        vm.expectRevert(Readback.BadInput.selector); rb.cardInfo(2);
    }

    function test_wallet_moves_only_with_card_key() public {
        uint256 dl = block.timestamp + 60;
        bytes32 h = typed(keccak256(abi.encode(rb.CHANGE_WALLET(), card, thief, uint256(0), dl)));
        vm.expectRevert(Readback.BadInput.selector);
        rb.changeWallet(card, thief, dl, pkOf("thief"), ml("thief", h));
        vm.expectRevert(Readback.BadSignature.selector);
        rb.changeWallet(card, thief, dl, pkOf("Acme"), ml("thief", h));
        address newWallet = makeAddr("acme new");
        bytes32 h2 = typed(keccak256(abi.encode(rb.CHANGE_WALLET(), card, newWallet, uint256(0), dl)));
        rb.changeWallet(card, newWallet, dl, pkOf("Acme"), ml("Acme", h2));
        assertEq(rb.cardInfo(card).wallet, newWallet);
        assertEq(rb.cardInfo(card).version, 2);
        moveWallet("Acme", card, acme);
        vm.expectRevert(Readback.BadSignature.selector); // replay of the first change
        rb.changeWallet(card, newWallet, dl, pkOf("Acme"), ml("Acme", h2));
    }

    function test_wallet_change_expires() public {
        uint256 dl = block.timestamp + 60;
        bytes32 h = typed(keccak256(abi.encode(rb.CHANGE_WALLET(), card, thief, uint256(0), dl)));
        vm.warp(dl + 1);
        vm.expectRevert(Readback.Expired.selector);
        rb.changeWallet(card, thief, dl, pkOf("Acme"), ml("Acme", h));
    }

    function test_paper_kit_replaces_a_lost_phone() public {
        uint256 id = _pay(100e6);
        bytes32 h = typed(keccak256(abi.encode(rb.RECOVER_CARD(), card, keyOf("Acme2"), uint256(0))));
        vm.expectRevert(Readback.BadSignature.selector);
        rb.recoverCard(card, pkOf("Acme2"), ml("Acme2", h), slh("Other", h));
        vm.expectRevert(Readback.BadSignature.selector); // the new key must sign too
        rb.recoverCard(card, pkOf("Acme2"), ml("Acme", h), slh("Acme", h));
        bytes memory sig = slh("Acme", h);
        rb.recoverCard(card, pkOf("Acme2"), ml("Acme2", h), sig);
        assertEq(rb.cardInfo(card).version, 2);
        vm.expectRevert(Readback.KeyInUse.selector);
        rb.recoverCard(card, pkOf("Acme2"), ml("Acme2", h), sig);
        moveWallet("Acme2", card, makeAddr("w2"));
        // the old phone is out
        uint256 dl = block.timestamp + 60;
        bytes32 h2 = typed(keccak256(abi.encode(rb.CHANGE_WALLET(), card, thief, uint256(2), dl)));
        vm.expectRevert(Readback.BadInput.selector);
        rb.changeWallet(card, thief, dl, pkOf("Acme"), ml("Acme", h2));
        // the payment made before the change can only go back
        vm.expectRevert(Readback.NotApproved.selector);
        rb.release(id);
    }

    function test_no_recovery_key_means_no_recovery() public {
        bytes32 h = keccak256(abi.encode(rb.OPEN_CARD(), keccak256("NoKit"), acme, keyOf("NoKit"), bytes32(0)));
        uint256 id = rb.openCard("NoKit", acme, 0, pkOf("NoKit"), ml("NoKit", typed(h)));
        bytes32 r = typed(keccak256(abi.encode(rb.RECOVER_CARD(), id, keyOf("Z"), uint256(0))));
        vm.expectRevert(Readback.BadSignature.selector);
        rb.recoverCard(id, pkOf("Z"), ml("Z", r), slh("NoKit", r));
    }

    // ------------------------------------------------------------- payments

    function test_first_payment_waits_then_later_ones_are_instant() public {
        uint256 id = _pay(4200e6);
        is_(id, Readback.Status.Held);
        assertEq(usdt.balanceOf(acme), 0);
        assertEq(usdt.balanceOf(address(rb)), 4201e6);
        vm.expectRevert(Readback.NotApproved.selector); rb.release(id);
        _approve(one(id));
        is_(id, Readback.Status.Paid);
        assertEq(usdt.balanceOf(acme), 4200e6);
        assertEq(usdt.balanceOf(feeTo), 1e6);
        uint256 id2 = _pay(500e6);
        is_(id2, Readback.Status.Paid);
        assertEq(usdt.balanceOf(acme), 4700e6);
        assertEq(usdt.balanceOf(feeTo), 1.5e6);
        assertEq(usdt.balanceOf(address(rb)), 0);
    }

    function test_changed_wallet_is_held_again() public {
        _approve(new uint256[](0));
        is_(_pay(1e6), Readback.Status.Paid);
        moveWallet("Acme", card, thief); // even the real key moves it: call again
        uint256 id = _pay(9000e6);
        is_(id, Readback.Status.Held);
        assertEq(usdt.balanceOf(thief), 0);
        uint256 before = usdt.balanceOf(payer);
        vm.prank(payer); rb.refuse(id, none());
        assertEq(usdt.balanceOf(payer), before + 9001e6);
        vm.expectRevert(Readback.NotHeld.selector); vm.prank(payer); rb.refuse(id, none());
    }

    function test_held_payment_never_follows_a_wallet_change() public {
        uint256 id = _pay(100e6);
        moveWallet("Acme", card, thief);
        vm.prank(payer);
        vm.expectRevert(Readback.NotApproved.selector); // the approval names version 1
        rb.approvePayee(payer, card, 1, none(), one(id));
        vm.prank(payer);
        vm.expectRevert(Readback.NotApproved.selector); // approving version 2 does not free a version 1 payment
        rb.approvePayee(payer, card, 2, none(), one(id));
        vm.prank(payer); rb.refuse(id, none());
        assertEq(usdt.balanceOf(thief) + usdt.balanceOf(acme), 0);
    }

    function test_goes_back_by_itself_after_a_week() public {
        uint256 id = _pay(100e6);
        vm.expectRevert(Readback.NotHeld.selector); rb.sweepBack(id);
        vm.warp(block.timestamp + 7 days);
        vm.prank(thief); rb.sweepBack(id);
        assertEq(usdt.balanceOf(payer), 1_000_000e6);
    }

    function test_okb_payment() public {
        vm.prank(payer); uint256 id = rb.pay{value: 1 ether}(card, okb, 1 ether, "");
        is_(id, Readback.Status.Held);
        _approve(one(id));
        assertEq(acme.balance, 1 ether);
        vm.prank(payer); vm.expectRevert(Readback.WrongValue.selector); rb.pay{value: 1}(card, okb, 2, "");
        vm.prank(payer); vm.expectRevert(Readback.WrongValue.selector); rb.pay{value: 1}(card, address(usdt), 2, "");
    }

    function test_strangers_can_do_nothing() public {
        uint256 id = _pay(100e6);
        uint256 dl = block.timestamp + 60;
        vm.startPrank(thief);
        vm.expectRevert(Readback.BadSignature.selector); rb.approvePayee(payer, card, 1, Readback.Auth(dl, "", new bytes(65)), one(id));
        vm.expectRevert(Readback.BadSignature.selector); rb.refuse(id, Readback.Auth(dl, "", ""));
        vm.expectRevert(Readback.BadSignature.selector); rb.setApprover(payer, keyOf("t"), 0, Readback.Auth(dl, "", ""));
        vm.expectRevert(Readback.NotApproved.selector); rb.release(id);
        vm.stopPrank();
    }

    function test_memo_token_amount_checks() public {
        vm.startPrank(payer);
        vm.expectRevert(Readback.TokenNotListed.selector); rb.pay(card, address(0xBEEF), 1, "");
        vm.expectRevert(Readback.BadInput.selector); rb.pay(card, address(usdt), 0, "");
        vm.expectRevert(Readback.BadInput.selector); rb.pay(card, address(usdt), 1, "012345678901234567890123456789012345678901234567890123456789012345678901234567890");
        vm.expectRevert(Readback.BadInput.selector); rb.pay(99, address(usdt), 1, "");
        vm.stopPrank();
    }

    function testFuzz_fee(uint128 amount) public view {
        uint256 f = rb.feeFor(address(usdt), amount);
        assertLe(f, 1e6);
        assertLe(f, uint256(amount) / 1000);
    }

    // ---------------------------------------------------------- signed, gas free

    function _auth3009(uint256 amount, bytes32 salt, string memory memo) internal view returns (uint8 v, bytes32 r, bytes32 s) {
        bytes32 n = rb.payNonce(card, rb.cardInfo(card).wallet, memo, salt);
        return vm.sign(payerKey, usdt.digest(payer, address(rb), amount + rb.feeFor(address(usdt), amount), 0, block.timestamp + 60, n));
    }

    function test_pay_with_one_signature() public {
        (uint8 v, bytes32 r, bytes32 s) = _auth3009(50e6, "a", "INV-7");
        uint256 other = open("Mallory", thief);
        uint256 dl = block.timestamp + 60;
        vm.expectRevert(bytes("sig")); rb.payWithAuthorization(payer, other, address(usdt), 50e6, "INV-7", "a", dl, v, r, s); // redirected
        vm.expectRevert(bytes("sig")); rb.payWithAuthorization(payer, card, address(usdt), 51e6, "INV-7", "a", dl, v, r, s);
        vm.expectRevert(bytes("sig")); rb.payWithAuthorization(payer, card, address(usdt), 50e6, "INV-8", "a", dl, v, r, s);
        uint256 id = rb.payWithAuthorization(payer, card, address(usdt), 50e6, "INV-7", "a", dl, v, r, s);
        assertEq(rb.paymentInfo(id).payer, payer);
        vm.expectRevert(bytes("auth")); rb.payWithAuthorization(payer, card, address(usdt), 50e6, "INV-7", "a", dl, v, r, s);
        // approve and refuse by wallet signature
        uint256 v1 = 1;
        bytes32 d = approveHash(payer, card, v1, dl);
        vm.expectRevert(Readback.BadSignature.selector); rb.approvePayee(payer, card, v1, Readback.Auth(dl, "", ecdsa(0xBAD, d)), one(id));
        rb.approvePayee(payer, card, v1, Readback.Auth(dl, "", ecdsa(payerKey, d)), one(id));
        assertEq(usdt.balanceOf(acme), 50e6);
        bytes memory again = ecdsa(payerKey, d);
        vm.expectRevert(Readback.BadSignature.selector); rb.approvePayee(payer, card, v1, Readback.Auth(dl, "", again), new uint256[](0)); // replay
    }

    function test_revoke_and_no_replay_of_the_old_approval() public {
        uint256 dl = block.timestamp + 1 days;
        bytes32 d = approveHash(payer, card, 1, dl);
        rb.approvePayee(payer, card, 1, Readback.Auth(dl, "", ecdsa(payerKey, d)), new uint256[](0));
        vm.prank(payer); rb.revokePayee(payer, card, none());
        is_(_pay(1e6), Readback.Status.Held);
        bytes memory old = ecdsa(payerKey, d);
        vm.expectRevert(Readback.BadSignature.selector); rb.approvePayee(payer, card, 1, Readback.Auth(dl, "", old), new uint256[](0));
    }

    // ---------------------------------------------------- post-quantum approver

    function test_with_an_approver_the_wallet_key_cannot_approve() public {
        vm.prank(payer); rb.setApprover(payer, keyOf("Boss"), paperOf("Boss"), none());
        uint256 id = _pay(100e6);
        uint256 dl = block.timestamp + 60;
        bytes32 d = approveHash(payer, card, 1, dl);
        vm.prank(payer); vm.expectRevert(Readback.BadSignature.selector); rb.approvePayee(payer, card, 1, Readback.Auth(dl, "", ""), one(id));
        bytes memory walletSig = ecdsa(payerKey, d);
        vm.expectRevert(Readback.BadSignature.selector); rb.approvePayee(payer, card, 1, Readback.Auth(dl, "", walletSig), one(id));
        vm.prank(payer); vm.expectRevert(Readback.BadSignature.selector); rb.setApprover(payer, keyOf("Me"), 0, Readback.Auth(dl, "", ""));
        approveBy("Boss", payer, card, one(id));
        assertEq(usdt.balanceOf(acme), 100e6);
    }

    function test_approver_can_refuse_and_hand_over_and_recover() public {
        vm.prank(payer); rb.setApprover(payer, keyOf("Boss"), paperOf("Boss"), none());
        uint256 id = _pay(100e6);
        uint256 dl = block.timestamp + 60;
        rb.refuse(id, pqAuth("Boss", typed(keccak256(abi.encode(rb.REFUSE(), payer, id, dl))), dl));
        is_(id, Readback.Status.Returned);
        rb.setApprover(payer, keyOf("Boss2"), paperOf("Boss2"), pqAuth("Boss", typed(keccak256(abi.encode(rb.SET_APPROVER(), payer, keyOf("Boss2"), paperOf("Boss2"), uint256(1), dl))), dl));
        bytes32 h = typed(keccak256(abi.encode(rb.RECOVER_BOOK(), payer, keyOf("Boss3"), uint256(2))));
        vm.expectRevert(Readback.BadSignature.selector); rb.recoverApprover(payer, pkOf("Boss3"), ml("Boss3", h), slh("Boss", h));
        rb.recoverApprover(payer, pkOf("Boss3"), ml("Boss3", h), slh("Boss2", h));
        approveBy("Boss3", payer, card, new uint256[](0));
        assertEq(rb.approved(payer, card), 1);
    }

    function test_smart_account_signs_for_itself_and_its_old_key_is_dead() public {
        // the payer's address is upgraded in place: same address, code on it
        SmartWallet impl = new SmartWallet();
        vm.etch(payer, address(impl).code);
        uint256 id = _pay(10e6);
        uint256 dl = block.timestamp + 60;
        bytes32 d = approveHash(payer, card, 1, dl);
        bytes memory old = ecdsa(payerKey, d);
        vm.expectRevert(Readback.BadSignature.selector); rb.approvePayee(payer, card, 1, Readback.Auth(dl, "", old), one(id));
        SmartWallet(payable(payer)).setGood(d);
        rb.approvePayee(payer, card, 1, Readback.Auth(dl, "", hex"01"), one(id));
        is_(id, Readback.Status.Paid);
    }

    function test_chain_without_the_precompile_accepts_nothing() public {
        vm.etch(0x786C617965720000000000000000000000000100, "");
        bytes32 h = keccak256(abi.encode(rb.OPEN_CARD(), keccak256("Q"), acme, keyOf("Q"), paperOf("Q")));
        bytes memory sig = ml("Q", typed(h));
        vm.expectRevert(Readback.BadSignature.selector);
        rb.openCard("Q", acme, paperOf("Q"), pkOf("Q"), sig);
    }

    function test_reentrant_payee_gets_paid_once() public {
        Reenter bad = new Reenter();
        uint256 c2 = open("Bad", address(bad));
        vm.prank(payer); uint256 a = rb.pay{value: 1 ether}(c2, okb, 1 ether, "");
        vm.prank(payer); uint256 b = rb.pay{value: 1 ether}(c2, okb, 1 ether, "");
        bad.arm(rb, b);
        vm.prank(payer); rb.approvePayee(payer, c2, 1, none(), one(a));
        assertTrue(bad.tried()); assertFalse(bad.got());
        assertEq(address(bad).balance, 1 ether);
        is_(b, Readback.Status.Held);
    }

    function test_cannot_release_another_payers_payment() public {
        uint256 id = _pay(10e6);
        vm.prank(thief); vm.expectRevert(Readback.BadInput.selector);
        rb.approvePayee(thief, card, 1, none(), one(id));
    }

    function test_paging_newest_first() public {
        for (uint256 i = 1; i <= 5; i++) _pay(i * 1e6);
        (uint256[] memory ids, Readback.Payment[] memory l) = rb.paymentsForCard(card, 1, 3);
        assertEq(ids.length, 3); assertEq(ids[0], 4); assertEq(ids[2], 2); assertEq(l[0].amount, 4e6);
        (ids,) = rb.paymentsForPayer(payer, 4, 10); assertEq(ids.length, 1); assertEq(ids[0], 1);
        (ids,) = rb.paymentsForPayer(payer, 9, 10); assertEq(ids.length, 0);
    }

    function test_word_seed_depends_on_the_later_block_and_the_payment() public {
        uint256 a = _pay(1e6);
        vm.roll(block.number + 5);
        uint256 b = _pay(1e6);
        assertEq(rb.wordSeed(a, "x"), rb.wordSeed(b, "x")); // more payments give no new words
        assertEq(rb.paymentInfo(a).firstBlock, rb.paymentInfo(b).firstBlock);
        assertTrue(rb.wordSeed(a, "x") != rb.wordSeed(a, "y"));
        moveWallet("Acme", card, thief);
        assertTrue(rb.wordSeed(_pay(1e6), "x") != rb.wordSeed(a, "x")); // a changed wallet does
    }
}
