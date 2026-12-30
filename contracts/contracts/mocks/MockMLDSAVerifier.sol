// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title MockMLDSAVerifier — TEST ONLY, never deploy.
/// @notice Stands in for the X Layer ML-DSA-65 precompile on a plain local
///         EVM (where the precompile does not exist). It is etched at the
///         precompile address with hardhat_setCode in local tests.
///         "Valid" is defined as: input length == 1952 + 3309 + 32 and the
///         first signature byte == 0xA5. This validates the Registry's
///         control flow (length checks, key binding, replay guards, SBT
///         minting) only — real ML-DSA verification is exercised separately
///         against the live mainnet precompile (see
///         scripts/mainnet-simulation.mjs and test-output/).
contract MockMLDSAVerifier {
    fallback() external {
        bytes memory out = new bytes(32);
        if (msg.data.length == 1952 + 3309 + 32 && msg.data[1952] == bytes1(0xA5)) {
            out[31] = bytes1(0x01);
        }
        assembly {
            return(add(out, 32), 32)
        }
    }
}
