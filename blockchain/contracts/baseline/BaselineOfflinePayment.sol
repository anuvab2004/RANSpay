// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IAccessManager} from "../interfaces/IAccessManager.sol";
import {IOfflinePayment} from "../interfaces/IOfflinePayment.sol";

/**
 * @title BaselineOfflinePayment
 * @notice Unoptimized baseline version of OfflinePayment.sol with equivalent EIP-712 security
 *         (string require errors, memory parameters, individual-only settlement without batching).
 */
contract BaselineOfflinePayment is EIP712, ReentrancyGuard {
    bytes32 public constant PAYMENT_AUTH_TYPEHASH =
        keccak256(
            "PaymentAuthorization(address payer,address payee,uint256 amount,uint256 nonce,bytes32 requestId,uint64 issuedAt,uint64 expiresAt,uint256 chainId,address verifyingContract)"
        );

    IAccessManager public accessManager;
    mapping(address => uint256) public collateral;
    mapping(address => uint256) public withdrawableBalances;
    mapping(address => mapping(uint256 => bool)) public redeemedNonces;
    bytes32[] public settledRequestIds;

    event CollateralDeposited(address indexed payer, uint256 amount, uint256 newBalance);
    event OfflinePaymentSettled(
        address indexed payer,
        address indexed payee,
        uint256 indexed nonce,
        bytes32 requestId,
        uint256 amount,
        address settledBy
    );

    constructor(address accessManagerAddress) EIP712("P2POfflinePayment", "1") {
        require(accessManagerAddress != address(0), "Invalid access manager");
        accessManager = IAccessManager(accessManagerAddress);
    }

    function depositCollateral() external payable {
        require(!accessManager.paused(), "System is paused");
        require(msg.value > 0, "Zero deposit not allowed");
        collateral[msg.sender] = collateral[msg.sender] + msg.value;
        emit CollateralDeposited(msg.sender, msg.value, collateral[msg.sender]);
    }

    function settlePayment(
        IOfflinePayment.PaymentAuthorization memory auth,
        bytes memory signature
    ) external returns (bool) {
        require(!accessManager.paused(), "System is paused");
        require(auth.payer != address(0) && auth.payee != address(0), "Invalid party");
        require(auth.payee != auth.payer, "Self payment not allowed");
        require(auth.amount > 0, "Zero amount not allowed");
        require(auth.chainId == block.chainid, "Wrong chain ID");
        require(auth.verifyingContract == address(this), "Wrong verifying contract");
        require(block.timestamp <= auth.expiresAt, "Authorization expired");
        require(!redeemedNonces[auth.payer][auth.nonce], "Nonce already redeemed");

        bytes32 structHash = keccak256(
            abi.encode(
                PAYMENT_AUTH_TYPEHASH,
                auth.payer,
                auth.payee,
                auth.amount,
                auth.nonce,
                auth.requestId,
                auth.issuedAt,
                auth.expiresAt,
                auth.chainId,
                auth.verifyingContract
            )
        );
        bytes32 digest = _hashTypedDataV4(structHash);
        address recovered = ECDSA.recover(digest, signature);
        require(recovered == auth.payer, "Invalid payer signature");
        require(collateral[auth.payer] >= auth.amount, "Insufficient collateral");

        redeemedNonces[auth.payer][auth.nonce] = true;
        collateral[auth.payer] = collateral[auth.payer] - auth.amount;
        withdrawableBalances[auth.payee] = withdrawableBalances[auth.payee] + auth.amount;
        settledRequestIds.push(auth.requestId);

        emit OfflinePaymentSettled(
            auth.payer,
            auth.payee,
            auth.nonce,
            auth.requestId,
            auth.amount,
            msg.sender
        );
        return true;
    }

    function withdraw() external nonReentrant {
        uint256 amount = withdrawableBalances[msg.sender];
        require(amount > 0, "Nothing to withdraw");
        withdrawableBalances[msg.sender] = 0;
        (bool success, ) = payable(msg.sender).call{value: amount}("");
        require(success, "ETH transfer failed");
    }
}
