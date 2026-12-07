// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IAccessManager} from "./interfaces/IAccessManager.sol";
import {IP2PPayment} from "./interfaces/IP2PPayment.sol";

/**
 * @title P2PPayment
 * @notice Direct peer-to-peer ETH payment contract using the pull-payment withdrawal pattern
 *         to prevent reentrancy and failed-transfer denial-of-service.
 */
contract P2PPayment is ReentrancyGuard, IP2PPayment {
    IAccessManager public immutable accessManager;

    uint256 private _nextPaymentId = 1;
    mapping(address => uint256) private _withdrawableBalances;

    error SystemPaused();
    error InvalidAccessManager();
    error InvalidRecipient();
    error SelfPaymentNotAllowed();
    error ZeroAmount();
    error NothingToWithdraw();
    error EthTransferFailed();

    modifier whenNotPaused() {
        if (accessManager.paused()) revert SystemPaused();
        _;
    }

    constructor(address accessManagerAddress) {
        if (accessManagerAddress == address(0)) revert InvalidAccessManager();
        accessManager = IAccessManager(accessManagerAddress);
    }

    /**
     * @notice Sends ETH to a recipient's pull-payment balance inside the contract.
     * @param recipient Destination wallet address.
     * @return paymentId Unique sequential payment identifier.
     */
    function sendDirectPayment(
        address recipient
    ) external payable override whenNotPaused returns (uint256 paymentId) {
        if (recipient == address(0)) revert InvalidRecipient();
        if (recipient == msg.sender) revert SelfPaymentNotAllowed();
        if (msg.value == 0) revert ZeroAmount();

        paymentId = _nextPaymentId++;
        _withdrawableBalances[recipient] += msg.value;

        emit PaymentSent(
            paymentId,
            msg.sender,
            recipient,
            msg.value,
            uint64(block.timestamp)
        );
    }

    /**
     * @notice Withdraws all accumulated ETH owed to the caller.
     *         Follows Checks-Effects-Interactions and is protected by ReentrancyGuard.
     */
    function withdraw() external override nonReentrant {
        uint256 amount = _withdrawableBalances[msg.sender];
        if (amount == 0) revert NothingToWithdraw();

        // Effect before interaction
        _withdrawableBalances[msg.sender] = 0;

        (bool success, ) = payable(msg.sender).call{value: amount}("");
        if (!success) revert EthTransferFailed();

        emit Withdrawn(msg.sender, amount, uint64(block.timestamp));
    }

    function withdrawableBalance(address account) external view override returns (uint256) {
        return _withdrawableBalances[account];
    }

    function totalPayments() external view returns (uint256) {
        return _nextPaymentId - 1;
    }
}
