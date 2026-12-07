// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IAccessManager} from "./interfaces/IAccessManager.sol";
import {IOfflinePayment} from "./interfaces/IOfflinePayment.sol";

/**
 * @title OfflinePayment
 * @notice Pre-funded collateral contract for offline QR-based EIP-712 payment authorizations.
 *         Supports direct payer signatures and narrowly scoped, revocable offline session signers,
 *         nonce-based replay protection, time-locked collateral withdrawals, and bounded batch settlement.
 */
contract OfflinePayment is EIP712, ReentrancyGuard, IOfflinePayment {
    bytes32 public constant PAYMENT_AUTH_TYPEHASH =
        keccak256(
            "PaymentAuthorization(address payer,address payee,uint256 amount,uint256 nonce,bytes32 requestId,uint64 issuedAt,uint64 expiresAt,uint256 chainId,address verifyingContract)"
        );

    uint256 public constant MAX_BATCH_SIZE = 50;
    uint64 public constant WITHDRAWAL_LOCK_PERIOD = 15 minutes;

    // Reason codes emitted in OfflinePaymentRejected for non-reverting batch items
    uint8 public constant REASON_INVALID_PARAMS = 1;
    uint8 public constant REASON_WRONG_CHAIN_OR_CONTRACT = 2;
    uint8 public constant REASON_EXPIRED = 3;
    uint8 public constant REASON_NONCE_REDEEMED = 4;
    uint8 public constant REASON_INVALID_SIGNATURE = 5;
    uint8 public constant REASON_SPENDING_LIMIT_EXCEEDED = 6;
    uint8 public constant REASON_INSUFFICIENT_COLLATERAL = 7;

    struct SpendingPolicy {
        uint256 maxPerTx;
        uint256 maxCumulativeOffline;
        uint256 cumulativeSpent;
    }

    struct SessionSignerInfo {
        bool active;
        uint64 expiresAt;
        uint256 spendingCap;
        uint256 spent;
    }

    struct PendingWithdrawal {
        uint256 amount;
        uint64 unlockAt;
    }

    IAccessManager public immutable accessManager;

    mapping(address => uint256) private _collateral;
    mapping(address => uint256) private _withdrawableBalances;
    mapping(address => SpendingPolicy) private _policies;
    mapping(address => mapping(address => SessionSignerInfo)) private _sessionSigners;
    mapping(address => mapping(uint256 => bool)) private _redeemedNonces;
    mapping(address => PendingWithdrawal) private _pendingWithdrawals;

    error SystemPaused();
    error InvalidAccessManager();
    error ZeroAmount();
    error InvalidAddress();
    error InvalidBatchSize();
    error ArrayLengthMismatch();
    error InsufficientCollateral();
    error WithdrawalAlreadyPending();
    error NoPendingWithdrawal();
    error WithdrawalLocked(uint64 unlockAt);
    error NothingToWithdraw();
    error EthTransferFailed();
    error InvalidExpiration();
    error AuthorizationRejected(uint8 reasonCode);

    modifier whenNotPaused() {
        if (accessManager.paused()) revert SystemPaused();
        _;
    }

    constructor(address accessManagerAddress) EIP712("P2POfflinePayment", "1") {
        if (accessManagerAddress == address(0)) revert InvalidAccessManager();
        accessManager = IAccessManager(accessManagerAddress);
    }

    function depositCollateral() external payable override whenNotPaused {
        if (msg.value == 0) revert ZeroAmount();
        _collateral[msg.sender] += msg.value;
        emit CollateralDeposited(msg.sender, msg.value, _collateral[msg.sender]);
    }

    function configureSpendingLimit(
        uint256 maxPerTx,
        uint256 maxCumulativeOffline
    ) external override {
        SpendingPolicy storage policy = _policies[msg.sender];
        policy.maxPerTx = maxPerTx;
        policy.maxCumulativeOffline = maxCumulativeOffline;
        emit SpendingLimitConfigured(msg.sender, maxPerTx, maxCumulativeOffline);
    }

    function authorizeSessionSigner(
        address sessionSigner,
        uint256 spendingCap,
        uint64 expiresAt
    ) external override whenNotPaused {
        if (sessionSigner == address(0) || sessionSigner == msg.sender) revert InvalidAddress();
        if (spendingCap == 0) revert ZeroAmount();
        if (expiresAt <= block.timestamp) revert InvalidExpiration();

        _sessionSigners[msg.sender][sessionSigner] = SessionSignerInfo({
            active: true,
            expiresAt: expiresAt,
            spendingCap: spendingCap,
            spent: 0
        });

        emit SessionSignerAuthorized(msg.sender, sessionSigner, spendingCap, expiresAt);
    }

    function revokeSessionSigner(address sessionSigner) external override {
        if (sessionSigner == address(0)) revert InvalidAddress();
        _sessionSigners[msg.sender][sessionSigner].active = false;
        emit SessionSignerRevoked(msg.sender, sessionSigner);
    }

    /**
     * @notice Requests a time-locked collateral withdrawal so payers cannot drain collateral
     *         immediately after issuing an offline authorization.
     */
    function requestCollateralWithdrawal(uint256 amount) external override {
        if (amount == 0) revert ZeroAmount();
        if (_pendingWithdrawals[msg.sender].amount != 0) revert WithdrawalAlreadyPending();
        if (_collateral[msg.sender] < amount) revert InsufficientCollateral();

        _collateral[msg.sender] -= amount;
        uint64 unlockAt = uint64(block.timestamp) + WITHDRAWAL_LOCK_PERIOD;
        _pendingWithdrawals[msg.sender] = PendingWithdrawal({
            amount: amount,
            unlockAt: unlockAt
        });

        emit CollateralWithdrawalRequested(msg.sender, amount, unlockAt);
    }

    function finalizeCollateralWithdrawal() external override nonReentrant {
        PendingWithdrawal memory pending = _pendingWithdrawals[msg.sender];
        if (pending.amount == 0) revert NoPendingWithdrawal();
        if (block.timestamp < pending.unlockAt) revert WithdrawalLocked(pending.unlockAt);

        delete _pendingWithdrawals[msg.sender];

        (bool success, ) = payable(msg.sender).call{value: pending.amount}("");
        if (!success) revert EthTransferFailed();

        emit CollateralWithdrawn(msg.sender, pending.amount);
    }

    function settlePayment(
        PaymentAuthorization calldata auth,
        bytes calldata signature
    ) external override whenNotPaused returns (bool) {
        (bool ok, uint8 reason) = _validateAndSettle(auth, signature);
        if (!ok) revert AuthorizationRejected(reason);
        return true;
    }

    /**
     * @notice Settles a batch of offline authorizations. Invalid, expired, replayed,
     *         or under-collateralized authorizations emit OfflinePaymentRejected without
     *         blocking valid authorizations in the same batch.
     */
    function settleBatch(
        PaymentAuthorization[] calldata auths,
        bytes[] calldata signatures
    ) external override whenNotPaused returns (uint256 settledCount) {
        uint256 len = auths.length;
        if (len == 0 || len > MAX_BATCH_SIZE) revert InvalidBatchSize();
        if (len != signatures.length) revert ArrayLengthMismatch();

        for (uint256 i = 0; i < len; ++i) {
            (bool ok, uint8 reason) = _validateAndSettle(auths[i], signatures[i]);
            if (ok) {
                ++settledCount;
            } else {
                emit OfflinePaymentRejected(auths[i].payer, auths[i].nonce, reason);
            }
        }
    }

    /**
     * @notice Pull-payment withdrawal for payees who received settled offline payments.
     */
    function withdraw() external nonReentrant {
        uint256 amount = _withdrawableBalances[msg.sender];
        if (amount == 0) revert NothingToWithdraw();

        _withdrawableBalances[msg.sender] = 0;

        (bool success, ) = payable(msg.sender).call{value: amount}("");
        if (!success) revert EthTransferFailed();
    }

    function availableCollateral(address payer) external view override returns (uint256) {
        return _collateral[payer];
    }

    function withdrawableBalance(address account) external view returns (uint256) {
        return _withdrawableBalances[account];
    }

    function isNonceRedeemed(
        address payer,
        uint256 nonce
    ) external view override returns (bool) {
        return _redeemedNonces[payer][nonce];
    }

    function getSpendingPolicy(
        address payer
    ) external view returns (SpendingPolicy memory) {
        return _policies[payer];
    }

    function getSessionSigner(
        address payer,
        address sessionSigner
    ) external view returns (SessionSignerInfo memory) {
        return _sessionSigners[payer][sessionSigner];
    }

    function getPendingWithdrawal(
        address payer
    ) external view returns (PendingWithdrawal memory) {
        return _pendingWithdrawals[payer];
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    function _validateAndSettle(
        PaymentAuthorization calldata auth,
        bytes calldata signature
    ) private returns (bool, uint8) {
        if (
            auth.payer == address(0) ||
            auth.payee == address(0) ||
            auth.payee == auth.payer ||
            auth.amount == 0 ||
            auth.issuedAt > auth.expiresAt
        ) {
            return (false, REASON_INVALID_PARAMS);
        }

        if (auth.chainId != block.chainid || auth.verifyingContract != address(this)) {
            return (false, REASON_WRONG_CHAIN_OR_CONTRACT);
        }

        if (block.timestamp > auth.expiresAt) {
            return (false, REASON_EXPIRED);
        }

        if (_redeemedNonces[auth.payer][auth.nonce]) {
            return (false, REASON_NONCE_REDEEMED);
        }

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
        (address recovered, ECDSA.RecoverError recoverErr, ) = ECDSA.tryRecover(digest, signature);
        if (recoverErr != ECDSA.RecoverError.NoError || recovered == address(0)) {
            return (false, REASON_INVALID_SIGNATURE);
        }

        bool isDirectPayer = (recovered == auth.payer);
        if (!isDirectPayer) {
            SessionSignerInfo storage session = _sessionSigners[auth.payer][recovered];
            if (
                !session.active ||
                block.timestamp > session.expiresAt ||
                session.spent + auth.amount > session.spendingCap
            ) {
                return (false, REASON_INVALID_SIGNATURE);
            }
        }

        SpendingPolicy storage policy = _policies[auth.payer];
        if (policy.maxPerTx > 0 && auth.amount > policy.maxPerTx) {
            return (false, REASON_SPENDING_LIMIT_EXCEEDED);
        }
        if (
            policy.maxCumulativeOffline > 0 &&
            policy.cumulativeSpent + auth.amount > policy.maxCumulativeOffline
        ) {
            return (false, REASON_SPENDING_LIMIT_EXCEEDED);
        }

        if (_collateral[auth.payer] < auth.amount) {
            return (false, REASON_INSUFFICIENT_COLLATERAL);
        }

        // Effects (only after all validation checks pass)
        if (!isDirectPayer) {
            _sessionSigners[auth.payer][recovered].spent += auth.amount;
        }
        _redeemedNonces[auth.payer][auth.nonce] = true;
        _collateral[auth.payer] -= auth.amount;
        policy.cumulativeSpent += auth.amount;
        _withdrawableBalances[auth.payee] += auth.amount;

        emit OfflinePaymentSettled(
            auth.payer,
            auth.payee,
            auth.nonce,
            auth.requestId,
            auth.amount,
            msg.sender
        );

        return (true, 0);
    }
}
