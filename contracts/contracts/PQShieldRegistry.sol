// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PQShieldSBT} from "./PQShieldSBT.sol";

/// @title PQShieldRegistry — post-quantum vault registry for PQ Shield
/// @notice Users register an ML-DSA-65 (FIPS 204) public key and anchor vault
///         policies whose hashes are signed with that post-quantum key.
///         Signature verification is done ON-CHAIN by the X Layer mainnet
///         ML-DSA-65 verifier precompile — this is contract-level
///         post-quantum signature verification. The user's EVM account
///         itself still signs transactions with ECDSA; this contract does
///         not change account-level cryptography and does not claim to.
///
/// @dev Storage / gas design (see SPIKE-REPORT.md §5):
///      - Only keccak256(publicKey) is stored (32 bytes, 1 slot). The full
///        1952-byte public key and 3309-byte signatures are passed as
///        calldata on every call and never persisted: storing a 1952-byte
///        key alone would cost ~61 fresh SSTORE slots (~1.22M gas), while
///        the hash costs one slot and still binds every later call, because
///        each call re-hashes the supplied key and compares.
///      - Messages signed are always 32-byte digests, which keeps the
///        precompile charge at its minimum: 9000 + 6 * ceil(32/32) = 9006
///        gas (official formula, marked "not final" by X Layer — this
///        contract therefore never hard-codes a gas stipend; staticcall
///        forwards all remaining gas and fails closed on any malformed
///        or non-1 result).
///
///      Key/sender binding & anti-impersonation:
///      - Registration message = keccak256("PQShieldRegisterV1:" || sender).
///        The PQ signature must be over a digest that names the exact EVM
///        address being registered, so a signature captured for address A
///        cannot register address B, and nobody can register a victim's
///        public key under their own address without the PQ secret key.
///      - One registration per address, key hash immutable in v1 (key
///        rotation is a v2 item; a rotated key = a new address in v1).
///      - anchorPolicy requires owner == msg.sender (no relayers in v1),
///        the supplied key must hash to the key registered for that owner,
///        and the PQ signature must be over the policyHash itself.
///        Re-anchoring the same policyHash twice reverts, so a captured
///        (policyHash, sig) pair cannot be replayed for extra anchors.
contract PQShieldRegistry {
    /// @notice X Layer ML-DSA-65 verifier precompile (mainnet chainId 196 and
    ///         testnet 1952). Input: pk(1952) || sig(3309) || msg(any length),
    ///         no selector / length prefixes. Output: 32-byte word, 1 = valid.
    // (checksummed form of 0x786c61796572...0100 — "xlayer" prefix in ASCII)
    address internal constant ML_DSA_65_VERIFIER = 0x786C617965720000000000000000000000000100;

    uint256 internal constant ML_DSA_65_PK_LENGTH = 1952;
    uint256 internal constant ML_DSA_65_SIG_LENGTH = 3309;

    string internal constant REGISTER_TAG = "PQShieldRegisterV1:";

    /// @notice The soulbound credential contract, deployed by this
    ///         constructor so the mint permission is bound at birth.
    /// @dev Storage slot 0 (the mainnet-simulation test relies on this layout).
    PQShieldSBT public sbt;

    mapping(address => bytes32) public pqPubKeyHashOf; // slot 1
    mapping(address => bytes32) public lastPolicyHashOf; // slot 2
    mapping(address => uint256) public anchorCountOf; // slot 3
    mapping(address => mapping(bytes32 => bool)) public isAnchored; // slot 4
    mapping(address => uint256) public registeredBlockOf; // slot 5

    event VaultRegistered(address indexed owner, bytes32 pqPubKeyHash, uint256 tokenId);
    event PolicyAnchored(address indexed owner, bytes32 policyHash, uint256 anchorIndex);

    error AlreadyRegistered();
    error NotRegistered();
    error OwnerMustBeSender();
    error PubKeyMismatch();
    error InvalidPubKeyLength();
    error InvalidSigLength();
    error InvalidPQSignature();
    error ZeroPolicyHash();
    error PolicyAlreadyAnchored();

    constructor() {
        sbt = new PQShieldSBT(address(this));
    }

    // ------------------------------------------------------------ digests
    /// @notice The exact 32-byte message a user must sign with their
    ///         ML-DSA-65 secret key to register `owner`. Frontends compute
    ///         the same value as keccak256(abi.encodePacked(
    ///         "PQShieldRegisterV1:", owner)).
    function registerDigest(address owner) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(REGISTER_TAG, owner));
    }

    // ------------------------------------------------------------ verify
    /// @notice Raw ML-DSA-65 verification through the X Layer precompile.
    /// @dev Fail-closed: wrong lengths, a failed staticcall, a short/absent
    ///      result (e.g. the precompile not existing on a non-X-Layer EVM),
    ///      or any result word != 1 all return false.
    function verifyPQ(bytes calldata pqPubKey, bytes calldata pqSig, bytes32 digest)
        public
        view
        returns (bool)
    {
        if (pqPubKey.length != ML_DSA_65_PK_LENGTH || pqSig.length != ML_DSA_65_SIG_LENGTH) {
            return false;
        }
        (bool ok, bytes memory out) =
            ML_DSA_65_VERIFIER.staticcall(abi.encodePacked(pqPubKey, pqSig, digest));
        if (!ok || out.length != 32) return false;
        uint256 word;
        assembly {
            word := mload(add(out, 32))
        }
        return word == 1;
    }

    /// @notice verifyPQ plus the registered-key binding for `owner`:
    ///         the supplied key must be the key that owner registered.
    function verifyBound(address owner, bytes calldata pqPubKey, bytes calldata pqSig, bytes32 digest)
        external
        view
        returns (bool)
    {
        bytes32 registered = pqPubKeyHashOf[owner];
        if (registered == bytes32(0)) return false;
        if (keccak256(pqPubKey) != registered) return false;
        return verifyPQ(pqPubKey, pqSig, digest);
    }

    // ------------------------------------------------------------ register
    /// @notice Register caller's ML-DSA-65 public key and mint their SBT.
    /// @param pqPubKey The full 1952-byte ML-DSA-65 public key (calldata
    ///        only; only its keccak256 is stored).
    /// @param pqSig ML-DSA-65 signature (3309 bytes) over registerDigest(msg.sender).
    function registerVault(bytes calldata pqPubKey, bytes calldata pqSig) external {
        if (pqPubKeyHashOf[msg.sender] != bytes32(0)) revert AlreadyRegistered();
        if (pqPubKey.length != ML_DSA_65_PK_LENGTH) revert InvalidPubKeyLength();
        if (pqSig.length != ML_DSA_65_SIG_LENGTH) revert InvalidSigLength();
        if (!verifyPQ(pqPubKey, pqSig, registerDigest(msg.sender))) revert InvalidPQSignature();

        bytes32 pkHash = keccak256(pqPubKey);
        pqPubKeyHashOf[msg.sender] = pkHash;
        registeredBlockOf[msg.sender] = block.number;
        uint256 tokenId = sbt.mintShield(msg.sender, pkHash);
        emit VaultRegistered(msg.sender, pkHash, tokenId);
    }

    // ------------------------------------------------------------ anchoring
    /// @notice Anchor a vault policy. The policyHash (keccak256 of the
    ///         canonical policy document) must itself be the 32-byte
    ///         message signed by the registered PQ key.
    /// @param owner Must equal msg.sender (v1 has no relayers).
    function anchorPolicy(
        address owner,
        bytes32 policyHash,
        bytes calldata pqPubKey,
        bytes calldata pqSig
    ) external {
        if (owner != msg.sender) revert OwnerMustBeSender();
        bytes32 registered = pqPubKeyHashOf[owner];
        if (registered == bytes32(0)) revert NotRegistered();
        if (policyHash == bytes32(0)) revert ZeroPolicyHash();
        if (pqPubKey.length != ML_DSA_65_PK_LENGTH) revert InvalidPubKeyLength();
        if (pqSig.length != ML_DSA_65_SIG_LENGTH) revert InvalidSigLength();
        if (keccak256(pqPubKey) != registered) revert PubKeyMismatch();
        if (isAnchored[owner][policyHash]) revert PolicyAlreadyAnchored();
        if (!verifyPQ(pqPubKey, pqSig, policyHash)) revert InvalidPQSignature();

        isAnchored[owner][policyHash] = true;
        lastPolicyHashOf[owner] = policyHash;
        uint256 anchorIndex = ++anchorCountOf[owner];
        emit PolicyAnchored(owner, policyHash, anchorIndex);
    }

    // ------------------------------------------------------------ reads
    function getVault(address owner)
        external
        view
        returns (bytes32 pqPubKeyHash, bytes32 lastPolicyHash, uint256 anchorCount, uint256 registeredBlock)
    {
        return (pqPubKeyHashOf[owner], lastPolicyHashOf[owner], anchorCountOf[owner], registeredBlockOf[owner]);
    }
}
