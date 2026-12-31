// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PostQuantum} from "./PostQuantum.sol";
import {Vault} from "./Vault.sol";

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

interface IERC3009 {
    function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s) external;
}

interface IERC1271 {
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4);
}

/// @title Readback
/// @notice Payments that wait until the payee has been called back.
///
///         A payee opens a CARD: a name, a payout wallet and a post-quantum key. Only that key can change the wallet.
///         The first payment from a payer to a card, and the first one after the card's wallet changed, is HELD here.
///         The payer's page and the payee's page then show the same three words, made from this payment and a later block hash.
///         The payer calls the payee on a number they already had. Same words: the payer (or the payer's approver) signs once,
///         the money goes out, and later payments to that wallet are instant. Otherwise the money goes back.
///
///         There is no owner, no upgrade and no pause. Nobody but the payer or the payee can ever receive a payment made here.
contract Readback {
    // ------------------------------------------------------------------ types

    struct Card {
        address wallet;     // where the money goes
        uint64 version;     // 1 at opening, +1 with every wallet change or key recovery
        uint32 nonce;       // signatures used so far
        uint64 openedAt;
        uint64 changedAt;
        bytes32 key;        // keccak256 of the ML-DSA-65 public key
        bytes32 recovery;   // SLH-DSA-SHA2-128s public key of the paper kit (0 = none)
        string name;        // what the payee calls itself; proves nothing until somebody has called
    }

    /// @notice A payer's rule book. With an approver key, only that post-quantum key can approve a payee for this payer.
    struct Book {
        bytes32 key;
        bytes32 recovery;
        uint64 nonce;
        uint64 epoch;       // +1 whenever the approver key changes: everything the old key had allowed ends with it
    }

    enum Status { None, Held, Paid, Returned }

    struct Payment {
        address payer;
        uint64 card;
        Status status;
        address token;      // address(0) = OKB
        uint64 madeAt;
        address wallet;     // the card's wallet when the payment was made
        uint64 madeBlock;
        uint128 amount;     // what the payee gets, in full
        uint128 fee;        // on top, paid by the payer; goes back with a returned payment
        uint64 version;     // the card's version when the payment was made
        uint64 closedAt;
        uint64 first;       // the first held payment from this payer to this version of the card ...
        uint64 firstBlock;  // ... whose block + 1 gives the three words: one pair of people, one set of words
        string memo;
    }

    /// @notice Who signs for a payer. `pk` empty: the payer's own wallet (ECDSA or ERC-1271). Otherwise ML-DSA-65.
    struct Auth {
        uint256 deadline;
        bytes pk;
        bytes sig;
    }

    // ------------------------------------------------------------- constants

    /// @notice A held payment that nobody approved goes back to the payer after this time; anyone may trigger it.
    uint256 public constant HOLD_LIMIT = 7 days;
    uint256 public constant FEE_BPS = 10; // 0.1%

    bytes32 private constant DOMAIN_TYPE = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 public constant OPEN_CARD = keccak256("OpenCard(string name,address wallet,bytes32 key,bytes32 recovery)");
    bytes32 public constant CHANGE_WALLET = keccak256("ChangeWallet(uint256 card,address wallet,uint256 nonce,uint256 deadline)");
    bytes32 public constant RECOVER_CARD = keccak256("RecoverCard(uint256 card,bytes32 newKey,uint256 nonce)");
    bytes32 public constant APPROVE = keccak256("ApprovePayee(address payer,uint256 card,string name,address wallet,uint256 version,uint256 nonce,uint256 deadline)");
    bytes32 public constant REVOKE = keccak256("RevokePayee(address payer,uint256 card,uint256 nonce,uint256 deadline)");
    bytes32 public constant REFUSE = keccak256("RefusePayment(address payer,uint256 payment,uint256 deadline)");
    bytes32 public constant SET_APPROVER = keccak256("SetApprover(address payer,bytes32 key,bytes32 recovery,uint256 nonce,uint256 deadline)");
    bytes32 public constant RECOVER_BOOK = keccak256("RecoverApprover(address payer,bytes32 newKey,uint256 nonce)");
    bytes32 public constant OPEN_VAULT = keccak256("OpenVault(string name,bytes32 key,bytes32 recovery,address clerk,uint256 usdLimit,uint256 okbLimit)");
    bytes32 public constant PAY_INTENT = keccak256("PayIntent(uint256 card,address wallet,bytes32 memo,bytes32 salt)");

    // ----------------------------------------------------------------- state

    bytes32 public immutable domainSeparator;
    address public immutable feeTo;
    address public immutable vaultCode;
    address public immutable usdt0;
    address public immutable usdc;

    Card[] internal _cards;       // id = index + 1
    Payment[] internal _payments; // id = index + 1
    mapping(address => Book) public books;
    /// @dev payer => epoch => card => the card version the payer approved
    mapping(address => mapping(uint256 => mapping(uint256 => uint256))) internal _approved;
    /// @dev payer => card => version => the first held payment
    mapping(address => mapping(uint256 => mapping(uint256 => uint256))) internal _first;
    /// @notice Fees that could not be delivered (a frozen fee wallet must never stop a payee). Anyone may send them on.
    mapping(address => uint256) public feesWaiting;
    mapping(bytes32 => uint256) public cardOfKey;
    mapping(bytes32 => address) public vaultOfKey;
    /// @notice The first vault opened with this clerk: how the clerk's page finds the vault its approver just opened.
    mapping(address => address) public vaultOfClerk;
    mapping(uint256 => uint256[]) internal _byCard;
    mapping(address => uint256[]) internal _byPayer;
    address[] public vaults;

    /// @notice Signatures this contract has had checked by X Layer's own precompiles.
    uint256 public postQuantumChecks;
    uint256 private _lock = 1;

    // ---------------------------------------------------------------- events

    event CardOpened(uint256 indexed card, address indexed wallet, bytes32 key, bytes32 recovery, string name);
    event WalletChanged(uint256 indexed card, address indexed from, address indexed to, uint256 version);
    event CardRecovered(uint256 indexed card, bytes32 newKey, uint256 version);
    event Held(uint256 indexed payment, address indexed payer, uint256 indexed card, address token, uint256 amount, string memo);
    event Paid(uint256 indexed payment, address indexed payer, uint256 indexed card, address wallet, address token, uint256 amount, uint256 fee);
    event Returned(uint256 indexed payment, address indexed payer, uint256 indexed card, address token, uint256 amount);
    event PayeeApproved(address indexed payer, uint256 indexed card, uint256 version, bool postQuantum);
    event PayeeRevoked(address indexed payer, uint256 indexed card);
    event ApproverSet(address indexed payer, bytes32 key, bytes32 recovery);
    event VaultOpened(address indexed vault, address indexed clerk, bytes32 key, string name);

    error BadSignature();
    error BadInput();
    error KeyInUse();
    error Expired();
    error NotHeld();
    error NotApproved();
    error TokenNotListed();
    error WrongValue();
    error TransferFailed();
    error Reentered();

    modifier once() {
        if (_lock != 1) revert Reentered();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(address feeTo_, address usdt0_, address usdc_) {
        if (feeTo_ == address(0) || usdt0_ == address(0) || usdc_ == address(0)) revert BadInput();
        feeTo = feeTo_;
        usdt0 = usdt0_;
        usdc = usdc_;
        domainSeparator = keccak256(abi.encode(DOMAIN_TYPE, keccak256("Readback"), keccak256("1"), block.chainid, address(this)));
        vaultCode = address(new Vault());
    }

    // ----------------------------------------------------------------- cards

    /// @notice Open a card. The key signs, so nobody can open a card with a key they do not hold. Anyone may send it.
    function openCard(string calldata name, address wallet, bytes32 recovery, bytes calldata pk, bytes calldata sig) external returns (uint256 id) {
        _checkName(name);
        _checkWallet(wallet);
        bytes32 key = keccak256(pk);
        if (cardOfKey[key] != 0) revert KeyInUse();
        _ml(_typed(keccak256(abi.encode(OPEN_CARD, keccak256(bytes(name)), wallet, key, recovery))), pk, sig);
        _cards.push(Card(wallet, 1, 0, uint64(block.timestamp), uint64(block.timestamp), key, recovery, name));
        id = _cards.length;
        cardOfKey[key] = id;
        emit CardOpened(id, wallet, key, recovery, name);
    }

    /// @notice Move the payouts to another wallet. Only the card's post-quantum key can; the wallet's own key cannot.
    ///         Every payer has to call back again before the next payment goes out.
    function changeWallet(uint256 card, address wallet, uint256 deadline, bytes calldata pk, bytes calldata sig) external {
        Card storage c = _card(card);
        _checkWallet(wallet);
        if (block.timestamp > deadline) revert Expired();
        if (keccak256(pk) != c.key || wallet == c.wallet) revert BadInput();
        _ml(_typed(keccak256(abi.encode(CHANGE_WALLET, card, wallet, c.nonce, deadline))), pk, sig);
        emit WalletChanged(card, c.wallet, wallet, ++c.version);
        c.wallet = wallet;
        c.nonce++;
        c.changedAt = uint64(block.timestamp);
    }

    /// @notice The phone is lost: the paper kit (SLH-DSA) puts a new key on the card. Counts as a change for every payer.
    ///         The new key signs too, so nobody can put a key on their card that belongs to somebody else.
    function recoverCard(uint256 card, bytes calldata newPk, bytes calldata newKeySig, bytes calldata paperSig) external {
        Card storage c = _card(card);
        bytes32 newKey = keccak256(newPk);
        if (cardOfKey[newKey] != 0) revert KeyInUse();
        bytes32 digest = _typed(keccak256(abi.encode(RECOVER_CARD, card, newKey, c.nonce)));
        _slh(digest, c.recovery, paperSig);
        _ml(digest, newPk, newKeySig);
        c.key = newKey;
        cardOfKey[newKey] = card;
        c.nonce++;
        c.changedAt = uint64(block.timestamp);
        emit CardRecovered(card, newKey, ++c.version);
    }

    // --------------------------------------------------------------- payers

    /// @notice Give a payer an approver: from then on only that ML-DSA-65 key can approve payees for it, not the wallet's key.
    ///         The first time the payer's wallet decides; afterwards only the present approver can hand over.
    function setApprover(address payer, bytes32 key, bytes32 recovery, Auth calldata auth) external {
        Book storage b = books[payer];
        if (key == 0) revert BadInput();
        _authorize(payer, b, keccak256(abi.encode(SET_APPROVER, payer, key, recovery, b.nonce, auth.deadline)), auth);
        b.nonce++;
        b.epoch++;
        b.key = key;
        b.recovery = recovery;
        emit ApproverSet(payer, key, recovery);
    }

    /// @notice The approver's phone is lost or stolen: the paper kit puts a new approver key in place. Approved payees, and a vault's
    ///         clerks and limits, end with the old key and have to be given again.
    function recoverApprover(address payer, bytes calldata newPk, bytes calldata newKeySig, bytes calldata paperSig) external {
        Book storage b = books[payer];
        bytes32 newKey = keccak256(newPk);
        bytes32 digest = _typed(keccak256(abi.encode(RECOVER_BOOK, payer, newKey, b.nonce)));
        _slh(digest, b.recovery, paperSig);
        _ml(digest, newPk, newKeySig);
        b.nonce++;
        b.epoch++;
        b.key = newKey;
        emit ApproverSet(payer, newKey, b.recovery);
    }

    /// @notice "I called, they read back the same three words." Approves this wallet version of the card for this payer and
    ///         lets the listed held payments go. The signed text names the payee and the wallet, so the signer sees both.
    function approvePayee(address payer, uint256 card, uint256 version, Auth calldata auth, uint256[] calldata release_) external once {
        Card storage c = _card(card);
        if (c.version != version) revert NotApproved();
        Book storage b = books[payer];
        _authorize(payer, b, keccak256(abi.encode(APPROVE, payer, card, keccak256(bytes(c.name)), c.wallet, version, b.nonce, auth.deadline)), auth);
        b.nonce++;
        _approved[payer][b.epoch][card] = version;
        emit PayeeApproved(payer, card, version, b.key != 0);
        for (uint256 i; i < release_.length; i++) {
            Payment storage p = _payment(release_[i]);
            if (p.payer != payer || p.card != card) revert BadInput();
            _release(release_[i], p);
        }
    }

    function revokePayee(address payer, uint256 card, Auth calldata auth) external {
        Book storage b = books[payer];
        // The payer's own address may always withdraw trust. With an approver in place that leaves the approver's nonce alone, so a
        // stolen wallet key cannot void the signatures of the approver.
        if (msg.sender != payer) _authorize(payer, b, keccak256(abi.encode(REVOKE, payer, card, b.nonce, auth.deadline)), auth);
        if (msg.sender != payer || b.key == 0) b.nonce++;
        _approved[payer][b.epoch][card] = 0;
        emit PayeeRevoked(payer, card);
    }

    // -------------------------------------------------------------- payments

    /// @notice Pay a card from your own wallet or contract. Tokens need an allowance for amount + fee. OKB: send the amount.
    function pay(uint256 card, address token, uint256 amount, string calldata memo) external payable once returns (uint256 id) {
        uint256 fee = feeFor(token, amount);
        if (token == address(0)) {
            if (msg.value != amount) revert WrongValue();
        } else {
            if (msg.value != 0) revert WrongValue();
            _token(token, abi.encodeCall(IERC20.transferFrom, (msg.sender, address(this), amount + fee)));
        }
        return _pay(msg.sender, card, token, amount, fee, memo);
    }

    /// @notice Pay with one signature and no gas: an EIP-3009 authorisation for USDT0 or USDC, sent by anyone.
    ///         The authorisation's nonce commits to the card, its wallet and the memo, so the sender cannot redirect it.
    function payWithAuthorization(address payer, uint256 card, address token, uint256 amount, string calldata memo, bytes32 salt, uint256 validBefore, uint8 v, bytes32 r, bytes32 s)
        external once returns (uint256 id)
    {
        if (token == address(0)) revert TokenNotListed();
        uint256 fee = feeFor(token, amount);
        IERC3009(token).receiveWithAuthorization(payer, address(this), amount + fee, 0, validBefore, payNonce(card, _card(card).wallet, memo, salt), v, r, s);
        return _pay(payer, card, token, amount, fee, memo);
    }

    /// @notice Let a held payment go once its card is approved. Anyone may send it.
    function release(uint256 id) external once {
        _release(id, _payment(id));
    }

    /// @notice "They did not know the words." The payment goes back to the payer. The payer may always do this; so may the
    ///         payer's approver, by signature.
    function refuse(uint256 id, Auth calldata auth) external once {
        Payment storage p = _payment(id);
        if (msg.sender != p.payer) _authorize(p.payer, books[p.payer], keccak256(abi.encode(REFUSE, p.payer, id, auth.deadline)), auth);
        _return(id, p, p.payer);
    }

    /// @notice For a payer that is a contract and cannot take OKB back: the payer itself names another address.
    function refuseTo(uint256 id, address to) external once {
        Payment storage p = _payment(id);
        if (msg.sender != p.payer) revert BadSignature();
        if (to == address(0) || to == address(this)) revert BadInput();
        _return(id, p, to);
    }

    /// @notice After HOLD_LIMIT anyone can send a held payment back to its payer.
    function sweepBack(uint256 id) external once {
        Payment storage p = _payment(id);
        if (block.timestamp < p.madeAt + HOLD_LIMIT) revert NotHeld();
        _return(id, p, p.payer);
    }

    /// @notice Send waiting fees on to the fee wallet.
    function sendFees(address token) external once {
        uint256 amount = feesWaiting[token];
        feesWaiting[token] = 0;
        _send(token, feeTo, amount);
    }

    // ---------------------------------------------------------------- vaults

    /// @notice Open a company vault. Its ordinary keys (clerks) can pay approved payees within a daily limit; everything else
    ///         needs the approver's ML-DSA-65 key. The approver signs the opening; anyone may send it.
    function openVault(string calldata name, bytes32 recovery, address clerk, uint256 usdLimit, uint256 okbLimit, bytes calldata pk, bytes calldata sig)
        external returns (address vault)
    {
        _checkName(name);
        bytes32 key = keccak256(pk);
        if (vaultOfKey[key] != address(0)) revert KeyInUse();
        _ml(_typed(keccak256(abi.encode(OPEN_VAULT, keccak256(bytes(name)), key, recovery, clerk, usdLimit, okbLimit))), pk, sig);
        // EIP-1167 minimal proxy; its address depends on the approver's key only, so it can be shown before it exists
        bytes memory proxy = abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", vaultCode, hex"5af43d82803e903d91602b57fd5bf3");
        assembly ("memory-safe") {
            vault := create2(0, add(proxy, 0x20), mload(proxy), key)
        }
        if (vault == address(0)) revert BadInput();
        vaultOfKey[key] = vault;
        if (vaultOfClerk[clerk] == address(0)) vaultOfClerk[clerk] = vault;
        vaults.push(vault);
        books[vault] = Book(key, recovery, 0, 0);
        Vault(payable(vault)).start(name, clerk, usdLimit, okbLimit);
        emit VaultOpened(vault, clerk, key, name);
        emit ApproverSet(vault, key, recovery);
    }

    /// @notice Used by vaults: is this a signature of `payer`'s approver? Reverts if not.
    function checkApprover(address payer, bytes32 digest, bytes calldata pk, bytes calldata sig) external {
        if (msg.sender != payer || books[payer].key == 0 || keccak256(pk) != books[payer].key) revert BadSignature();
        _ml(digest, pk, sig);
    }

    // ----------------------------------------------------------------- views

    /// @notice The version of the card this payer has approved, 0 if none. Compare it with the card's present version.
    function approved(address payer, uint256 card) public view returns (uint256) { return _approved[payer][books[payer].epoch][card]; }
    function epochOf(address payer) external view returns (uint256) { return books[payer].epoch; }
    function cardCount() external view returns (uint256) { return _cards.length; }
    function paymentCount() external view returns (uint256) { return _payments.length; }
    function vaultCount() external view returns (uint256) { return vaults.length; }
    function cardInfo(uint256 id) external view returns (Card memory) { return _card(id); }
    function paymentInfo(uint256 id) external view returns (Payment memory) { return _payment(id); }
    function countForCard(uint256 card) external view returns (uint256) { return _byCard[card].length; }
    function countForPayer(address payer) external view returns (uint256) { return _byPayer[payer].length; }

    /// @notice The newest payments first: `skip` and `max` page through them.
    function paymentsForCard(uint256 card, uint256 skip, uint256 max) external view returns (uint256[] memory ids, Payment[] memory list) {
        return _page(_byCard[card], skip, max);
    }

    function paymentsForPayer(address payer, uint256 skip, uint256 max) external view returns (uint256[] memory ids, Payment[] memory list) {
        return _page(_byPayer[payer], skip, max);
    }

    /// @notice 0.1% on top, at most 1 dollar. OKB payments are free. Reverts for a token that is not listed.
    function feeFor(address token, uint256 amount) public view returns (uint256) {
        if (token == address(0)) return 0;
        if (token != usdt0 && token != usdc) revert TokenNotListed();
        uint256 fee = amount * FEE_BPS / 10_000;
        return fee > 1e6 ? 1e6 : fee;
    }

    function payNonce(uint256 card, address wallet, string calldata memo, bytes32 salt) public view returns (bytes32) {
        return _typed(keccak256(abi.encode(PAY_INTENT, card, wallet, keccak256(bytes(memo)), salt)));
    }

    /// @notice The bytes the three words are made from. `laterBlockHash` is the hash of block firstBlock + 1.
    ///         They belong to a payer and a card version, not to one payment, so making more payments never gives new words to try.
    function wordSeed(uint256 id, bytes32 laterBlockHash) external view returns (bytes32) {
        Payment storage p = _payment(id);
        return keccak256(abi.encode("readback/words/1", block.chainid, address(this), uint256(p.first), uint256(p.card), uint256(p.version), p.wallet, p.payer, laterBlockHash));
    }

    // -------------------------------------------------------------- internals

    function _pay(address payer, uint256 card, address token, uint256 amount, uint256 fee, string calldata memo) internal returns (uint256 id) {
        Card storage c = _card(card);
        if (amount == 0 || amount > type(uint128).max || bytes(memo).length > 80) revert BadInput();
        _plain(bytes(memo));
        bool known = approved(payer, card) == c.version;
        _payments.push();
        id = _payments.length;
        Payment storage p = _payments[id - 1];
        p.payer = payer;
        p.card = uint64(card);
        p.status = Status.Held;
        p.token = token;
        p.madeAt = uint64(block.timestamp);
        p.wallet = c.wallet;
        p.madeBlock = uint64(block.number);
        p.amount = uint128(amount);
        p.fee = uint128(fee);
        p.version = c.version;
        if (bytes(memo).length != 0) p.memo = memo;
        _byCard[card].push(id);
        _byPayer[payer].push(id);
        if (known) {
            _release(id, p);
        } else {
            uint256 first = _first[payer][card][c.version];
            if (first == 0) _first[payer][card][c.version] = first = id;
            p.first = uint64(first);
            p.firstBlock = _payments[first - 1].madeBlock;
            emit Held(id, payer, card, token, amount, memo);
        }
    }

    /// @dev A held payment never follows a wallet change: it was made to one version of the card and can only go there.
    function _release(uint256 id, Payment storage p) internal {
        if (p.status != Status.Held) revert NotHeld();
        uint256 card = p.card;
        uint256 version = _cards[card - 1].version;
        if (p.version != version || approved(p.payer, card) != version) revert NotApproved();
        p.status = Status.Paid;
        p.closedAt = uint64(block.timestamp);
        emit Paid(id, p.payer, card, p.wallet, p.token, p.amount, p.fee);
        _send(p.token, p.wallet, p.amount);
        if (p.fee != 0) {
            (bool ok, bytes memory out) = p.token.call(abi.encodeCall(IERC20.transfer, (feeTo, p.fee)));
            if (!ok || (out.length != 0 && !abi.decode(out, (bool)))) feesWaiting[p.token] += p.fee;
        }
    }

    function _return(uint256 id, Payment storage p, address to) internal {
        if (p.status != Status.Held) revert NotHeld();
        p.status = Status.Returned;
        p.closedAt = uint64(block.timestamp);
        uint256 total = uint256(p.amount) + p.fee;
        emit Returned(id, p.payer, p.card, p.token, total);
        _send(p.token, to, total);
    }

    /// @dev One typed message for both kinds of signer. Once a payer has an approver key, the wallet's own key counts for nothing here.
    function _authorize(address payer, Book storage b, bytes32 structHash, Auth calldata auth) internal {
        if (b.key == 0) {
            if (msg.sender == payer) return;
            if (block.timestamp > auth.deadline) revert Expired();
            if (!_walletSigned(payer, _typed(structHash), auth.sig)) revert BadSignature();
        } else {
            if (block.timestamp > auth.deadline) revert Expired();
            if (keccak256(auth.pk) != b.key) revert BadSignature();
            _ml(_typed(structHash), auth.pk, auth.sig);
        }
    }

    function _walletSigned(address who, bytes32 digest, bytes calldata sig) internal view returns (bool) {
        if (who.code.length != 0) {
            // A smart account answers for itself. We never fall back to its old ECDSA key: an address upgraded to a post-quantum
            // key has retired that key, and accepting it here would undo the upgrade.
            (bool ok, bytes memory out) = who.staticcall(abi.encodeCall(IERC1271.isValidSignature, (digest, sig)));
            return ok && out.length >= 32 && abi.decode(out, (bytes32)) == bytes32(IERC1271.isValidSignature.selector);
        }
        if (sig.length != 65) return false;
        address signer = ecrecover(digest, uint8(sig[64]), bytes32(sig[0:32]), bytes32(sig[32:64]));
        return signer != address(0) && signer == who;
    }

    function _ml(bytes32 digest, bytes calldata pk, bytes calldata sig) internal {
        if (!PostQuantum.mlDsa(digest, pk, sig)) revert BadSignature();
        postQuantumChecks++;
    }

    function _slh(bytes32 digest, bytes32 pk, bytes calldata sig) internal {
        if (!PostQuantum.slhDsa(digest, pk, sig)) revert BadSignature();
        postQuantumChecks++;
    }

    function _typed(bytes32 structHash) internal view returns (bytes32) {
        return keccak256(abi.encodePacked(hex"1901", domainSeparator, structHash));
    }

    function _card(uint256 id) internal view returns (Card storage) {
        if (id == 0 || id > _cards.length) revert BadInput();
        return _cards[id - 1];
    }

    function _payment(uint256 id) internal view returns (Payment storage) {
        if (id == 0 || id > _payments.length) revert BadInput();
        return _payments[id - 1];
    }

    function _page(uint256[] storage all, uint256 skip, uint256 max) internal view returns (uint256[] memory ids, Payment[] memory list) {
        uint256 left = all.length > skip ? all.length - skip : 0;
        uint256 n = left < max ? left : max;
        ids = new uint256[](n);
        list = new Payment[](n);
        for (uint256 i; i < n; i++) {
            ids[i] = all[left - 1 - i];
            list[i] = _payments[ids[i] - 1];
        }
    }

    function _checkName(string calldata name) internal pure {
        uint256 n = bytes(name).length;
        if (n == 0 || n > 48) revert BadInput();
        _plain(bytes(name));
    }

    /// @dev No line breaks or other control characters in what people will read.
    function _plain(bytes calldata text) internal pure {
        for (uint256 i; i < text.length; i++) if (uint8(text[i]) < 0x20 || uint8(text[i]) == 0x7f) revert BadInput();
    }

    function _checkWallet(address wallet) internal view {
        if (wallet == address(0) || wallet == address(this) || wallet == usdt0 || wallet == usdc) revert BadInput();
    }

    function _send(address token, address to, uint256 amount) internal {
        if (token == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            _token(token, abi.encodeCall(IERC20.transfer, (to, amount)));
        }
    }

    function _token(address token, bytes memory data) internal {
        (bool ok, bytes memory out) = token.call(data);
        if (!ok || (out.length != 0 && !abi.decode(out, (bool)))) revert TransferFailed();
    }
}
