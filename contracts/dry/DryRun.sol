// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Never deployed. scripts/mainnet-dry-run.mjs lends this code to an empty address for one eth_call, so the whole product
///         runs inside X Layer mainnet's own EVM, with the real post-quantum precompiles and the real USDT0, and nothing is sent.
contract DryRun {
    struct Step { address to; uint256 value; bytes data; }
    struct Result { bool ok; uint256 gasUsed; bytes out; }

    receive() external payable {}

    function run(Step[] calldata steps) external payable returns (Result[] memory r) {
        r = new Result[](steps.length);
        for (uint256 i; i < steps.length; i++) {
            Step calldata s = steps[i];
            uint256 g = gasleft();
            if (s.to == address(0)) {
                bytes memory code = s.data;
                address made;
                assembly { made := create(0, add(code, 0x20), mload(code)) }
                r[i].ok = made != address(0);
                r[i].out = abi.encode(made);
            } else {
                (r[i].ok, r[i].out) = s.to.call{value: s.value}(s.data);
            }
            r[i].gasUsed = g - gasleft();
        }
    }
}
