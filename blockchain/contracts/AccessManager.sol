// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {IAccessManager} from "./interfaces/IAccessManager.sol";

/**
 * @title AccessManager
 * @notice Centralized role-based access control and emergency pause registry.
 *         Administrative roles control operational permissions and emergency pauses
 *         but never have custody or withdrawal rights over user funds.
 */
contract AccessManager is AccessControl, Pausable, IAccessManager {
    bytes32 public constant ARBITER_ROLE = keccak256("ARBITER_ROLE");
    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    error ZeroAddressNotAllowed();

    constructor(address initialAdmin) {
        if (initialAdmin == address(0)) revert ZeroAddressNotAllowed();

        _grantRole(DEFAULT_ADMIN_ROLE, initialAdmin);
        _grantRole(PAUSER_ROLE, initialAdmin);
    }

    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    function isAdmin(address account) external view override returns (bool) {
        return hasRole(DEFAULT_ADMIN_ROLE, account);
    }

    function isArbiter(address account) external view override returns (bool) {
        return hasRole(ARBITER_ROLE, account);
    }

    function isRelayer(address account) external view override returns (bool) {
        return hasRole(RELAYER_ROLE, account);
    }

    function isPauser(address account) external view override returns (bool) {
        return hasRole(PAUSER_ROLE, account);
    }

    function paused() public view override(Pausable, IAccessManager) returns (bool) {
        return super.paused();
    }
}
