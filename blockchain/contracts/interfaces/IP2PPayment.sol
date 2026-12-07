// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title IP2PPayment
 * @notice Interface for online direct peer-to-peer ETH transfers using pull-payment withdrawals.
 */
interface IP2PPayment {
    event PaymentSent(
        uint256 indexed paymentId,
        address indexed sender,
        address indexed recipient,
        uint256 amount,
        uint64 timestamp
    );

    event Withdrawn(address indexed account, uint256 amount, uint64 timestamp);

    function sendDirectPayment(address recipient) external payable returns (uint256 paymentId);

    function withdraw() external;

    function withdrawableBalance(address account) external view returns (uint256);
}
