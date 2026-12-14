// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

uint8 constant KIND_CREATE_ROOM = 1;
uint8 constant KIND_JOIN_ROOM = 2;
uint8 constant KIND_TAKE_TURN = 3;
uint8 constant KIND_SKIP_TURN = 4;
uint8 constant KIND_SUBMIT_WORDS = 5;
uint8 constant KIND_SUBMIT_DRAWING = 6;
uint8 constant KIND_CREATE_TEAM_ROOM = 7;
uint8 constant KIND_SUBMIT_CODE = 8;

/// @dev A drawing takes at most this many readers: the main one and two side readers.
uint8 constant MAX_READERS = 3;
/// @dev Readers of one drawing in an Odd One Out pool; more would not fit one public decryption.
uint8 constant FAN_READERS = 24;
uint256 constant PRINT_GRACE = 10 minutes;
/// @dev Hosted rooms a creator may open per UTC day before a room has to be paid for.
uint256 constant FREE_ROOMS_PER_DAY = 5;

struct Room {
    address creator;
    uint8 seats;
    uint8 joined;
    uint8 round;
    uint8 submitted;
    bool botsAllowed;
    uint32 drawSecs;
    uint32 readSecs;
    uint64 deadline;
    uint64 firstChain;
    bytes32 dictHash;
    address inviteKey; // zero is open; otherwise joiners need its signature over their own address
    bool active; // false until an over-quota room is paid for
    bool staked; // seats are filled only through the staking contract
    uint64 fee; // fixed at creation for an over-quota room
    bytes32 paid; // pending ebool payment result
    bool teams; // two teams, two chains, one contract-drawn prompt
    uint8 steps; // pages per chain, also the number of rounds
    uint8 chains;
    bool lossy; // drawings are 1,024-bit codes held as ciphertexts, not sealed strokes
}

/// @dev Extra rules of a pool; all zero for a plain one.
struct PoolMode {
    uint8 turnsPerDay; // zero is unlimited
    bool daily; // chains close with their UTC day and print after it
    uint8 readers; // readers per drawing; zero means MAX_READERS
}

struct Pool {
    uint8 length;
    bytes32 dictHash;
    // open (not yet printed) chains, oldest first
    uint64 head;
    uint64 tail;
}

struct Chain {
    uint64 roomId; // zero for a pool chain
    uint32 poolId;
    uint8 length;
    uint8 nextStep; // pool chains only: main pages submitted so far
    bool printed;
    bool settled;
    uint40 completedAt;
    uint64 prev;
    uint64 next;
    uint32 openDay; // daily pools only: the UTC day the chain was dealt
}

/// @dev words page: a = words. prompt page: b = prompt card. drawing page: a = AES key, b = card, c = slot mask.
struct Page {
    address author; // zero until submitted
    bytes32 sealedHash;
    bytes32 a;
    bytes32 b;
    bytes32 c;
}

struct SideReading {
    address reader;
    bytes32 words;
}

struct Hold {
    address holder;
    uint40 expiry;
}

struct PlayerHold {
    uint64 chainId;
    uint8 step;
    uint40 expiry;
}

struct RoomView {
    address creator;
    uint8 seats;
    uint8 joined;
    uint8 round;
    uint64 deadline;
    uint32 drawSecs;
    uint32 readSecs;
    bool botsAllowed;
    bytes32 dictHash;
    address inviteKey;
    bool lossy;
}

struct ChainView {
    uint256 roomId; // zero for a pool chain
    uint256 poolId;
    uint8 length;
    uint8 nextStep;
    bool complete;
    bool printed;
    bool settled;
    bytes32 dictHash;
}

struct PageView {
    address author;
    bool submitted;
    bytes32 sealedHash;
    bytes32 words;
    bytes32 key;
    bytes32 card;
    bytes32 slotMask;
}

