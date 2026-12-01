// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PQApproval} from "bowline/contracts/approval/PQApproval.sol";
import {PQText} from "bowline/contracts/approval/PQText.sol";
import {Shop} from "../shop/Shop.sol";

/// @title RefundVault
/// @notice Pays refunds to the original payer of a Shop order: instant refunds sent from the refund float
/// account (by the agent key linked to it) or from the merchant's own account, and larger refunds from a
/// reserve once the merchant has signed an ML-DSA-87 approval. The merchant's signed texts also pause and
/// resume refunds.
///
/// The float account exists because a linked key's spending rule limits calls with data, not plain value
/// transfers: the key can send its account's QOR anywhere, up to the rule's caps. Linking it to a
/// separate account that holds only a small float keeps the merchant's own funds out of its reach.
contract RefundVault {
    string public constant APP = "refundguard-v1";
    string public constant EVM_CHAIN_ID = "9800";

    struct Request {
        uint256 orderId;
        uint256 amount;
        bytes32 reasonHash;
        uint64 at;
    }

    address public immutable merchant;
    /// @notice The account the agent key is linked to; it holds the instant-refund float and nothing else.
    address public immutable refunder;
    address public immutable agentAccount;
    Shop public immutable shop;
    /// @notice The Cosmos chain id the merchant's texts are signed for, e.g. `qorechain-diana`.
    string public cosmosChainId;

    bool public paused;
    uint256 public requestCount;
    mapping(uint256 => bool) public usedNonce;
    mapping(uint256 => Request) public requests;

    event Refunded(uint256 indexed orderId, address indexed payer, uint256 amount, bool approved);
    event ApprovalRequested(uint256 indexed id, uint256 indexed orderId, uint256 amount, bytes32 reasonHash);
    event Paused(bool paused);
    event Decision(uint256 indexed orderId, uint8 code, bytes32 decisionHash);
    event Deposited(address indexed from, uint256 amount);
    event Withdrawn(address indexed to, uint256 amount);

    error NotMerchant();
    error NotRefunder();
    error SameAccount();
    error NotAgent();
    error IsPaused();
    error UnknownOrder(uint256 orderId);
    error OverRefundable(uint256 orderId, uint256 refundable, uint256 requested);
    error ZeroAmount();
    error NonceUsed(uint256 nonce);
    error Expired(uint256 expiry);
    error InsufficientReserve(uint256 reserve, uint256 requested);
    error TransferFailed();
    error ZeroAddress();

    constructor(address merchant_, address refunder_, address agentAccount_, Shop shop_, string memory cosmosChainId_) {
        if (merchant_ == address(0) || refunder_ == address(0) || agentAccount_ == address(0) || address(shop_) == address(0)) {
            revert ZeroAddress();
        }
        if (merchant_ == refunder_ || merchant_ == agentAccount_ || refunder_ == agentAccount_) revert SameAccount();
        merchant = merchant_;
        refunder = refunder_;
        agentAccount = agentAccount_;
        shop = shop_;
        cosmosChainId = cosmosChainId_;
    }

    modifier onlyMerchant() {
        if (msg.sender != merchant) revert NotMerchant();
        _;
    }

    modifier onlyAgent() {
        if (msg.sender != agentAccount) revert NotAgent();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert IsPaused();
        _;
    }

    /// @notice Instant refund from the float account (or the merchant's own): forwards exactly the value to
    /// the order's payer.
    function refund(uint256 orderId) external payable whenNotPaused {
        if (msg.sender != refunder && msg.sender != merchant) revert NotRefunder();
        address payer = _payable(orderId, msg.value);
        _pay(orderId, payer, msg.value, false);
    }

    /// @notice Records a refund the agent could not pay instantly, for the merchant to review.
    function requestApproval(uint256 orderId, uint256 amount, bytes32 reasonHash) external onlyAgent returns (uint256 id) {
        _payable(orderId, amount);
        id = ++requestCount;
        requests[id] = Request(orderId, amount, reasonHash, uint64(block.timestamp));
        emit ApprovalRequested(id, orderId, amount, reasonHash);
    }

    /// @notice Pays a refund from the reserve with the merchant's ML-DSA-87 approval of
    /// `refundguard-v1|approve|9800|<vault>|<orderId>|<amount>|<payer>|<nonce>|<expiry>`.
    function refundApproved(uint256 orderId, uint256 amount, uint256 nonce, uint256 expiry, bytes calldata sig)
        external
        onlyAgent
        whenNotPaused
    {
        address payer = _payable(orderId, amount);
        if (address(this).balance < amount) revert InsufficientReserve(address(this).balance, amount);
        _useNonce(nonce, expiry);
        PQApproval.verify(merchant, cosmosChainId, bytes(approvalText(orderId, amount, payer, nonce, expiry)), sig);
        _pay(orderId, payer, amount, true);
    }

    /// @notice Pauses or resumes refunds. The merchant may call it directly (the other arguments are then
    /// ignored); the agent account may relay it only with the merchant's ML-DSA-87 signature of
    /// `refundguard-v1|pause|9800|<vault>|<1 or 0>|<nonce>|<expiry>`.
    function setPaused(bool paused_, uint256 nonce, uint256 expiry, bytes calldata sig) external {
        if (msg.sender != merchant) {
            if (msg.sender != agentAccount) revert NotAgent();
            _useNonce(nonce, expiry);
            PQApproval.verify(merchant, cosmosChainId, bytes(pauseText(paused_, nonce, expiry)), sig);
        }
        paused = paused_;
        emit Paused(paused_);
    }

    /// @notice Records a refused or blocked attempt with a hash of the decision behind it.
    function recordDecision(uint256 orderId, uint8 code, bytes32 decisionHash) external onlyAgent {
        emit Decision(orderId, code, decisionHash);
    }

    function deposit() external payable onlyMerchant {
        if (msg.value == 0) revert ZeroAmount();
        emit Deposited(msg.sender, msg.value);
    }

    function withdraw(uint256 amount) external onlyMerchant {
        if (amount == 0) revert ZeroAmount();
        if (address(this).balance < amount) revert InsufficientReserve(address(this).balance, amount);
        (bool ok, ) = merchant.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(merchant, amount);
    }

    function approvalText(uint256 orderId, uint256 amount, address payer, uint256 nonce, uint256 expiry)
        public
        view
        returns (string memory)
    {
        string[] memory p = new string[](9);
        p[0] = APP;
        p[1] = "approve";
        p[2] = EVM_CHAIN_ID;
        p[3] = PQText.hexAddress(address(this));
        p[4] = PQText.decimal(orderId);
        p[5] = PQText.decimal(amount);
        p[6] = PQText.hexAddress(payer);
        p[7] = PQText.decimal(nonce);
        p[8] = PQText.decimal(expiry);
        return PQText.join(p);
    }

    function pauseText(bool paused_, uint256 nonce, uint256 expiry) public view returns (string memory) {
        string[] memory p = new string[](7);
        p[0] = APP;
        p[1] = "pause";
        p[2] = EVM_CHAIN_ID;
        p[3] = PQText.hexAddress(address(this));
        p[4] = paused_ ? "1" : "0";
        p[5] = PQText.decimal(nonce);
        p[6] = PQText.decimal(expiry);
        return PQText.join(p);
    }

    /// @dev Returns the order's payer after checking the amount is above zero and within what is left.
    function _payable(uint256 orderId, uint256 amount) private view returns (address payer) {
        if (amount == 0) revert ZeroAmount();
        Shop.Order memory o = shop.order(orderId);
        if (o.payer == address(0)) revert UnknownOrder(orderId);
        uint256 left = o.amount - o.refunded;
        if (amount > left) revert OverRefundable(orderId, left, amount);
        return o.payer;
    }

    function _useNonce(uint256 nonce, uint256 expiry) private {
        if (block.timestamp > expiry) revert Expired(expiry);
        if (usedNonce[nonce]) revert NonceUsed(nonce);
        usedNonce[nonce] = true;
    }

    function _pay(uint256 orderId, address payer, uint256 amount, bool approved) private {
        shop.markRefunded(orderId, amount);
        (bool ok, ) = payer.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Refunded(orderId, payer, amount, approved);
    }
}
