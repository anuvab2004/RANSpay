// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title IEscrow
 * @notice Interface for conditional peer-to-peer escrow agreements with arbiter dispute resolution.
 */
interface IEscrow {
    enum EscrowState {
        CREATED,
        FUNDED,
        RELEASED,
        DISPUTED,
        REFUNDED,
        CANCELLED
    }

    struct EscrowAgreement {
        uint256 id;
        address payer;
        address payee;
        address arbiter;
        uint256 amount;
        uint64 createdAt;
        uint64 deadline;
        bool delivered;
        EscrowState state;
        bytes32 termsHash;
    }

    event EscrowCreated(
        uint256 indexed escrowId,
        address indexed payer,
        address indexed payee,
        address arbiter,
        uint64 deadline,
        bytes32 termsHash
    );
    event EscrowFunded(uint256 indexed escrowId, address indexed payer, uint256 amount);
    event DeliveryMarked(uint256 indexed escrowId, address indexed payee, uint64 timestamp);
    event EscrowReleased(uint256 indexed escrowId, address indexed payee, uint256 amount);
    event EscrowDisputed(uint256 indexed escrowId, address indexed raisedBy, uint64 timestamp);
    event DisputeResolved(
        uint256 indexed escrowId,
        address indexed arbiter,
        bool releasedToPayee,
        uint256 amount
    );
    event EscrowRefunded(uint256 indexed escrowId, address indexed payer, uint256 amount);
    event EscrowCancelled(uint256 indexed escrowId, address indexed payer);
    event Withdrawn(address indexed account, uint256 amount);

    function createEscrow(
        address payee,
        address arbiter,
        uint64 deadline,
        bytes32 termsHash
    ) external returns (uint256 escrowId);

    function fundEscrow(uint256 escrowId) external payable;

    function cancelEscrow(uint256 escrowId) external;

    function markDelivered(uint256 escrowId) external;

    function releaseFunds(uint256 escrowId) external;

    function raiseDispute(uint256 escrowId) external;

    function resolveDispute(uint256 escrowId, bool releaseToPayee) external;

    function claimRefund(uint256 escrowId) external;

    function withdraw() external;

    function getEscrow(uint256 escrowId) external view returns (EscrowAgreement memory);

    function withdrawableBalance(address account) external view returns (uint256);
}
