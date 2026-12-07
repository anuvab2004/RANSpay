// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IAccessManager} from "./interfaces/IAccessManager.sol";
import {IEscrow} from "./interfaces/IEscrow.sol";

/**
 * @title Escrow
 * @notice Conditional peer-to-peer ETH escrow with explicit state transitions,
 *         authorized arbiter dispute resolution, deadline refunds, and pull-payment withdrawals.
 */
contract Escrow is ReentrancyGuard, IEscrow {
    IAccessManager public immutable accessManager;
    uint64 public immutable disputeGracePeriod;

    uint256 private _nextEscrowId = 1;
    mapping(uint256 => EscrowAgreement) private _escrows;
    mapping(address => uint256) private _withdrawableBalances;

    error SystemPaused();
    error InvalidAccessManager();
    error InvalidParty();
    error ArbiterNotAuthorized();
    error InvalidDeadline();
    error EscrowNotFound();
    error InvalidState(EscrowState expected, EscrowState actual);
    error UnauthorizedCaller();
    error ZeroAmount();
    error DeadlinePassed();
    error RefundNotYetEligible();
    error NothingToWithdraw();
    error EthTransferFailed();

    modifier whenNotPaused() {
        if (accessManager.paused()) revert SystemPaused();
        _;
    }

    constructor(address accessManagerAddress, uint64 _disputeGracePeriod) {
        if (accessManagerAddress == address(0)) revert InvalidAccessManager();
        accessManager = IAccessManager(accessManagerAddress);
        disputeGracePeriod = _disputeGracePeriod;
    }

    function createEscrow(
        address payee,
        address arbiter,
        uint64 deadline,
        bytes32 termsHash
    ) external override whenNotPaused returns (uint256 escrowId) {
        if (payee == address(0) || arbiter == address(0)) revert InvalidParty();
        if (payee == msg.sender || arbiter == msg.sender || arbiter == payee) {
            revert InvalidParty();
        }
        if (!accessManager.isArbiter(arbiter)) revert ArbiterNotAuthorized();
        if (deadline <= block.timestamp) revert InvalidDeadline();

        escrowId = _nextEscrowId++;
        _escrows[escrowId] = EscrowAgreement({
            id: escrowId,
            payer: msg.sender,
            payee: payee,
            arbiter: arbiter,
            amount: 0,
            createdAt: uint64(block.timestamp),
            deadline: deadline,
            delivered: false,
            state: EscrowState.CREATED,
            termsHash: termsHash
        });

        emit EscrowCreated(escrowId, msg.sender, payee, arbiter, deadline, termsHash);
    }

    function fundEscrow(uint256 escrowId) external payable override whenNotPaused {
        EscrowAgreement storage escrow = _getExistingEscrow(escrowId);
        if (escrow.state != EscrowState.CREATED) {
            revert InvalidState(EscrowState.CREATED, escrow.state);
        }
        if (msg.sender != escrow.payer) revert UnauthorizedCaller();
        if (block.timestamp >= escrow.deadline) revert DeadlinePassed();
        if (msg.value == 0) revert ZeroAmount();

        escrow.amount = msg.value;
        escrow.state = EscrowState.FUNDED;

        emit EscrowFunded(escrowId, msg.sender, msg.value);
    }

    function cancelEscrow(uint256 escrowId) external override {
        EscrowAgreement storage escrow = _getExistingEscrow(escrowId);
        if (escrow.state != EscrowState.CREATED) {
            revert InvalidState(EscrowState.CREATED, escrow.state);
        }
        if (msg.sender != escrow.payer) revert UnauthorizedCaller();

        escrow.state = EscrowState.CANCELLED;
        emit EscrowCancelled(escrowId, msg.sender);
    }

    function markDelivered(uint256 escrowId) external override whenNotPaused {
        EscrowAgreement storage escrow = _getExistingEscrow(escrowId);
        if (escrow.state != EscrowState.FUNDED) {
            revert InvalidState(EscrowState.FUNDED, escrow.state);
        }
        if (msg.sender != escrow.payee) revert UnauthorizedCaller();

        escrow.delivered = true;
        emit DeliveryMarked(escrowId, msg.sender, uint64(block.timestamp));
    }

    function releaseFunds(uint256 escrowId) external override whenNotPaused {
        EscrowAgreement storage escrow = _getExistingEscrow(escrowId);
        if (escrow.state != EscrowState.FUNDED) {
            revert InvalidState(EscrowState.FUNDED, escrow.state);
        }
        if (msg.sender != escrow.payer) revert UnauthorizedCaller();

        uint256 amount = escrow.amount;
        escrow.state = EscrowState.RELEASED;
        _withdrawableBalances[escrow.payee] += amount;

        emit EscrowReleased(escrowId, escrow.payee, amount);
    }

    function raiseDispute(uint256 escrowId) external override whenNotPaused {
        EscrowAgreement storage escrow = _getExistingEscrow(escrowId);
        if (escrow.state != EscrowState.FUNDED) {
            revert InvalidState(EscrowState.FUNDED, escrow.state);
        }
        if (msg.sender != escrow.payer && msg.sender != escrow.payee) {
            revert UnauthorizedCaller();
        }

        escrow.state = EscrowState.DISPUTED;
        emit EscrowDisputed(escrowId, msg.sender, uint64(block.timestamp));
    }

    function resolveDispute(
        uint256 escrowId,
        bool releaseToPayee
    ) external override whenNotPaused {
        EscrowAgreement storage escrow = _getExistingEscrow(escrowId);
        if (escrow.state != EscrowState.DISPUTED) {
            revert InvalidState(EscrowState.DISPUTED, escrow.state);
        }
        if (msg.sender != escrow.arbiter || !accessManager.isArbiter(msg.sender)) {
            revert UnauthorizedCaller();
        }

        uint256 amount = escrow.amount;
        if (releaseToPayee) {
            escrow.state = EscrowState.RELEASED;
            _withdrawableBalances[escrow.payee] += amount;
        } else {
            escrow.state = EscrowState.REFUNDED;
            _withdrawableBalances[escrow.payer] += amount;
        }

        emit DisputeResolved(escrowId, msg.sender, releaseToPayee, amount);
    }

    /**
     * @notice Allows the payer to reclaim locked funds after expiration.
     *         - For FUNDED escrows: eligible once block.timestamp > deadline.
     *         - For DISPUTED escrows: eligible once block.timestamp > deadline + disputeGracePeriod,
     *           ensuring funds cannot remain permanently locked if an arbiter is unresponsive.
     */
    function claimRefund(uint256 escrowId) external override {
        EscrowAgreement storage escrow = _getExistingEscrow(escrowId);
        if (msg.sender != escrow.payer) revert UnauthorizedCaller();

        if (escrow.state == EscrowState.FUNDED) {
            if (block.timestamp <= escrow.deadline) revert RefundNotYetEligible();
        } else if (escrow.state == EscrowState.DISPUTED) {
            if (block.timestamp <= escrow.deadline + disputeGracePeriod) {
                revert RefundNotYetEligible();
            }
        } else {
            revert InvalidState(EscrowState.FUNDED, escrow.state);
        }

        uint256 amount = escrow.amount;
        escrow.state = EscrowState.REFUNDED;
        _withdrawableBalances[escrow.payer] += amount;

        emit EscrowRefunded(escrowId, escrow.payer, amount);
    }

    function withdraw() external override nonReentrant {
        uint256 amount = _withdrawableBalances[msg.sender];
        if (amount == 0) revert NothingToWithdraw();

        _withdrawableBalances[msg.sender] = 0;

        (bool success, ) = payable(msg.sender).call{value: amount}("");
        if (!success) revert EthTransferFailed();

        emit Withdrawn(msg.sender, amount);
    }

    function getEscrow(uint256 escrowId) external view override returns (EscrowAgreement memory) {
        return _getExistingEscrow(escrowId);
    }

    function withdrawableBalance(address account) external view override returns (uint256) {
        return _withdrawableBalances[account];
    }

    function totalEscrows() external view returns (uint256) {
        return _nextEscrowId - 1;
    }

    function _getExistingEscrow(
        uint256 escrowId
    ) private view returns (EscrowAgreement storage escrow) {
        escrow = _escrows[escrowId];
        if (escrow.id == 0) revert EscrowNotFound();
    }
}
