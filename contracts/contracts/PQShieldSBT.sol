// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PQShieldSBT — PQ Pioneer Credential (soulbound, ERC-721 subset)
/// @notice Non-transferable credential minted by PQShieldRegistry when a user
///         registers a post-quantum (ML-DSA-65) public key on X Layer mainnet.
///         One token per address, forever bound to that address.
/// @dev Metadata is generated fully on-chain. `Anchor Count` and
///      `Migration Stage` are read live from the Registry, so the same token
///      reflects progress (Stage 1 = PQ identity registered, Stage 2 = at
///      least one policy anchored) without re-minting. `QES Score` is a
///      placeholder attribute: the Quantum Exposure Score is computed
///      off-chain from public chain data (see PRODUCT.md §5) and is NOT
///      claimed on-chain in v1.
interface IPQShieldRegistryView {
    function anchorCountOf(address owner) external view returns (uint256);
}

contract PQShieldSBT {
    string public constant name = "PQ Shield Pioneer";
    string public constant symbol = "PQSBT";

    /// @notice The only address allowed to mint: the PQShieldRegistry.
    /// @dev Storage slot 0 (the mainnet-simulation test relies on this layout).
    address public registry;

    // --- ERC-721 subset storage ---
    mapping(uint256 => address) private _owners; // slot 1
    mapping(address => uint256) private _balances; // slot 2
    mapping(address => uint256) public tokenIdOf; // slot 3: owner -> tokenId (0 = none)
    mapping(uint256 => bytes32) public pqPubKeyHashOfToken; // slot 4
    uint256 private _nextTokenId; // slot 5, first minted id is 1

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event ShieldMinted(address indexed owner, uint256 indexed tokenId, bytes32 pqPubKeyHash);

    error Soulbound();
    error OnlyRegistry();
    error AlreadyHasShield();
    error NonexistentToken();

    constructor(address registry_) {
        require(registry_ != address(0), "registry=0");
        registry = registry_;
    }

    // ------------------------------------------------------------------ mint
    /// @notice Mint the credential. Only the Registry, once per address.
    function mintShield(address owner, bytes32 pqPubKeyHash) external returns (uint256 tokenId) {
        if (msg.sender != registry) revert OnlyRegistry();
        if (_balances[owner] != 0) revert AlreadyHasShield();
        tokenId = ++_nextTokenId;
        _owners[tokenId] = owner;
        _balances[owner] = 1;
        tokenIdOf[owner] = tokenId;
        pqPubKeyHashOfToken[tokenId] = pqPubKeyHash;
        emit Transfer(address(0), owner, tokenId);
        emit ShieldMinted(owner, tokenId, pqPubKeyHash);
    }

    // ------------------------------------------------------------- ERC-721 read
    function balanceOf(address owner) external view returns (uint256) {
        require(owner != address(0), "owner=0");
        return _balances[owner];
    }

    function ownerOf(uint256 tokenId) public view returns (address) {
        address o = _owners[tokenId];
        if (o == address(0)) revert NonexistentToken();
        return o;
    }

    function totalMinted() external view returns (uint256) {
        return _nextTokenId;
    }

    // ------------------------------------------------------------- soulbound
    function transferFrom(address, address, uint256) external pure {
        revert Soulbound();
    }

    function safeTransferFrom(address, address, uint256) external pure {
        revert Soulbound();
    }

    function safeTransferFrom(address, address, uint256, bytes calldata) external pure {
        revert Soulbound();
    }

    function approve(address, uint256) external pure {
        revert Soulbound();
    }

    function setApprovalForAll(address, bool) external pure {
        revert Soulbound();
    }

    function getApproved(uint256) external pure returns (address) {
        return address(0);
    }

    function isApprovedForAll(address, address) external pure returns (bool) {
        return false;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        // ERC-721 (0x80ac58cd) + ERC-165 (0x01ffc9a7)
        return interfaceId == 0x80ac58cd || interfaceId == 0x01ffc9a7;
    }

    // ------------------------------------------------------------- metadata
    /// @notice On-chain JSON metadata (data URI). Anchor Count / Stage are
    ///         read live from the Registry; QES Score is an explicit
    ///         off-chain placeholder in v1.
    function tokenURI(uint256 tokenId) external view returns (string memory) {
        address owner = ownerOf(tokenId);
        uint256 anchors = IPQShieldRegistryView(registry).anchorCountOf(owner);
        uint256 stage = anchors == 0 ? 1 : 2;
        string memory json = string(
            abi.encodePacked(
                '{"name":"PQ Shield Pioneer #',
                _toString(tokenId),
                '","description":"Soulbound credential for completing a post-quantum (ML-DSA-65) key registration on X Layer mainnet with PQ Shield. Stage 1 = PQ identity registered; Stage 2 = vault policy anchored with an on-chain verified post-quantum signature.",',
                '"attributes":[',
                '{"trait_type":"PQ PubKey Hash","value":"',
                _toHexString(pqPubKeyHashOfToken[tokenId]),
                '"},',
                '{"trait_type":"Anchor Count","value":',
                _toString(anchors),
                "},",
                '{"trait_type":"Migration Stage","value":',
                _toString(stage),
                "},",
                '{"trait_type":"QES Score","value":"Pending - computed off-chain"}',
                "]}"
            )
        );
        return string(abi.encodePacked("data:application/json;base64,", _base64Encode(bytes(json))));
    }

    // ------------------------------------------------------------- helpers
    function _toString(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 digits;
        uint256 t = v;
        while (t != 0) {
            digits++;
            t /= 10;
        }
        bytes memory b = new bytes(digits);
        while (v != 0) {
            digits--;
            b[digits] = bytes1(uint8(48 + (v % 10)));
            v /= 10;
        }
        return string(b);
    }

    function _toHexString(bytes32 v) internal pure returns (string memory) {
        bytes memory hexChars = "0123456789abcdef";
        bytes memory b = new bytes(66);
        b[0] = "0";
        b[1] = "x";
        for (uint256 i = 0; i < 32; i++) {
            b[2 + i * 2] = hexChars[uint8(v[i]) >> 4];
            b[3 + i * 2] = hexChars[uint8(v[i]) & 0x0f];
        }
        return string(b);
    }

    function _base64Encode(bytes memory data) internal pure returns (string memory) {
        bytes memory table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        if (data.length == 0) return "";
        uint256 encodedLen = 4 * ((data.length + 2) / 3);
        bytes memory result = new bytes(encodedLen);
        uint256 j = 0;
        for (uint256 i = 0; i < data.length; i += 3) {
            uint256 a = uint8(data[i]);
            uint256 b2 = i + 1 < data.length ? uint8(data[i + 1]) : 0;
            uint256 c = i + 2 < data.length ? uint8(data[i + 2]) : 0;
            uint256 triple = (a << 16) | (b2 << 8) | c;
            result[j++] = table[(triple >> 18) & 0x3F];
            result[j++] = table[(triple >> 12) & 0x3F];
            result[j++] = i + 1 < data.length ? table[(triple >> 6) & 0x3F] : bytes1("=");
            result[j++] = i + 2 < data.length ? table[triple & 0x3F] : bytes1("=");
        }
        return string(result);
    }
}
