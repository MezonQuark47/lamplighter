// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Builders} from "./Builders.sol";

/// @title Wall
/// @notice A wall to write on. It is deployed so that its builder pays the energy of everyone who writes, and that
///         energy comes from the people who light the builder. The notes live in the event log: keeping them in
///         storage would cost the people who pay about five times as much.
contract Wall {
    /// @notice Writing costs the writer nothing, so nobody may write twice in a row.
    uint256 public constant PAUSE = 10 minutes;

    Builders public immutable builders;
    address public immutable builder;
    mapping(address who => uint256 time) public wroteAt;

    /// @param lamp The writer's tier with this builder at the moment of writing.
    event Wrote(address indexed who, uint256 lamp, string text);

    error BadText();
    error Wait(uint256 until);

    constructor(Builders builders_) {
        builders = builders_;
        builder = msg.sender;
    }

    function write(string calldata text) external {
        uint256 length = bytes(text).length;
        if (length == 0 || length > 140) revert BadText();
        uint256 until = wroteAt[msg.sender] + PAUSE;
        if (block.timestamp < until) revert Wait(until);
        wroteAt[msg.sender] = block.timestamp;

        uint256 id = builders.idOf(builder);
        emit Wrote(msg.sender, id == 0 ? 0 : builders.tierOf(id, msg.sender), text);
    }
}
