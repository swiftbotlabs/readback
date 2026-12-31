// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base} from "./Base.sol";
import {Readback} from "../src/Readback.sol";
import {Vault} from "../src/Vault.sol";

/// Random calls by payers, a clerk, card holders, an approver and a thief. The handler keeps its own record of who was approved.
contract Handler is Base {
    address[3] payers;
    string[3] names = ["Acme", "Bolt", "Cog"];
    uint256[3] cards;
    Vault v;
    address clerk = makeAddr("clerk");
    mapping(address => mapping(uint256 => mapping(uint256 => uint256))) ghost; // payer, epoch, card => version
    mapping(address => uint256) epoch; string[3] bosses; uint256[3] cardKeys; uint256 keys;
    function ghostApproved(address who, uint256 card) internal view returns (uint256) { return ghost[who][epoch[who]][card]; }
    function cardSigner(uint256 i) internal view returns (string memory) { return cardKeys[i] == 0 ? names[i] : string.concat("card", vm.toString(cardKeys[i])); }
    uint256 public violations;
    uint256 public held; uint256 public paid; uint256 public returned; uint256 public changes;
    uint256 wallets;

    constructor() {
        setUp();
        for (uint256 i; i < 3; i++) cards[i] = open(names[i], makeAddr(names[i]));
        v = openVault("Boss", clerk, type(uint128).max, type(uint128).max); bosses[2] = "Boss";
        payers[0] = makeAddr("p0"); payers[1] = makeAddr("p1"); payers[2] = address(v);
        for (uint256 i; i < 3; i++) { usdt.mint(payers[i], 1e15); vm.deal(payers[i], 1e24); }
        for (uint256 i; i < 2; i++) { vm.prank(payers[i]); usdt.approve(address(rb), type(uint256).max); }
    }
    function core() external view returns (Readback) { return rb; }
    function dollars(address a) external view returns (uint256) { return usdt.balanceOf(a); }

    function pay(uint8 p, uint8 c, uint64 amount, bool coin) external {
        address who = payers[p % 3]; uint256 card = cards[c % 3]; uint256 a = uint256(amount) % 1e12 + 1;
        uint256 id;
        if (who == address(v)) { vm.prank(clerk); id = v.pay(card, coin ? okb : address(usdt), a, ""); }
        else if (coin) { vm.prank(who); id = rb.pay{value: a}(card, okb, a, ""); }
        else { vm.prank(who); id = rb.pay(card, address(usdt), a, ""); }
        bool known = ghostApproved(who, card) == rb.cardInfo(card).version;
        if ((status(id) == Readback.Status.Paid) != known) violations++;
        known ? paid++ : held++;
    }
    function approve(uint8 p, uint8 c) external {
        address who = payers[p % 3]; uint256 card = cards[c % 3]; uint256 ver = rb.cardInfo(card).version;
        if (bytes(bosses[p % 3]).length != 0) approveBy(bosses[p % 3], who, card, new uint256[](0));
        else { vm.prank(who); rb.approvePayee(who, card, ver, none(), new uint256[](0)); }
        ghost[who][epoch[who]][card] = ver;
    }
    function revoke(uint8 p, uint8 c) external {
        address who = payers[p % 3]; vm.prank(who); rb.revokePayee(who, cards[c % 3], none()); ghost[who][epoch[who]][cards[c % 3]] = 0;
    }
    function change(uint8 c) external { moveWallet(cardSigner(c % 3), cards[c % 3], address(uint160(0x10000 + ++wallets))); changes++; }
    /// A lost phone, or a first approver: whatever was approved before must be gone.
    function newApprover(uint8 p) external {
        uint256 i = p % 3; address who = payers[i]; string memory fresh = string.concat("boss", vm.toString(++keys));
        if (bytes(bosses[i]).length == 0) { vm.prank(who); rb.setApprover(who, keyOf(fresh), paperOf("kit"), none()); }
        else if (i == 2) recoverBook("Boss", who, fresh);
        else recoverBook("kit", who, fresh);
        bosses[i] = fresh; epoch[who]++;
        if (i == 2) { uint256 dl = block.timestamp + 60;
            uint256 n = v.nonce(); v.setClerk(clerk, true, dl, pkOf(fresh), ml(fresh, typedV(v, keccak256(abi.encode(v.SET_CLERK(), clerk, true, n, dl)))));
            v.setLimits(1e30, 1e30, dl, pkOf(fresh), ml(fresh, typedV(v, keccak256(abi.encode(v.SET_LIMITS(), uint256(1e30), uint256(1e30), n + 1, dl))))); }
    }
    function lostCardPhone(uint8 c) external { uint256 i = c % 3; cardKeys[i] = ++keys; recoverCard(names[i], cards[i], cardSigner(i)); changes++; }
    function release(uint256 seed) external {
        uint256 n = rb.paymentCount(); if (n == 0) return; uint256 id = seed % n + 1;
        Readback.Payment memory x = rb.paymentInfo(id);
        bool may = x.status == Readback.Status.Held && x.version == rb.cardInfo(x.card).version && ghostApproved(x.payer, x.card) == x.version;
        try rb.release(id) { if (!may) violations++; paid++; } catch { if (may) violations++; }
    }
    function refuse(uint256 seed, bool stranger) external {
        uint256 n = rb.paymentCount(); if (n == 0) return; uint256 id = seed % n + 1;
        Readback.Payment memory x = rb.paymentInfo(id);
        vm.prank(stranger ? address(0xBAD) : x.payer);
        try rb.refuse(id, none()) { if (stranger || x.status != Readback.Status.Held) violations++; returned++; } catch {}
    }
    function later(uint16 s, uint256 seed) external {
        vm.warp(block.timestamp + uint256(s) * 10); vm.roll(block.number + 1);
        uint256 n = rb.paymentCount(); if (n == 0) return; uint256 id = seed % n + 1;
        Readback.Payment memory x = rb.paymentInfo(id);
        try rb.sweepBack(id) { if (block.timestamp < x.madeAt + 7 days) violations++; returned++; } catch {}
    }
}

contract InvariantTest is Base {
    Handler h;
    function setUp() public override { h = new Handler(); targetContract(address(h));
        bytes4[] memory s = new bytes4[](9);
        s[0] = Handler.pay.selector; s[1] = Handler.approve.selector; s[2] = Handler.revoke.selector; s[3] = Handler.change.selector;
        s[4] = Handler.release.selector; s[5] = Handler.refuse.selector; s[6] = Handler.later.selector; s[7] = Handler.newApprover.selector; s[8] = Handler.lostCardPhone.selector;
        targetSelector(FuzzSelector(address(h), s)); }

    /// The contract holds exactly the money of the held payments, never less, never more.
    function invariant_holds_exactly_what_it_owes() public view {
        Readback r = h.core(); uint256 owed; uint256 coins; uint256 n = r.paymentCount();
        for (uint256 i = 1; i <= n; i++) { Readback.Payment memory p = r.paymentInfo(i); if (p.status == Readback.Status.Held) { if (p.token == address(0)) coins += p.amount; else owed += uint256(p.amount) + p.fee; } }
        assertEq(h.dollars(address(r)), owed); assertEq(address(r).balance, coins);
    }
    /// Money left only for a payee version the payer had approved, and came back only to the payer.
    function invariant_rule_never_broken() public view { assertEq(h.violations(), 0); }
}
