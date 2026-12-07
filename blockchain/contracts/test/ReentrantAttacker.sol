// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IP2PPayment} from "../interfaces/IP2PPayment.sol";
import {IEscrow} from "../interfaces/IEscrow.sol";

/**
 * @title ReentrantAttacker
 * @notice Test-only contract used to verify ReentrancyGuard on P2PPayment and Escrow withdrawals.
 */
contract ReentrantAttacker {
    IP2PPayment public p2p;
    IEscrow public escrow;
    uint256 public attackCount;
    bool public attackingP2P;

    constructor(address p2pAddress, address escrowAddress) {
        p2p = IP2PPayment(p2pAddress);
        escrow = IEscrow(escrowAddress);
    }

    function markEscrowDelivered(uint256 escrowId) external {
        escrow.markDelivered(escrowId);
    }

    function attackP2PWithdraw() external {
        attackingP2P = true;
        attackCount = 0;
        p2p.withdraw();
    }

    function attackEscrowWithdraw() external {
        attackingP2P = false;
        attackCount = 0;
        escrow.withdraw();
    }

    receive() external payable {
        if (attackCount < 2) {
            attackCount++;
            if (attackingP2P) {
                p2p.withdraw();
            } else {
                escrow.withdraw();
            }
        }
    }
}
