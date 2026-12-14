// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {RoomView, ChainView} from "./FaxDriftTypes.sol";

interface IStakedGame {
    function createStakedRoom(address host, bytes calldata data) external returns (uint256);
    function seatStaked(uint256 roomId, address player, bytes32 secret) external;
    function room(uint256 roomId) external view returns (RoomView memory);
    function roomStatus(uint256 roomId) external view returns (bool active, bool staked, uint64 fee, bytes32 paid);
    function seatsOf(uint256 roomId) external view returns (address[] memory);
    function chainsOf(uint256 roomId) external view returns (uint256[] memory);
    function chain(uint256 chainId) external view returns (ChainView memory);
    function roomRelay(uint256 roomId, address player) external view returns (uint256);
    function isBot(address account) external view returns (bool);
}

/**
 * @title Escrow for staked Fax Drift rooms, kept apart from the game's reward treasury.
 * @notice A seat is taken only after its stake is proven to have moved, so every seated player has
 *         paid. The highest relay score in the room takes the pot, ties split it. All money leaves
 *         through claim(), one recipient at a time.
 */
contract StakedRooms is ZamaEthereumConfig, ReentrancyGuardTransient {
    uint256 private constant FILL_WINDOW = 1 days;
    /// @dev Past the longest possible game (one day per round) plus a week to settle it.
    uint256 private constant STUCK_AFTER = 7 days;

    enum Status {
        Unknown,
        Open, // filling, or full and being played
        Closed // cancelled, settled or refunded
    }

    struct Table {
        Status status;
        uint8 seats;
        uint8 seated;
        uint40 createdAt;
        uint40 filledAt;
        uint64 stake;
        bytes32 inviteHash;
    }

    struct Entry {
        bytes32 paid; // pending ebool
        bytes32 secret;
    }

    IStakedGame public immutable game;
    IERC7984 public immutable token;

    mapping(uint256 => Table) public tables;
    mapping(uint256 => mapping(address => Entry)) public entries;
    mapping(uint256 => mapping(address => bool)) public seated;
    mapping(uint256 => mapping(address => uint256)) public owed;

    event StakedRoomCreated(uint256 indexed roomId, address indexed host, uint64 stake);
    event StakeRequested(uint256 indexed roomId, address indexed player, bytes32 paid);
    event StakeResolved(uint256 indexed roomId, address indexed player, bool paid, bool seated);
    event Cancelled(uint256 indexed roomId);
    event Settled(uint256 indexed roomId, uint256 bestScore, uint256 winners);
    event Claimed(uint256 indexed roomId, address indexed player, uint64 amount);

    error BadStake();
    error NotOpen();
    error Full();
    error AlreadyIn();
    error BadInvite();
    error BotsNotAllowed();
    error Inactive();
    error NoPayment();
    error BadCleartext();
    error TooEarly();
    error NotFull();
    error NotSettled();
    error UseSettle();
    error NothingOwed();

    constructor(IStakedGame game_, IERC7984 token_) {
        game = game_;
        token = token_;
    }

    function create(bytes calldata roomData, uint64 stake) external nonReentrant returns (uint256 roomId) {
        // the pot of a full table has to fit one token amount
        if (stake == 0 || stake > type(uint64).max / 12) revert BadStake();
        roomId = game.createStakedRoom(msg.sender, roomData);
        RoomView memory r = game.room(roomId);
        tables[roomId] = Table(Status.Open, r.seats, 0, uint40(block.timestamp), 0, stake, r.inviteHash);
        emit StakedRoomCreated(roomId, msg.sender, stake);
    }

    /// @notice The player's own wallet stakes, after making this contract a token operator.
    function enter(uint256 roomId, bytes32 secret) external nonReentrant {
        Table storage t = tables[roomId];
        if (t.status != Status.Open) revert NotOpen();
        if (t.seated == t.seats) revert Full();
        if (seated[roomId][msg.sender] || entries[roomId][msg.sender].paid != 0) revert AlreadyIn();
        if (t.inviteHash != 0 && keccak256(abi.encode(secret)) != t.inviteHash) revert BadInvite();
        if (game.isBot(msg.sender)) revert BotsNotAllowed();
        (bool active,,,) = game.roomStatus(roomId);
        if (!active) revert Inactive();

        euint64 amount = FHE.asEuint64(t.stake);
        FHE.allowTransient(amount, address(token));
        euint64 moved = token.confidentialTransferFrom(msg.sender, address(this), amount);
        ebool paid = FHE.eq(moved, t.stake);
        FHE.allowThis(paid);
        FHE.makePubliclyDecryptable(paid);
        entries[roomId][msg.sender] = Entry(ebool.unwrap(paid), secret);
        emit StakeRequested(roomId, msg.sender, ebool.unwrap(paid));
    }

    /**
     * @notice Anyone may deliver the public decryption. A proven stake takes a seat, or is owed back
     *         if the table filled or closed in the meantime.
     */
    function confirm(uint256 roomId, address player, bytes calldata cleartext, bytes calldata proof)
        external
        nonReentrant
    {
        Entry memory entry = entries[roomId][player];
        if (entry.paid == 0) revert NoPayment();
        if (cleartext.length != 32) revert BadCleartext();
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = entry.paid;
        FHE.checkSignatures(handles, cleartext, proof);
        delete entries[roomId][player];

        bool paid = abi.decode(cleartext, (bool));
        Table storage t = tables[roomId];
        bool take = paid && t.status == Status.Open && t.seated < t.seats && !game.isBot(player);
        if (take) {
            seated[roomId][player] = true;
            if (++t.seated == t.seats) t.filledAt = uint40(block.timestamp);
            game.seatStaked(roomId, player, entry.secret);
        } else if (paid) {
            owed[roomId][player] += t.stake;
        }
        emit StakeResolved(roomId, player, paid, take);
    }

    /// @notice A table that did not fill within a day can be closed by anyone; every stake is owed back.
    function cancel(uint256 roomId) external nonReentrant {
        Table storage t = tables[roomId];
        if (t.status != Status.Open) revert NotOpen();
        if (t.seated == t.seats) revert Full();
        if (block.timestamp <= t.createdAt + FILL_WINDOW) revert TooEarly();
        _refundAll(roomId, t);
    }

    function settle(uint256 roomId) external nonReentrant {
        Table storage t = tables[roomId];
        if (t.status != Status.Open) revert NotOpen();
        if (t.seated != t.seats) revert NotFull();
        if (!_allSettled(roomId)) revert NotSettled();
        t.status = Status.Closed;

        address[] memory players = game.seatsOf(roomId);
        uint256[] memory scores = new uint256[](players.length);
        uint256 best;
        uint256 winners;
        for (uint256 i = 0; i < players.length; ++i) {
            scores[i] = game.roomRelay(roomId, players[i]);
            if (scores[i] > best) (best, winners) = (scores[i], 1);
            else if (scores[i] == best) ++winners;
        }
        uint256 pot = uint256(t.stake) * players.length;
        uint256 share = pot / winners;
        uint256 dust = pot - share * winners;
        for (uint256 i = 0; i < players.length; ++i) {
            if (scores[i] != best) continue;
            owed[roomId][players[i]] += share + dust;
            dust = 0;
        }
        emit Settled(roomId, best, winners);
    }

    /// @notice Escape hatch for a full table whose chains can never settle.
    function refundStuck(uint256 roomId) external nonReentrant {
        Table storage t = tables[roomId];
        if (t.status != Status.Open) revert NotOpen();
        if (t.seated != t.seats) revert NotFull();
        if (block.timestamp <= t.filledAt + uint256(t.seats) * 1 days + STUCK_AFTER) revert TooEarly();
        if (_allSettled(roomId)) revert UseSettle();
        _refundAll(roomId, t);
    }

    /// @notice Sends what a player is owed to that player. A failing token leaves the debt in place.
    function claim(uint256 roomId, address player) external nonReentrant {
        uint256 amount = owed[roomId][player];
        if (amount == 0) revert NothingOwed();
        owed[roomId][player] = 0;
        euint64 value = FHE.asEuint64(uint64(amount));
        FHE.allowTransient(value, address(token));
        token.confidentialTransfer(player, value);
        emit Claimed(roomId, player, uint64(amount));
    }

    function _refundAll(uint256 roomId, Table storage t) private {
        t.status = Status.Closed;
        address[] memory players = game.seatsOf(roomId);
        for (uint256 i = 0; i < players.length; ++i) {
            owed[roomId][players[i]] += t.stake;
        }
        emit Cancelled(roomId);
    }

    function _allSettled(uint256 roomId) private view returns (bool) {
        uint256[] memory chains = game.chainsOf(roomId);
        for (uint256 i = 0; i < chains.length; ++i) {
            if (!game.chain(chains[i]).settled) return false;
        }
        return true;
    }
}
