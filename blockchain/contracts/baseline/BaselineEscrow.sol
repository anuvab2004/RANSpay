// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IAccessManager} from "../interfaces/IAccessManager.sol";
import {IEscrow} from "../interfaces/IEscrow.sol";

/**
 * @title BaselineEscrow
 * @notice Unoptimized baseline version of Escrow.sol with equivalent security & state machine
 *         used for gas comparison research (string require errors, unpacked uint256 fields,
 *         redundant SLOADs, and on-chain ID list tracking).
 */
contract BaselineEscrow is ReentrancyGuard {
    struct BaselineAgreement {
        uint256 id;
        address payer;
        address payee;
        address arbiter;
        uint256 amount;
        uint256 createdAt;
        uint256 deadline;
        bool delivered;
        IEscrow.EscrowState state;
        bytes32 termsHash;
    }

    IAccessManager public accessManager;
    uint256 public disputeGracePeriod;
    uint256 public nextEscrowId = 1;
    mapping(uint256 => BaselineAgreement) public escrows;
    mapping(address => uint256) public withdrawableBalances;
    uint256[] public allEscrowIds;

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
    event Withdrawn(address indexed account, uint256 amount);

    constructor(address accessManagerAddress, uint256 _disputeGracePeriod) {
        require(accessManagerAddress != address(0), "Invalid access manager");
        accessManager = IAccessManager(accessManagerAddress);
        disputeGracePeriod = _disputeGracePeriod;
    }

    function createEscrow(
        address payee,
        address arbiter,
        uint64 deadline,
        bytes32 termsHash
    ) external returns (uint256) {
        require(!accessManager.paused(), "System is paused");
        require(payee != address(0) && arbiter != address(0), "Invalid party address");
        require(payee != msg.sender && arbiter != msg.sender && arbiter != payee, "Duplicate party");
        require(accessManager.isArbiter(arbiter), "Arbiter is not authorized");
        require(deadline > block.timestamp, "Deadline must be in the future");

        uint256 escrowId = nextEscrowId;
        nextEscrowId = nextEscrowId + 1;

        escrows[escrowId] = BaselineAgreement({
            id: escrowId,
            payer: msg.sender,
            payee: payee,
            arbiter: arbiter,
            amount: 0,
            createdAt: block.timestamp,
            deadline: deadline,
            delivered: false,
            state: IEscrow.EscrowState.CREATED,
            termsHash: termsHash
        });
        allEscrowIds.push(escrowId);

        emit EscrowCreated(escrowId, msg.sender, payee, arbiter, deadline, termsHash);
        return escrowId;
    }

    function fundEscrow(uint256 escrowId) external payable {
        require(!accessManager.paused(), "System is paused");
        require(escrows[escrowId].id != 0, "Escrow not found");
        require(escrows[escrowId].state == IEscrow.EscrowState.CREATED, "Invalid state");
        require(msg.sender == escrows[escrowId].payer, "Only payer can fund");
        require(block.timestamp < escrows[escrowId].deadline, "Deadline already passed");
        require(msg.value > 0, "Amount must be positive");

        escrows[escrowId].amount = msg.value;
        escrows[escrowId].state = IEscrow.EscrowState.FUNDED;
        emit EscrowFunded(escrowId, msg.sender, msg.value);
    }

    function markDelivered(uint256 escrowId) external {
        require(!accessManager.paused(), "System is paused");
        require(escrows[escrowId].id != 0, "Escrow not found");
        require(escrows[escrowId].state == IEscrow.EscrowState.FUNDED, "Invalid state");
        require(msg.sender == escrows[escrowId].payee, "Only payee can mark delivered");

        escrows[escrowId].delivered = true;
        emit DeliveryMarked(escrowId, msg.sender, uint64(block.timestamp));
    }

    function releaseFunds(uint256 escrowId) external {
        require(!accessManager.paused(), "System is paused");
        require(escrows[escrowId].id != 0, "Escrow not found");
        require(escrows[escrowId].state == IEscrow.EscrowState.FUNDED, "Invalid state");
        require(msg.sender == escrows[escrowId].payer, "Only payer can release");

        escrows[escrowId].state = IEscrow.EscrowState.RELEASED;
        withdrawableBalances[escrows[escrowId].payee] =
            withdrawableBalances[escrows[escrowId].payee] +
            escrows[escrowId].amount;

        emit EscrowReleased(escrowId, escrows[escrowId].payee, escrows[escrowId].amount);
    }

    function withdraw() external nonReentrant {
        uint256 amount = withdrawableBalances[msg.sender];
        require(amount > 0, "Nothing to withdraw");
        withdrawableBalances[msg.sender] = 0;

        (bool success, ) = payable(msg.sender).call{value: amount}("");
        require(success, "ETH transfer failed");
        emit Withdrawn(msg.sender, amount);
    }
}
