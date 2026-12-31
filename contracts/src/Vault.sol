// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IReadback {
    struct Auth { uint256 deadline; bytes pk; bytes sig; }
    function pay(uint256 card, address token, uint256 amount, string calldata memo) external payable returns (uint256);
    function refuse(uint256 id, Auth calldata auth) external;
    function feeFor(address token, uint256 amount) external view returns (uint256);
    function epochOf(address payer) external view returns (uint256);
    function checkApprover(address payer, bytes32 digest, bytes calldata pk, bytes calldata sig) external;
}

interface IToken {
    function approve(address to, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
}

/// @title Vault
/// @notice Company money that no ordinary key can send somewhere new. A clerk's key (ECDSA) can only ask Readback to pay a card:
///         an approved card is paid at once, any other payment waits for the call back. Taking money out, adding clerks and changing
///         the daily limits need the approver's ML-DSA-65 key. So a stolen clerk key, or one worked out by a quantum computer,
///         reaches approved suppliers up to the daily limit, and nobody else.
contract Vault {
    bytes32 private constant DOMAIN_TYPE = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 public constant CLERK_PAY = keccak256("ClerkPay(uint256 card,address token,uint256 amount,string memo,uint256 nonce,uint256 deadline)");
    bytes32 public constant CLERK_TAKE_BACK = keccak256("ClerkTakeBack(uint256 payment,uint256 nonce,uint256 deadline)");
    bytes32 public constant WITHDRAW = keccak256("Withdraw(address token,address to,uint256 amount,uint256 nonce,uint256 deadline)");
    bytes32 public constant SET_CLERK = keccak256("SetClerk(address clerk,bool allowed,uint256 nonce,uint256 deadline)");
    bytes32 public constant SET_LIMITS = keccak256("SetLimits(uint256 usdPerDay,uint256 okbPerDay,uint256 nonce,uint256 deadline)");

    IReadback public immutable readback = IReadback(msg.sender); // the contract that made this code
    string public name;
    bool private _started;
    uint256 public nonce;        // approver actions
    mapping(address => uint256) public clerkNonce;

    /// @dev Clerks and limits belong to one approver key. When the paper kit replaces that key they are gone, so nothing a thief
    ///      allowed with a stolen approver phone survives.
    struct Rules { uint256 usdPerDay; uint256 okbPerDay; mapping(address => bool) clerk; }
    mapping(uint256 => Rules) private _rules;                      // epoch => rules
    mapping(bool => mapping(uint256 => uint256)) private _spent;   // is it OKB => UTC day => sent, held payments included

    event ClerkSet(address indexed clerk, bool allowed);
    event LimitsSet(uint256 usdPerDay, uint256 okbPerDay);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);
    event ClerkPaid(address indexed clerk, uint256 indexed payment, address token, uint256 amount);

    error NotAllowed();
    error OverLimit();
    error Expired();
    error Failed();

    receive() external payable {}

    function start(string calldata name_, address clerk, uint256 usdPerDay, uint256 okbPerDay) external {
        if (msg.sender != address(readback) || _started) revert NotAllowed();
        _started = true;
        name = name_;
        Rules storage r = _rules[0];
        if (clerk != address(0)) {
            r.clerk[clerk] = true;
            emit ClerkSet(clerk, true);
        }
        r.usdPerDay = usdPerDay;
        r.okbPerDay = okbPerDay;
        emit LimitsSet(usdPerDay, okbPerDay);
    }

    // ----------------------------------------------------------------- clerk

    function pay(uint256 card, address token, uint256 amount, string calldata memo) external returns (uint256) {
        return _pay(msg.sender, card, token, amount, memo);
    }

    /// @notice The same with a signature, so a clerk needs no gas.
    function paySigned(uint256 card, address token, uint256 amount, string calldata memo, uint256 deadline, bytes calldata sig) external returns (uint256) {
        address clerk = _clerk(sig, deadline, abi.encode(CLERK_PAY, card, token, amount, keccak256(bytes(memo))));
        return _pay(clerk, card, token, amount, memo);
    }

    /// @notice Call a held payment back into the vault.
    function takeBack(uint256 payment) external {
        if (!isClerk(msg.sender)) revert NotAllowed();
        readback.refuse(payment, IReadback.Auth(0, "", ""));
    }

    function takeBackSigned(uint256 payment, uint256 deadline, bytes calldata sig) external {
        _clerk(sig, deadline, abi.encode(CLERK_TAKE_BACK, payment));
        readback.refuse(payment, IReadback.Auth(0, "", ""));
    }

