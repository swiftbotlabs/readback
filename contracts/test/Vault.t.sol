// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "./Base.sol";
import {Readback} from "../src/Readback.sol";
import {Vault} from "../src/Vault.sol";

contract VaultTest is Base {
    uint256 clerkKey = 0xC1E4C;
    address clerk = vm.addr(0xC1E4C);
    address acme = makeAddr("acme wallet");
    address thief = makeAddr("thief wallet");
    Vault v;
    uint256 card;

    function setUp() public override {
        super.setUp();
        card = open("Acme", acme);
        v = openVault("Boss", clerk, 5_000e6, 1 ether);
        usdt.mint(address(v), 50_000e6);
        vm.deal(address(v), 5 ether);
    }

    function _sig(bytes memory head, uint256 dl, uint256 key) internal view returns (bytes memory) {
        address who = vm.addr(key);
        bytes32 d = typedV(v, keccak256(abi.encodePacked(head, v.clerkNonce(who), dl)));
        return abi.encodePacked(who, ecdsa(key, d));
    }

    function test_stolen_clerk_key_cannot_reach_a_new_wallet() public {
        // the thief's card carries the supplier's name, with the thief's own key
        bytes32 h = keccak256(abi.encode(rb.OPEN_CARD(), keccak256("Acme"), thief, keyOf("Thief"), bytes32(0)));
        uint256 mallory = rb.openCard("Acme", thief, 0, pkOf("Thief"), ml("Thief", typed(h)));
        vm.prank(clerk); uint256 id = v.pay(mallory, address(usdt), 5_000e6, "our wallet has changed");
        is_(id, Readback.Status.Held);
        vm.startPrank(clerk);
        vm.expectRevert(Readback.BadSignature.selector); rb.approvePayee(address(v), mallory, 1, Readback.Auth(block.timestamp + 60, "", ""), one(id));
        vm.expectRevert(Vault.OverLimit.selector); v.pay(mallory, address(usdt), 1, "");
        v.takeBack(id);
        vm.stopPrank();
        assertEq(usdt.balanceOf(thief), 0);
        assertEq(usdt.balanceOf(address(v)), 50_000e6);
    }

    function test_approved_supplier_is_paid_at_once_within_the_limit() public {
        vm.prank(clerk); uint256 id = v.pay(card, address(usdt), 1_000e6, "INV-1");
        approveBy("Boss", address(v), card, one(id));
        assertEq(usdt.balanceOf(acme), 1_000e6);
        vm.prank(clerk); is_(v.pay(card, address(usdt), 4_000e6, "INV-2"), Readback.Status.Paid);
        { (uint256 usd, uint256 left) = v.leftToday(); assertEq(usd, 0); assertEq(left, 1 ether); }
        vm.prank(clerk); vm.expectRevert(Vault.OverLimit.selector); v.pay(card, address(usdc), 1, ""); // one limit for all dollars
        vm.prank(clerk); vm.expectRevert(Vault.OverLimit.selector); v.pay(card, address(usdt), 1, "");
        vm.warp(block.timestamp + 1 days);
        vm.prank(clerk); v.pay(card, address(usdt), 1, "");
        vm.prank(clerk); is_(v.pay(card, address(0), 1 ether, "gas"), Readback.Status.Paid);
        assertEq(acme.balance, 1 ether);
    }

    function test_clerk_signature_needs_no_gas() public {
        uint256 dl = block.timestamp + 60;
        bytes memory head = abi.encode(v.CLERK_PAY(), card, address(usdt), uint256(10e6), keccak256("m"));
        bytes memory s = _sig(head, dl, clerkKey);
        vm.expectRevert(Vault.NotAllowed.selector); v.paySigned(card, address(usdt), 11e6, "m", dl, s);
        uint256 id = v.paySigned(card, address(usdt), 10e6, "m", dl, s);
        vm.expectRevert(Vault.NotAllowed.selector); v.paySigned(card, address(usdt), 10e6, "m", dl, s);
        bytes memory forged = _sig(head, dl, 0xBAD);
        vm.expectRevert(Vault.NotAllowed.selector); v.paySigned(card, address(usdt), 10e6, "m", dl, forged);
        bytes memory back = _sig(abi.encode(v.CLERK_TAKE_BACK(), id), dl, clerkKey);
        v.takeBackSigned(id, dl, back);
        assertEq(usdt.balanceOf(address(v)), 50_000e6);
    }

    function _act(string memory who, bytes32 structHash) internal view returns (bytes memory) { return ml(who, typedV(v, structHash)); }

    function test_only_the_approver_takes_money_out() public {
        uint256 dl = block.timestamp + 60;
        bytes32 h = keccak256(abi.encode(v.WITHDRAW(), address(usdt), acme, uint256(7e6), uint256(0), dl));
        bytes memory good = _act("Boss", h);
        bytes memory bad = _act("Clerk", h);
        vm.expectRevert(Readback.BadSignature.selector); v.withdraw(address(usdt), acme, 7e6, dl, pkOf("Clerk"), bad);
        vm.expectRevert(Readback.BadSignature.selector); v.withdraw(address(usdt), thief, 7e6, dl, pkOf("Boss"), good);
        v.withdraw(address(usdt), acme, 7e6, dl, pkOf("Boss"), good);
        vm.expectRevert(Readback.BadSignature.selector); v.withdraw(address(usdt), acme, 7e6, dl, pkOf("Boss"), good);
        assertEq(usdt.balanceOf(acme), 7e6);
        bytes32 h2 = keccak256(abi.encode(v.WITHDRAW(), address(0), acme, uint256(1 ether), uint256(1), dl));
        v.withdraw(address(0), acme, 1 ether, dl, pkOf("Boss"), _act("Boss", h2));
        assertEq(acme.balance, 1 ether);
    }

    function test_clerks_and_limits() public {
        uint256 dl = block.timestamp + 60;
        v.setClerk(clerk, false, dl, pkOf("Boss"), _act("Boss", keccak256(abi.encode(v.SET_CLERK(), clerk, false, uint256(0), dl))));
        vm.prank(clerk); vm.expectRevert(Vault.NotAllowed.selector); v.pay(card, address(usdt), 1, "");
        v.setClerk(clerk, true, dl, pkOf("Boss"), _act("Boss", keccak256(abi.encode(v.SET_CLERK(), clerk, true, uint256(1), dl))));
        v.setLimits(1, 0, dl, pkOf("Boss"), _act("Boss", keccak256(abi.encode(v.SET_LIMITS(), uint256(1), uint256(0), uint256(2), dl))));
        vm.prank(clerk); vm.expectRevert(Vault.OverLimit.selector); v.pay(card, address(usdt), 2, "");
        vm.warp(dl + 1);
        vm.expectRevert(Vault.Expired.selector); v.setLimits(1, 1, dl, pkOf("Boss"), "");
    }

    function test_start_is_once_and_code_is_locked() public {
        vm.expectRevert(Vault.NotAllowed.selector); v.start("x", thief, 1, 1);
        Vault impl = Vault(payable(rb.vaultCode()));
        vm.expectRevert(Vault.NotAllowed.selector); impl.start("x", thief, 1, 1);
        vm.prank(address(rb)); vm.expectRevert(Vault.NotAllowed.selector); v.start("x", thief, 1, 1);
    }

    function test_vaults_do_not_answer_for_each_other() public {
        Vault w = openVault("Boss2", clerk, 1, 1);
        assertTrue(address(w) != address(v));
        uint256 dl = block.timestamp + 60;
        bytes memory s = _act("Boss", keccak256(abi.encode(v.SET_LIMITS(), uint256(9), uint256(9), uint256(0), dl)));
        vm.expectRevert(Readback.BadSignature.selector); w.setLimits(9, 9, dl, pkOf("Boss"), s);
        vm.prank(thief); vm.expectRevert(Readback.BadSignature.selector); rb.checkApprover(address(v), 0, pkOf("Boss"), ml("Boss", 0));
    }
}
