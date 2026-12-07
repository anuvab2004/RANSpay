// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title IOfflinePayment
 * @notice Interface for pre-funded offline QR payment authorizations with EIP-712 verification,
 *         scoped offline session keys, replay protection, and batch settlement.
 */
interface IOfflinePayment {
    struct PaymentAuthorization {
        address payer;
        address payee;
        uint256 amount;
        uint256 nonce;
        bytes32 requestId;
        uint64 issuedAt;
        uint64 expiresAt;
        uint256 chainId;
        address verifyingContract;
    }

    event CollateralDeposited(address indexed payer, uint256 amount, uint256 newBalance);
    event SpendingLimitConfigured(
        address indexed payer,
        uint256 maxPerTx,
        uint256 maxCumulativeOffline
    );
    event SessionSignerAuthorized(
        address indexed payer,
        address indexed sessionSigner,
        uint256 spendingCap,
        uint64 expiresAt
    );
    event SessionSignerRevoked(address indexed payer, address indexed sessionSigner);
    event OfflinePaymentSettled(
        address indexed payer,
        address indexed payee,
        uint256 indexed nonce,
        bytes32 requestId,
        uint256 amount,
        address settledBy
    );
    event OfflinePaymentRejected(
        address indexed payer,
        uint256 indexed nonce,
        uint8 reasonCode
    );
    event CollateralWithdrawalRequested(address indexed payer, uint256 amount, uint64 unlockAt);
    event CollateralWithdrawn(address indexed payer, uint256 amount);

    function depositCollateral() external payable;

    function configureSpendingLimit(uint256 maxPerTx, uint256 maxCumulativeOffline) external;

    function authorizeSessionSigner(
        address sessionSigner,
        uint256 spendingCap,
        uint64 expiresAt
    ) external;

    function revokeSessionSigner(address sessionSigner) external;

    function settlePayment(
        PaymentAuthorization calldata auth,
        bytes calldata signature
    ) external returns (bool);

    function settleBatch(
        PaymentAuthorization[] calldata auths,
        bytes[] calldata signatures
    ) external returns (uint256 settledCount);

    function requestCollateralWithdrawal(uint256 amount) external;

    function finalizeCollateralWithdrawal() external;

    function availableCollateral(address payer) external view returns (uint256);

    function isNonceRedeemed(address payer, uint256 nonce) external view returns (bool);
}
