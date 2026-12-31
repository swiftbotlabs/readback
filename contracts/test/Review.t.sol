// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base, Dollar} from "./Base.sol";
import {Readback} from "../src/Readback.sol";
import {Vault} from "../src/Vault.sol";

contract NoReceive {
    function go(Readback rb, uint256 card) external payable returns (uint256) { return rb.pay{value: msg.value}(card, address(0), msg.value, ""); }
    function back(Readback rb, uint256 id) external { rb.refuse(id, Readback.Auth(0, "", "")); }
    function backTo(Readback rb, uint256 id, address to) external { rb.refuseTo(id, to); }
}

/// The findings of the independent review of 31 December 2026, each as the test that failed before the fix.
contract ReviewTest is Base {
    address victimWallet = makeAddr("victim wallet");
    address thief = makeAddr("thief wallet");
    address payer = makeAddr("payer");

    function test_nobody_can_put_somebody_elses_key_on_their_card() public {
        bytes32 h0 = keccak256(abi.encode(rb.OPEN_CARD(), keccak256("Victim"), thief, keyOf("Thief"), paperOf("Thief")));
        uint256 evil = rb.openCard("Victim", thief, paperOf("Thief"), pkOf("Thief"), ml("Thief", typed(h0)));
        bytes32 h = typed(keccak256(abi.encode(rb.RECOVER_CARD(), evil, keyOf("Victim"), uint256(0))));
        vm.expectRevert(Readback.BadSignature.selector);
        rb.recoverCard(evil, pkOf("Victim"), ml("Thief", h), slh("Thief", h));
        assertEq(rb.cardOfKey(keyOf("Victim")), 0);
    }

    function test_the_paper_kit_ends_everything_a_stolen_approver_key_allowed() public {
        address evilClerk = makeAddr("evil clerk"); address clerk = makeAddr("clerk");
        Vault v = openVault("Boss", clerk, 100e6, 0);
        uint256 evil = open("Thief", thief);
        uint256 dl = block.timestamp + 60;
        approveBy("Boss", address(v), evil, new uint256[](0));
        v.setClerk(evilClerk, true, dl, pkOf("Boss"), ml("Boss", typedV(v, keccak256(abi.encode(v.SET_CLERK(), evilClerk, true, uint256(0), dl)))));
        v.setLimits(type(uint256).max, 0, dl, pkOf("Boss"), ml("Boss", typedV(v, keccak256(abi.encode(v.SET_LIMITS(), type(uint256).max, uint256(0), uint256(1), dl)))));
        recoverBook("Boss", address(v), "Boss new");
        usdt.mint(address(v), 50_050e6);
        vm.prank(evilClerk); vm.expectRevert(Vault.NotAllowed.selector); v.pay(evil, address(usdt), 50_000e6, "");
        vm.prank(clerk); vm.expectRevert(Vault.NotAllowed.selector); v.pay(evil, address(usdt), 1, ""); // the honest clerk is named again too
        assertEq(rb.approved(address(v), evil), 0);
        (uint256 usd,) = v.limits(); assertEq(usd, 0);
        v.setClerk(clerk, true, dl, pkOf("Boss new"), ml("Boss new", typedV(v, keccak256(abi.encode(v.SET_CLERK(), clerk, true, uint256(2), dl)))));
        v.setLimits(100e6, 0, dl, pkOf("Boss new"), ml("Boss new", typedV(v, keccak256(abi.encode(v.SET_LIMITS(), uint256(100e6), uint256(0), uint256(3), dl)))));
        vm.prank(clerk); is_(v.pay(evil, address(usdt), 1e6, ""), Readback.Status.Held);
    }

    function test_approvals_by_the_wallet_key_end_when_an_approver_is_set() public {
        uint256 evil = open("Thief", thief);
        vm.startPrank(payer);
        rb.approvePayee(payer, evil, 1, none(), new uint256[](0));
        rb.setApprover(payer, keyOf("Boss"), paperOf("Boss"), none());
        vm.stopPrank();
        assertEq(rb.approved(payer, evil), 0);
    }

    function test_okb_is_never_stuck() public {
        uint256 card = open("Acme", victimWallet);
        NoReceive c = new NoReceive(); vm.deal(address(this), 1 ether);
        uint256 id = c.go{value: 1 ether}(rb, card);
        moveWallet("Acme", card, makeAddr("new"));
        vm.expectRevert(Readback.TransferFailed.selector); c.back(rb, id);
        vm.prank(thief); vm.expectRevert(Readback.BadSignature.selector); rb.refuseTo(id, thief);
        c.backTo(rb, id, payer);
        assertEq(payer.balance, 1 ether); assertEq(address(rb).balance, 0);
    }

    function test_a_frozen_fee_wallet_never_stops_a_payee() public {
        uint256 card = open("Acme", victimWallet);
        usdt.mint(payer, 2_000e6);
        vm.startPrank(payer); usdt.approve(address(rb), type(uint256).max);
        uint256 id = rb.pay(card, address(usdt), 1_000e6, "");
        vm.mockCallRevert(address(usdt), abi.encodeWithSelector(Dollar.transfer.selector, feeTo), "blocked");
        rb.approvePayee(payer, card, 1, none(), one(id));
        vm.stopPrank();
        assertEq(usdt.balanceOf(victimWallet), 1_000e6);
        assertEq(rb.feesWaiting(address(usdt)), 1e6);
        vm.expectRevert(Readback.TransferFailed.selector); rb.sendFees(address(usdt));
        vm.clearMockedCalls();
        rb.sendFees(address(usdt)); rb.sendFees(address(usdt));
        assertEq(usdt.balanceOf(feeTo), 1e6);
    }

    function test_a_stolen_wallet_key_cannot_void_the_approver() public {
        uint256 card = open("Acme", victimWallet); uint256 dl = block.timestamp + 60;
        vm.prank(payer); rb.setApprover(payer, keyOf("Boss"), paperOf("Boss"), none());
        Readback.Auth memory a = pqAuth("Boss", approveHash(payer, card, 1, dl), dl);
        vm.prank(payer); rb.revokePayee(payer, 999, none());
        rb.approvePayee(payer, card, 1, a, new uint256[](0));
        assertEq(rb.approved(payer, card), 1);
    }

    function test_no_line_breaks_in_names_and_notes() public {
        bytes memory junk = new bytes(3309);
        vm.expectRevert(Readback.BadInput.selector); rb.openCard("Acme\nCall +1 202 555 0100", thief, 0, pkOf("x"), junk);
        uint256 card = open(unicode"上海工具 Ünal", victimWallet);
        vm.deal(payer, 1); vm.prank(payer); vm.expectRevert(Readback.BadInput.selector); rb.pay{value: 1}(card, okb, 1, "a\rb");
    }
}
