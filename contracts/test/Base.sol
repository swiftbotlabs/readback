// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Readback} from "../src/Readback.sol";
import {Vault} from "../src/Vault.sol";

/// Stand-ins for the two precompiles, etched at their real addresses. They keep the real input layouts and lengths. A "signature"
/// here is keccak256(public key, digest) followed by padding, so it is tied to one key and one digest like a real one.
/// The real precompiles are exercised by scripts/mainnet-dry-run.mjs, which runs the whole flow inside X Layer mainnet's own EVM.
contract FakeMlDsa {
    fallback(bytes calldata d) external returns (bytes memory) {
        if (d.length != 1952 + 3309 + 32) return abi.encode(uint256(0));
        bytes32 want = keccak256(abi.encodePacked("ml", d[0:1952], d[5261:5293]));
        return abi.encode(uint256(bytes32(d[1952:1984]) == want ? 1 : 0));
    }
}

contract FakeSlhDsa {
    fallback(bytes calldata d) external returns (bytes memory) {
        if (d.length != 32 + 32 + 7856) return abi.encode(uint256(0));
        bytes32 want = keccak256(abi.encodePacked("slh", d[0:32], d[32:64]));
        return abi.encode(uint256(bytes32(d[64:96]) == want ? 1 : 0));
    }
}

contract Dollar {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => mapping(bytes32 => bool)) public used;
    bytes32 public constant TYPE = keccak256("ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)");

    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function approve(address s, uint256 a) external returns (bool) { allowance[msg.sender][s] = a; return true; }
    function transfer(address to, uint256 a) external returns (bool) { balanceOf[msg.sender] -= a; balanceOf[to] += a; return true; }
    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        allowance[f][msg.sender] -= a; balanceOf[f] -= a; balanceOf[to] += a; return true;
    }
    function digest(address from, address to, uint256 value, uint256 a, uint256 b, bytes32 n) public view returns (bytes32) {
        return keccak256(abi.encode(TYPE, address(this), from, to, value, a, b, n));
    }
    function receiveWithAuthorization(address from, address to, uint256 value, uint256 a, uint256 b, bytes32 n, uint8 v, bytes32 r, bytes32 s) external {
        require(to == msg.sender && block.timestamp > a && block.timestamp < b && !used[from][n], "auth");
        require(ecrecover(digest(from, to, value, a, b, n), v, r, s) == from, "sig");
        used[from][n] = true; balanceOf[from] -= value; balanceOf[to] += value;
    }
}

abstract contract Base is Test {
    Readback rb;
    Dollar usdt;
    Dollar usdc;
    address feeTo = makeAddr("feeTo");
    address okb = address(0);
    bytes32 constant NO_RECOVERY = 0;

    function setUp() public virtual {
        vm.warp(1_767_200_000);
        vm.etch(0x786C617965720000000000000000000000000100, type(FakeMlDsa).runtimeCode);
        vm.etch(0x786C617965720000000000000000000000000101, type(FakeSlhDsa).runtimeCode);
        usdt = new Dollar();
        usdc = new Dollar();
        rb = new Readback(feeTo, address(usdt), address(usdc));
    }

    // ------------------------------------------------------------ signing

    function pkOf(string memory who) internal pure returns (bytes memory pk) {
        pk = new bytes(1952);
        bytes32 h = keccak256(bytes(who));
        assembly { mstore(add(pk, 32), h) }
    }
    function keyOf(string memory who) internal pure returns (bytes32) { return keccak256(pkOf(who)); }
    function paperOf(string memory who) internal pure returns (bytes32) { return keccak256(abi.encodePacked("paper", who)); }

    function ml(string memory who, bytes32 digest) internal pure returns (bytes memory sig) {
        sig = new bytes(3309);
        bytes32 h = keccak256(abi.encodePacked("ml", pkOf(who), digest));
        assembly { mstore(add(sig, 32), h) }
    }
    function slh(string memory who, bytes32 digest) internal pure returns (bytes memory sig) {
        sig = new bytes(7856);
        bytes32 h = keccak256(abi.encodePacked("slh", paperOf(who), digest));
        assembly { mstore(add(sig, 32), h) }
    }
    function typed(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked(hex"1901", rb.domainSeparator(), structHash));
    }
    function typedV(Vault v, bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked(hex"1901", v.domainSeparator(), structHash));
    }
    function ecdsa(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    // ------------------------------------------------------------ actions

    function open(string memory who, address wallet) internal returns (uint256) {
        bytes32 h = keccak256(abi.encode(rb.OPEN_CARD(), keccak256(bytes(who)), wallet, keyOf(who), paperOf(who)));
        return rb.openCard(who, wallet, paperOf(who), pkOf(who), ml(who, typed(h)));
    }
    function moveWallet(string memory signer, uint256 card, address to) internal {
        uint256 dl = block.timestamp + 1 hours;
        bytes32 h = keccak256(abi.encode(rb.CHANGE_WALLET(), card, to, uint256(rb.cardInfo(card).nonce), dl));
        rb.changeWallet(card, to, dl, pkOf(signer), ml(signer, typed(h)));
    }
    function nonceOf(address payer) internal view returns (uint256 n) { (,, n,) = rb.books(payer); }
    function approveHash(address payer, uint256 card, uint256 version, uint256 dl) internal view returns (bytes32) {
        Readback.Card memory c = rb.cardInfo(card);
        return typed(keccak256(abi.encode(rb.APPROVE(), payer, card, keccak256(bytes(c.name)), c.wallet, version, nonceOf(payer), dl)));
    }
    function pqAuth(string memory signer, bytes32 digest, uint256 dl) internal pure returns (Readback.Auth memory) {
        return Readback.Auth(dl, pkOf(signer), ml(signer, digest));
    }
    function none() internal pure returns (Readback.Auth memory) { return Readback.Auth(0, "", ""); }
    function one(uint256 x) internal pure returns (uint256[] memory a) { a = new uint256[](1); a[0] = x; }

    function recoverCard(string memory paper, uint256 card, string memory newKey) internal {
        bytes32 h = typed(keccak256(abi.encode(rb.RECOVER_CARD(), card, keyOf(newKey), uint256(rb.cardInfo(card).nonce))));
        rb.recoverCard(card, pkOf(newKey), ml(newKey, h), slh(paper, h));
    }
    function recoverBook(string memory paper, address payer, string memory newKey) internal {
        bytes32 h = typed(keccak256(abi.encode(rb.RECOVER_BOOK(), payer, keyOf(newKey), nonceOf(payer))));
        rb.recoverApprover(payer, pkOf(newKey), ml(newKey, h), slh(paper, h));
    }

    function openVault(string memory approver, address clerk, uint256 usd, uint256 okbLimit) internal returns (Vault) {
        bytes32 h = keccak256(abi.encode(rb.OPEN_VAULT(), keccak256("Globex"), keyOf(approver), paperOf(approver), clerk, usd, okbLimit));
        return Vault(payable(rb.openVault("Globex", paperOf(approver), clerk, usd, okbLimit, pkOf(approver), ml(approver, typed(h)))));
    }
    function approveBy(string memory approver, address payer, uint256 card, uint256[] memory ids) internal {
        uint256 v = rb.cardInfo(card).version;
        uint256 dl = block.timestamp + 1 hours;
        rb.approvePayee(payer, card, v, pqAuth(approver, approveHash(payer, card, v, dl), dl), ids);
    }
    function status(uint256 id) internal view returns (Readback.Status) { return rb.paymentInfo(id).status; }
    function is_(uint256 id, Readback.Status s) internal view { assertEq(uint8(status(id)), uint8(s)); }
}
