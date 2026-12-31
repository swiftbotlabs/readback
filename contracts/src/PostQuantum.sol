// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title PostQuantum
/// @notice X Layer's two native post-quantum signature checks (docs: github.com/okx/xlayer-sdk, folder pqc).
///         ML-DSA-65 (FIPS 204) is used for the keys people sign with every day: a phone signs in milliseconds.
///         SLH-DSA-SHA2-128s (FIPS 205) is used for the paper recovery key: its public key is only 32 bytes, and it rests on
///         hash functions alone, so a break in lattice cryptography would not take both keys at once.
library PostQuantum {
    address internal constant ML_DSA_65 = 0x786C617965720000000000000000000000000100;
    address internal constant SLH_DSA_128S = 0x786C617965720000000000000000000000000101;

    uint256 internal constant ML_PK = 1952;
    uint256 internal constant ML_SIG = 3309;
    uint256 internal constant SLH_SIG = 7856;

    /// @dev True only for a full 32-byte answer equal to 1. A chain without the precompile answers with no bytes: false.
    function mlDsa(bytes32 digest, bytes calldata pk, bytes calldata sig) internal view returns (bool) {
        if (pk.length != ML_PK || sig.length != ML_SIG) return false;
        return _ask(ML_DSA_65, abi.encodePacked(pk, sig, digest));
    }

    function slhDsa(bytes32 digest, bytes32 pk, bytes calldata sig) internal view returns (bool) {
        if (pk == 0 || sig.length != SLH_SIG) return false;
        return _ask(SLH_DSA_128S, abi.encodePacked(pk, digest, sig));
    }

    function _ask(address precompile, bytes memory input) private view returns (bool) {
        (bool ok, bytes memory out) = precompile.staticcall(input);
        return ok && out.length == 32 && abi.decode(out, (uint256)) == 1;
    }
}