struct State {
    uint64 roomCount;
    uint32 poolCount;
    uint64 chainCount;
    mapping(uint64 => Room) rooms;
    mapping(uint64 => address[]) seats;
    mapping(uint64 => mapping(address => uint256)) seatOf; // seat index + 1
    mapping(uint32 => Pool) pools;
    mapping(uint64 => Chain) chains;
    mapping(uint64 => mapping(uint256 => Page)) pages;
    mapping(uint64 => mapping(uint256 => SideReading[])) sides;
    mapping(uint64 => mapping(uint256 => Hold[FAN_READERS])) holds;
    mapping(address => PlayerHold) playerHold;
    mapping(uint64 => mapping(address => bool)) touched;
    mapping(address => uint256) score;
    mapping(address => uint256) rarityScore;
    mapping(address => mapping(uint256 => uint256)) roomsOnDay;
    mapping(uint32 => PoolMode) poolMode;
    mapping(uint32 => mapping(address => mapping(uint256 => uint256))) turnsOnDay;
    mapping(uint64 => mapping(address => uint256)) roomRelay;
    mapping(address => uint256) rewardEarned; // token units, only ever grows
    mapping(address => bytes32) rewardPaid; // euint64 total that actually moved
    mapping(address => mapping(uint256 => bytes32)) rewardPaidOn; // euint64, per UTC day
    mapping(uint256 => bytes32) totalPaidOn; // euint64, per UTC day
    mapping(uint32 => mapping(uint256 => uint64)) seeds; // community prompt of a pool and UTC day
    mapping(uint64 => mapping(uint256 => bytes32[4])) codes; // euint256 drawing codes of lossy rooms
}

struct RewardConfig {
    address token; // ERC-7984, zero disables rewards
    uint64 ratePerPoint;
    uint64 dailyBudget; // most the treasury sends per UTC day, to everyone together
    uint64 playerDailyCap; // most one player receives per UTC day
}

interface IFaxDriftEvents {
    event MoveResult(uint256 index, address player, uint64 nonce, bool ok, bytes4 errorSelector);
    event Delegated(address indexed player, address indexed sessionKey, uint64 expiry);
    event Revoked(address indexed player, address indexed sessionKey);
    event BotSet(address indexed bot, bool isBot);
    event RoomCreated(uint256 indexed roomId, address indexed creator);
    event Joined(uint256 indexed roomId, address indexed player, uint8 seat);
    event RoomStarted(uint256 indexed roomId, uint64 deadline);
    event RoundAdvanced(uint256 indexed roomId, uint8 round, uint64 deadline);
    event RoomFinished(uint256 indexed roomId);
    event PoolCreated(uint256 indexed poolId, uint8 length, bytes32 dictHash);
    event ChainDealt(uint256 indexed chainId, uint256 indexed poolId);
    event TurnTaken(uint256 indexed chainId, uint8 step, address indexed player, uint64 expiry);
    event TurnSkipped(uint256 indexed chainId, uint8 step, address indexed player);
    event PageSubmitted(uint256 indexed chainId, uint8 step, address indexed player, uint8 kind);
    event ChainCompleted(uint256 indexed chainId);
    event ChainPrinted(uint256 indexed chainId);
    event ChainScored(uint256 indexed chainId);
    event Points(uint256 indexed chainId, address indexed player, uint32 relay, uint32 rarity);
    event RewardEarned(address indexed player, uint256 amount);
    event RewardClaimed(address indexed player);
    event PromptSeeded(uint256 indexed poolId, uint256 day, uint64 words);
    event CuratorSet(address curator);
    event RoomPending(uint256 indexed roomId, uint64 fee);
    event PaymentRequested(uint256 indexed roomId, bytes32 paid);
    event RoomActivated(uint256 indexed roomId);
}

interface IFaxDriftErrors {
    error BadSignature();
    error BadSession();
    error Expired();
    error NonceUsed();
    error BadKind();
    error BadMove();
    error BadParams();
    error OutOfGas();
    error UnknownRoom();
    error RoomFull();
    error AlreadySeated();
    error BadInvite();
    error BotsNotAllowed();
    error NotStarted();
    error NotYourTurn();
    error WrongStep();
    error AlreadySubmitted();
    error TooEarly();
    error UnknownPool();
    error UnknownChain();
    error HasHold();
    error NoHold();
    error Printed();
    error NotPrintable();
    error NotPrinted();
    error BadCleartexts();
    error TooMany();
    error RoomInactive();
    error StakedRoom();
    error NotHost();
    error PaymentPending();
    error NoPayment();
    error FeesDisabled();
    error DayOver();
    error TurnLimit();
    error NothingOwed();
    error AlreadySet();
    error NotCurator();
}
