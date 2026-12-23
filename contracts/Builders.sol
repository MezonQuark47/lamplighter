// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title Builders
/// @notice A street of builders. People light a builder by lending it the energy of their staked TRX. That is an
///         ordinary TRON transaction from wallet to wallet, so this contract never holds, moves or asks for TRX.
///         It keeps the builders' pages and looks the loans up where TRON records them.
contract Builders {
    uint256 private constant ENERGY = 1;
    uint256 private constant TRX = 1 trx;
    uint256 public constant MOST_PERKS = 3;

    struct Perk {
        uint64 least; // sun lent
        string text;
    }

    struct Builder {
        // Borrows the energy. TRON charges a contract's users to the account that deployed it, so this has to be
        // the account that deployed `work`. A contract cannot check that, the site does.
        address payable account;
        uint40 since;
        uint40 spoke;
        bool closed;
        address work;
        string name;
        string line;
        string link;
    }

    struct Page {
        uint256 id;
        uint256 lent;
        uint256 yours;
        Builder builder;
        Perk[] perks;
    }

    Builder[] private list;
    mapping(uint256 id => Perk[]) private perks;
    /// @notice The page of an account. Pages are numbered from 1, 0 means there is none.
    mapping(address account => uint256 id) public idOf;

    event Opened(uint256 indexed id, address indexed account, string name);
    event Edited(uint256 indexed id);
    event Offered(uint256 indexed id, uint64[] least, string[] text);
    event News(uint256 indexed id, string text);
    event Closed(uint256 indexed id, bool closed);

    error OnlyPlainAccounts();
    error AlreadyOpen();
    error NoPage();
    error BadText();
    error NotAContract();
    error BadPerks();

    /// @notice Open a page. Energy can only be lent to a plain account, so a contract cannot have one.
    function open(string calldata name, string calldata line, string calldata link, address work)
        external
        returns (uint256 id)
    {
        if (msg.sender != tx.origin) revert OnlyPlainAccounts();
        if (idOf[msg.sender] != 0) revert AlreadyOpen();
        _check(name, line, link, work);

        uint40 today = uint40(block.timestamp);
        list.push(Builder(payable(msg.sender), today, today, false, work, name, line, link));
        id = list.length;
        idOf[msg.sender] = id;
        emit Opened(id, msg.sender, name);
    }

    function edit(string calldata name, string calldata line, string calldata link, address work) external {
        _check(name, line, link, work);
        uint256 id = _mine();
        Builder storage builder = list[id - 1];
        builder.name = name;
        builder.line = line;
        builder.link = link;
        builder.work = work;
        emit Edited(id);
    }

    /// @notice What people get for lending at least so much. Any contract can read it back with `tierOf`.
    function offer(uint64[] calldata least, string[] calldata text) external {
        uint256 id = _mine();
        if (least.length != text.length || least.length > MOST_PERKS) revert BadPerks();
        delete perks[id];
        for (uint256 i; i < least.length; i++) {
            if (least[i] < TRX || (i > 0 && least[i] <= least[i - 1])) revert BadPerks();
            _fits(text[i], 1, 120);
            perks[id].push(Perk(least[i], text[i]));
        }
        emit Offered(id, least, text);
    }

    /// @notice Tell the people who light you what you did. The street shows how long a builder has been silent.
    function say(string calldata text) external {
        uint256 id = _mine();
        _fits(text, 1, 280);
        list[id - 1].spoke = uint40(block.timestamp);
        emit News(id, text);
    }

    function close(bool closed) external {
        uint256 id = _mine();
        list[id - 1].closed = closed;
        emit Closed(id, closed);
    }

    function count() external view returns (uint256) {
        return list.length;
    }

    /// @notice A stretch of the street, with what `who` lends to each builder in it.
    function pages(uint256 from, uint256 most, address who) external view returns (Page[] memory found) {
        uint256 last = from + most - 1;
        if (last > list.length) last = list.length;
        if (from == 0 || from > last) return found;
        found = new Page[](last - from + 1);
        for (uint256 id = from; id <= last; id++) {
            found[id - from] = Page(id, lentTo(id), lentBy(id, who), list[id - 1], perks[id]);
        }
    }

    function accountOf(uint256 id) public view returns (address payable account, bool closed) {
        if (id == 0 || id > list.length) revert NoPage();
        Builder storage builder = list[id - 1];
        return (builder.account, builder.closed);
    }

    /// @notice Sun whose energy is lent to a builder right now, by everyone together.
    function lentTo(uint256 id) public view returns (uint256) {
        (address payable account,) = accountOf(id);
        return account.totalAcquiredResource(ENERGY);
    }

    /// @notice What one account lends a builder. A builder's own stake counts as 0: asked about an account itself,
    ///         TRON answers with what it has staked, and that is not somebody lighting the lamp.
    function lentBy(uint256 id, address who) public view returns (uint256) {
        (address payable account,) = accountOf(id);
        return who == account ? 0 : account.resourceV2(who, ENERGY);
    }

    function shares(uint256 id, address[] calldata who) external view returns (uint256[] memory lent) {
        lent = new uint256[](who.length);
        for (uint256 i; i < who.length; i++) lent[i] = lentBy(id, who[i]);
    }

    /// @notice How many of a builder's promises somebody has reached: 0 to 3.
    function tierOf(uint256 id, address who) external view returns (uint256 tier) {
        uint256 lent = lentBy(id, who);
        Perk[] storage promised = perks[id];
        while (tier < promised.length && lent >= promised[tier].least) tier++;
    }

    function _mine() private view returns (uint256 id) {
        id = idOf[msg.sender];
        if (id == 0) revert NoPage();
    }

    function _check(string calldata name, string calldata line, string calldata link, address work) private view {
        _fits(name, 2, 40);
        _fits(line, 1, 160);
        _fits(link, 0, 120);
        if (work != address(0) && work.code.length == 0) revert NotAContract();
    }

    function _fits(string calldata text, uint256 least, uint256 most) private pure {
        uint256 length = bytes(text).length;
        if (length < least || length > most) revert BadText();
    }
}
