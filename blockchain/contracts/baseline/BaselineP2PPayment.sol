// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IAccessManager} from "../interfaces/IAccessManager.sol";

/**
 * @title BaselineP2PPayment
 * @notice Unoptimized baseline version of P2PPayment.sol with equivalent security
 *         (ReentrancyGuard, CEI, pull-payment) used for gas comparison research.
 *         Unoptimized patterns: string require errors, on-chain payment history array,
 *         extra storage writes.
 */
contract BaselineP2PPayment is ReentrancyGuard {
    struct PaymentRecord {
        uint256 id;
        address sender;
        address recipient;
        uint256 amount;
        uint256 timestamp;
    }

    IAccessManager public accessManager;
    uint256 public nextPaymentId = 1;
    mapping(address => uint256) public withdrawableBalances;
    PaymentRecord[] public paymentHistory;

    event PaymentSent(
        uint256 indexed paymentId,
        address indexed sender,
        address indexed recipient,
        uint256 amount,
        uint64 timestamp
    );
    event Withdrawn(address indexed account, uint256 amount, uint64 timestamp);

    constructor(address accessManagerAddress) {
        require(accessManagerAddress != address(0), "Invalid access manager address");
        accessManager = IAccessManager(accessManagerAddress);
    }

    function sendDirectPayment(address recipient) external payable returns (uint256) {
        require(!accessManager.paused(), "System is currently paused");
        require(recipient != address(0), "Recipient cannot be the zero address");
        require(recipient != msg.sender, "Self payment is not allowed");
        require(msg.value > 0, "Payment amount must be greater than zero");

        uint256 paymentId = nextPaymentId;
        nextPaymentId = nextPaymentId + 1;
        withdrawableBalances[recipient] = withdrawableBalances[recipient] + msg.value;

        paymentHistory.push(
            PaymentRecord({
                id: paymentId,
                sender: msg.sender,
                recipient: recipient,
                amount: msg.value,
                timestamp: block.timestamp
            })
        );

        emit PaymentSent(paymentId, msg.sender, recipient, msg.value, uint64(block.timestamp));
        return paymentId;
    }

    function withdraw() external nonReentrant {
        uint256 amount = withdrawableBalances[msg.sender];
        require(amount > 0, "No withdrawable balance available");
        withdrawableBalances[msg.sender] = 0;

        (bool success, ) = payable(msg.sender).call{value: amount}("");
        require(success, "ETH transfer failed during withdrawal");

        emit Withdrawn(msg.sender, amount, uint64(block.timestamp));
    }
}
