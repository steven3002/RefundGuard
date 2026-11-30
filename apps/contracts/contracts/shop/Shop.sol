// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Shop
/// @notice Sells items for QOR, records every order on chain and forwards each payment to the merchant.
contract Shop {
    struct Item {
        uint256 price;
        bool active;
    }

    struct Order {
        address payer;
        uint64 itemId;
        uint64 paidAt;
        uint256 amount;
        uint256 refunded;
    }

    address public immutable merchant;
    /// @notice The refund vault; the only caller of {markRefunded}. Set once by the merchant.
    address public vault;
    uint256 public orderCount;

    mapping(uint256 => Item) public items;
    mapping(uint256 => Order) private _orders;
    mapping(address => uint256[]) private _ordersOf;

    event ItemSet(uint256 indexed itemId, uint256 price, bool active);
    event Ordered(uint256 indexed orderId, address indexed payer, uint256 indexed itemId, uint256 amount);
    event RefundRecorded(uint256 indexed orderId, uint256 amount, uint256 totalRefunded);
    event VaultSet(address vault);

    error NotMerchant();
    error NotVault();
    error VaultAlreadySet();
    error ZeroAddress();
    error ItemUnavailable(uint256 itemId);
    error WrongPayment(uint256 expected, uint256 sent);
    error UnknownOrder(uint256 orderId);
    error OverRefundable(uint256 orderId, uint256 refundable, uint256 requested);
    error ForwardFailed();

    constructor(address merchant_) {
        if (merchant_ == address(0)) revert ZeroAddress();
        merchant = merchant_;
    }

    modifier onlyMerchant() {
        if (msg.sender != merchant) revert NotMerchant();
        _;
    }

    function setVault(address vault_) external onlyMerchant {
        if (vault != address(0)) revert VaultAlreadySet();
        if (vault_ == address(0)) revert ZeroAddress();
        vault = vault_;
        emit VaultSet(vault_);
    }

    function setItem(uint256 itemId, uint256 price, bool active) external onlyMerchant {
        items[itemId] = Item(price, active);
        emit ItemSet(itemId, price, active);
    }

    /// @notice Buys one item: the value must equal its price, and it goes straight to the merchant.
    function buy(uint256 itemId) external payable returns (uint256 orderId) {
        Item memory item = items[itemId];
        if (!item.active || item.price == 0) revert ItemUnavailable(itemId);
        if (msg.value != item.price) revert WrongPayment(item.price, msg.value);

        orderId = ++orderCount;
        _orders[orderId] = Order(msg.sender, uint64(itemId), uint64(block.timestamp), msg.value, 0);
        _ordersOf[msg.sender].push(orderId);
        emit Ordered(orderId, msg.sender, itemId, msg.value);

        (bool ok, ) = merchant.call{value: msg.value}("");
        if (!ok) revert ForwardFailed();
    }

    /// @notice Records a refund paid by the vault; never more than what is left of the order.
    function markRefunded(uint256 orderId, uint256 amount) external {
        if (msg.sender != vault) revert NotVault();
        Order storage o = _orders[orderId];
        if (o.payer == address(0)) revert UnknownOrder(orderId);
        uint256 left = o.amount - o.refunded;
        if (amount > left) revert OverRefundable(orderId, left, amount);
        o.refunded += amount;
        emit RefundRecorded(orderId, amount, o.refunded);
    }

    function order(uint256 orderId) external view returns (Order memory) {
        return _orders[orderId];
    }

    function refundable(uint256 orderId) external view returns (uint256) {
        Order storage o = _orders[orderId];
        return o.amount - o.refunded;
    }

    function ordersOf(address payer) external view returns (uint256[] memory) {
        return _ordersOf[payer];
    }
}