    // -------------------------------------------------------------- approver

    function withdraw(address token, address to, uint256 amount, uint256 deadline, bytes calldata pk, bytes calldata sig) external {
        _approver(keccak256(abi.encode(WITHDRAW, token, to, amount, nonce, deadline)), deadline, pk, sig);
        if (to == address(0)) revert NotAllowed();
        emit Withdrawn(token, to, amount);
        if (token == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert Failed();
        } else {
            _token(token, abi.encodeCall(IToken.transfer, (to, amount)));
        }
    }

    function setClerk(address clerk, bool allowed, uint256 deadline, bytes calldata pk, bytes calldata sig) external {
        _approver(keccak256(abi.encode(SET_CLERK, clerk, allowed, nonce, deadline)), deadline, pk, sig);
        _now().clerk[clerk] = allowed;
        emit ClerkSet(clerk, allowed);
    }

    /// @notice One limit for all dollars together (USDT and USDC, 6 decimals) and one for OKB (18 decimals).
    function setLimits(uint256 usdPerDay, uint256 okbPerDay, uint256 deadline, bytes calldata pk, bytes calldata sig) external {
        _approver(keccak256(abi.encode(SET_LIMITS, usdPerDay, okbPerDay, nonce, deadline)), deadline, pk, sig);
        Rules storage r = _now();
        r.usdPerDay = usdPerDay;
        r.okbPerDay = okbPerDay;
        emit LimitsSet(usdPerDay, okbPerDay);
    }

    // ----------------------------------------------------------------- views

    function domainSeparator() public view returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPE, keccak256("Readback Vault"), keccak256("1"), block.chainid, address(this)));
    }

    function isClerk(address who) public view returns (bool) { return _now().clerk[who]; }

    function limits() external view returns (uint256 usdPerDay, uint256 okbPerDay) { return (_now().usdPerDay, _now().okbPerDay); }

    function leftToday() external view returns (uint256 usd, uint256 okb) {
        Rules storage r = _now();
        uint256 day = block.timestamp / 1 days;
        (uint256 u, uint256 o) = (_spent[false][day], _spent[true][day]);
        return (r.usdPerDay > u ? r.usdPerDay - u : 0, r.okbPerDay > o ? r.okbPerDay - o : 0);
    }

    // ------------------------------------------------------------- internals

    function _now() private view returns (Rules storage) { return _rules[readback.epochOf(address(this))]; }

    function _pay(address clerk, uint256 card, address token, uint256 amount, string calldata memo) internal returns (uint256 id) {
        Rules storage rules = _now();
        if (!rules.clerk[clerk]) revert NotAllowed();
        bool okb = token == address(0);
        uint256 day = block.timestamp / 1 days;
        uint256 total = _spent[okb][day] + amount;
        if (total > (okb ? rules.okbPerDay : rules.usdPerDay)) revert OverLimit();
        _spent[okb][day] = total;
        if (okb) {
            id = readback.pay{value: amount}(card, token, amount, memo);
        } else {
            _token(token, abi.encodeCall(IToken.approve, (address(readback), amount + readback.feeFor(token, amount))));
            id = readback.pay(card, token, amount, memo);
        }
        emit ClerkPaid(clerk, id, token, amount);
    }

    /// @dev Tries the signer's own next nonce, so two clerks never block each other.
    function _clerk(bytes calldata sig, uint256 deadline, bytes memory head) internal returns (address clerk) {
        if (block.timestamp > deadline) revert Expired();
        if (sig.length != 85) revert NotAllowed(); // clerk address (20) + r (32) + s (32) + v (1)
        clerk = address(bytes20(sig[0:20]));
        if (!isClerk(clerk)) revert NotAllowed();
        bytes32 digest = _typed(keccak256(abi.encodePacked(head, clerkNonce[clerk]++, deadline)));
        address signer = ecrecover(digest, uint8(sig[84]), bytes32(sig[20:52]), bytes32(sig[52:84]));
        if (signer == address(0) || signer != clerk) revert NotAllowed();
    }

    function _approver(bytes32 structHash, uint256 deadline, bytes calldata pk, bytes calldata sig) internal {
        if (block.timestamp > deadline) revert Expired();
        nonce++;
        readback.checkApprover(address(this), _typed(structHash), pk, sig);
    }

    function _typed(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked(hex"1901", domainSeparator(), structHash));
    }

    function _token(address token, bytes memory data) internal {
        (bool ok, bytes memory out) = token.call(data);
        if (!ok || (out.length != 0 && !abi.decode(out, (bool)))) revert Failed();
    }
}
