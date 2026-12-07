// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title IAccessManager
 * @notice Centralized role-based access control and emergency pause interface.
 *         Administrative roles MUST NOT grant arbitrary withdrawal of user funds.
 */
interface IAccessManager {
    function isAdmin(address account) external view returns (bool);

    function isArbiter(address account) external view returns (bool);

    function isRelayer(address account) external view returns (bool);

    function isPauser(address account) external view returns (bool);

    function paused() external view returns (bool);
}
