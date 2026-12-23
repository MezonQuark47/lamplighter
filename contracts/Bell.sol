// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Bell
/// @notice Ring it and everybody on the street hears it. Like the wall, it is free for as long as its builder is lit.
contract Bell {
    uint256 public constant PAUSE = 1 minutes;

    uint256 public rings;
    mapping(address who => uint256 time) public rangAt;

    event Rang(address indexed who, uint256 number);

    error Wait(uint256 until);

    function ring() external {
        uint256 until = rangAt[msg.sender] + PAUSE;
        if (block.timestamp < until) revert Wait(until);
        rangAt[msg.sender] = block.timestamp;
        emit Rang(msg.sender, ++rings);
    }
}
