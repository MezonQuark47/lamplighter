// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Builders} from "./Builders.sol";

/// @title Pool
/// @notice One sponsor's stake, lent out to the builders the public already lights. The sponsor chooses who may sit
///         at the table, the public decides how much each one gets, and the TRX goes back to the sponsor whenever the
///         sponsor asks for it. Nobody else's TRX is ever in here.
contract Pool {
    uint256 private constant ENERGY = 1;
    uint256 private constant TRX = 1 trx;

    uint256 public constant SEATS = 20;
    /// @notice Per cent of the vote rewards that goes to the keeper of the street. The rest goes to the builders.
    uint256 public constant FEE = 5;

    Builders public immutable builders;
    address payable public immutable sponsor;
    address payable public immutable keeper;
    /// @notice Shortest time between two splits, in seconds.
    uint256 public immutable rest;

    address public validator;
    uint256 public splitAt;
    /// @notice Vote rewards collected but not handed out yet, in sun.
    uint256 public pot;

    uint256[] private seats;
    /// @dev The least backing seen since the last split.
    mapping(uint256 id => uint256 backing) private least;

    struct Seat {
        uint256 id;
        uint256 backing;
        uint256 steady;
        uint256 lent;
    }

    struct Table {
        address sponsor;
        address validator;
        uint256 staked;
        uint256 rewards;
        uint256 next;
        uint256 rest;
        Seat[] seats;
    }

    event Funded(uint256 amount);
    event Voted(address validator, uint256 votes);
    event Seated(uint256 indexed id, bool seated);
    event Lit(uint256 indexed id, uint256 lent, uint256 paid);
    event Leaving(uint256 amount, uint256 readyAt);
    event Taken(uint256 amount);

    error OnlySponsor();
    error WholeTrxOnly();
    error BadSeat();
    error TooSoon(uint256 next);
    error NothingYet();
    error NotPaid();

    modifier onlySponsor() {
        if (msg.sender != sponsor) revert OnlySponsor();
        _;
    }

    constructor(Builders builders_, address payable sponsor_, address payable keeper_, address validator_, uint256 rest_) {
        builders = builders_;
        sponsor = sponsor_;
        keeper = keeper_;
        validator = validator_;
        rest = rest_;
    }

    /// @notice Stake TRX. It makes energy and earns vote rewards from the next split on.
    function fund() external payable onlySponsor {
        _whole(msg.value);
        freezebalancev2(msg.value, ENERGY);
        _vote();
        emit Funded(msg.value);
    }

    function choose(address validator_) external onlySponsor {
        validator = validator_;
        if (staked() >= TRX) _vote();
    }

    function seat(uint256 id) external onlySponsor {
        (address payable account, bool closed) = builders.accountOf(id);
        if (closed || seats.length == SEATS) revert BadSeat();
        for (uint256 i; i < seats.length; i++) {
            if (seats[i] == id) revert BadSeat();
        }
        seats.push(id);
        least[id] = _backing(account);
        emit Seated(id, true);
    }

    function unseat(uint256 id) external onlySponsor {
        uint256 last = seats.length;
        uint256 i;
        while (i < last && seats[i] != id) i++;
        if (i == last) revert BadSeat();
        seats[i] = seats[last - 1];
        seats.pop();
        (address payable account,) = builders.accountOf(id);
        uint256 lent = _lent(account);
        if (lent > 0) account.unDelegateResource(lent, ENERGY);
        emit Seated(id, false);
    }

    /// @notice Write down what every seat is backed with now, if that is less than before. Whoever thinks a builder
    ///         only borrows energy for the hour of the split calls this at any other hour.
    function look() external {
        for (uint256 i; i < seats.length; i++) {
            (address payable account,) = builders.accountOf(seats[i]);
            uint256 backing = _backing(account);
            if (backing < least[seats[i]]) least[seats[i]] = backing;
        }
    }

    /// @notice Share the energy and the rewards out again. Anyone may call this, once per `rest`.
    /// @dev A share grows with the square root of the least backing seen since the last split, so four times the
    ///      backing brings twice the energy. With no backing anywhere everybody gets the same.
    function split() external {
        if (block.timestamp < splitAt + rest) revert TooSoon(splitAt + rest);
        splitAt = block.timestamp;
        _collect();

        uint256 n = seats.length;
        address payable[] memory account = new address payable[](n);
        uint256[] memory share = new uint256[](n);
        uint256 all;
        for (uint256 i; i < n; i++) {
            uint256 id = seats[i];
            bool closed;
            (account[i], closed) = builders.accountOf(id);
            uint256 backing = _backing(account[i]);
            if (!closed) share[i] = 1 + _sqrt(backing < least[id] ? backing : least[id]);
            least[id] = backing;
            all += share[i];
        }
        if (all == 0) all = 1;

        // Take back first, so that what comes free can be lent in the same go.
        uint256 whole = staked();
        for (uint256 i; i < n; i++) {
            uint256 due = (whole * share[i]) / all;
            uint256 lent = _lent(account[i]);
            if (lent >= due + TRX || (due == 0 && lent > 0)) account[i].unDelegateResource(lent - due, ENERGY);
        }
        uint256 give = pot;
        for (uint256 i; i < n; i++) {
            _lend(account[i], (whole * share[i]) / all);
            uint256 part = (give * share[i]) / all;
            if (part > 0 && account[i].send(part)) pot -= part;
            else part = 0;
            emit Lit(seats[i], _lent(account[i]), part);
        }
    }

    /// @notice Start taking TRX out. Energy is called back from the builders as far as needed.
    function leave(uint256 amount) external onlySponsor {
        _whole(amount);
        uint256 free = address(this).unfreezableBalanceV2(ENERGY);
        for (uint256 i; free < amount && i < seats.length; i++) {
            (address payable account,) = builders.accountOf(seats[i]);
            uint256 back = _lent(account);
            if (back > amount - free) back = amount - free;
            if (back > 0) account.unDelegateResource(back, ENERGY);
            free += back;
        }
        unfreezebalancev2(amount, ENERGY);
        emit Leaving(amount, block.timestamp + chain.unfreezeDelayDays * 1 days);
    }

    /// @notice Send the sponsor what has finished unstaking. Anyone may call this, the TRX has one place to go.
    function take() external {
        withdrawexpireunfreeze();
        uint256 amount = address(this).balance - pot;
        if (amount == 0) revert NothingYet();
        emit Taken(amount);
        (bool paid,) = sponsor.call{value: amount}("");
        if (!paid) revert NotPaid();
    }

    /// @notice Everything the sponsor has staked in here, lent out or not.
    function staked() public view returns (uint256) {
        return address(this).unfreezableBalanceV2(ENERGY) + address(this).totalDelegatedResource(ENERGY);
    }

    /// @notice Everything there is to show about the pool. `rewards` is what the next split has to hand out.
    function table() external view returns (Table memory) {
        Seat[] memory found = new Seat[](seats.length);
        for (uint256 i; i < found.length; i++) {
            (address payable account,) = builders.accountOf(seats[i]);
            uint256 backing = _backing(account);
            uint256 before = least[seats[i]];
            found[i] = Seat(seats[i], backing, backing < before ? backing : before, _lent(account));
        }
        uint256 rewards = pot + (rewardBalance() * (100 - FEE)) / 100;
        return Table(sponsor, validator, staked(), rewards, splitAt + rest, rest, found);
    }

    function _collect() private {
        uint256 got = withdrawreward();
        uint256 fee = (got * FEE) / 100;
        if (fee > 0 && !keeper.send(fee)) fee = 0;
        pot += got - fee;
    }

    function _lend(address payable account, uint256 due) private {
        uint256 lent = _lent(account);
        if (due < lent + TRX) return;
        // Energy a builder's users spent today comes back spent, and TRON does not let that part be lent again until
        // it has recovered. The next split picks up what is missing.
        uint256 free = address(this).delegatableResource(ENERGY);
        uint256 more = due - lent;
        if (more > free) more = free > TRX ? free - TRX : 0;
        if (more >= TRX) account.delegateResource(more, ENERGY);
    }

    function _vote() private {
        address[] memory who = new address[](1);
        uint256[] memory votes = new uint256[](1);
        who[0] = validator;
        votes[0] = staked() / TRX;
        vote(who, votes);
        emit Voted(validator, votes[0]);
    }

    /// @dev What everybody but this pool lends an account.
    function _backing(address account) private view returns (uint256) {
        return account.totalAcquiredResource(ENERGY) - _lent(account);
    }

    function _lent(address account) private view returns (uint256) {
        return account.resourceV2(address(this), ENERGY);
    }

    function _whole(uint256 amount) private pure {
        if (amount < TRX || amount % TRX != 0) revert WholeTrxOnly();
    }

    function _sqrt(uint256 x) private pure returns (uint256 y) {
        if (x == 0) return 0;
        y = x;
        uint256 z = (x + 1) / 2;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
    }
}
