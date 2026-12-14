// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, euint128, eaddress, externalEaddress, externalEuint64, externalEuint128, euint256, externalEuint256} from
    "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {RoomLib} from "./libs/RoomLib.sol";
import {PoolLib} from "./libs/PoolLib.sol";
import {PrintLib} from "./libs/PrintLib.sol";
import {RewardLib} from "./libs/RewardLib.sol";
import "./FaxDriftTypes.sol";

/// @title Fax Drift: a telephone drawing game where only the next player can read your page.
contract FaxDrift is
    ZamaEthereumConfig,
    EIP712,
    Ownable2Step,
    ReentrancyGuardTransient,
    IFaxDriftEvents,
    IFaxDriftErrors
{
    struct Move {
        address player;
        address sessionKey;
        uint64 nonce;
        uint64 deadline;
        uint8 kind;
        uint256 target;
        uint32 step;
        bytes data;
        bytes32[] handles;
        bytes inputProof;
        bytes sealedDrawing;
        bytes sig;
    }

    bytes32 private constant MOVE_TYPEHASH = keccak256(
        "Move(address player,address sessionKey,uint64 nonce,uint64 deadline,uint8 kind,uint256 target,uint32 step,bytes32 dataHash,bytes32 handlesHash,bytes32 proofHash,bytes32 sealedHash)"
    );
    bytes32 private constant DELEGATE_TYPEHASH = keccak256("Delegate(address player,address sessionKey,uint64 expiry)");
    bytes32 private constant INVITE_TYPEHASH = keccak256("Invite(uint256 roomId,address player)");
    bytes32 private constant REVOKE_TYPEHASH = keccak256("Revoke(address player,address sessionKey)");

    uint256 private constant MAX_SESSION = 31 days;
    uint256 private constant MAX_SEALED = 1088;

    State private _state;
    RewardConfig public reward;
    uint64 public roomFee; // for rooms past the free daily quota, in token units; zero disables the quota
    address public stakedRooms; // the only contract that may open and fill staked rooms
    address public curator; // may set community prompts

    mapping(address => mapping(address => uint64)) public delegationExpiry; // zero if none or revoked
    mapping(address => mapping(address => bool)) public sessionRevoked;
    mapping(address => mapping(uint64 => bool)) public nonceUsed;
    mapping(address => bool) public isBot;

    constructor(address rewardToken, uint64 ratePerPoint, uint64 dailyBudget, uint64 playerDailyCap)
        EIP712("FaxDrift", "1")
        Ownable(msg.sender)
    {
        // a token without code would make every claim and payment revert
        if (rewardToken != address(0) && rewardToken.code.length == 0) revert BadParams();
        reward = RewardConfig(rewardToken, ratePerPoint, dailyBudget, playerDailyCap);
    }

    // ---------------------------------------------------------------- admin

    function setBot(address bot, bool value) external onlyOwner {
        isBot[bot] = value;
        emit BotSet(bot, value);
    }

    function createPool(uint8 length, bytes32 dictHash) external onlyOwner returns (uint32) {
        return PoolLib.createPool(_state, length, dictHash, PoolMode(0, false, 0));
    }

    function createModePool(uint8 length, bytes32 dictHash, uint8 turnsPerDay, bool daily)
        external
        onlyOwner
        returns (uint32)
    {
        return PoolLib.createPool(_state, length, dictHash, PoolMode(turnsPerDay, daily, 0));
    }

    /// @notice Odd One Out: a day's drawings each go to many readers, and print when the day ends.
    function createFanPool(bytes32 dictHash, uint8 turnsPerDay) external onlyOwner returns (uint32) {
        return PoolLib.createPool(_state, 3, dictHash, PoolMode(turnsPerDay, true, FAN_READERS));
    }

    function setCurator(address account) external onlyOwner {
        curator = account;
        emit CuratorSet(account);
    }

    /// @notice Fixes the community-voted prompt of a daily pool for a coming UTC day; `words` is packed like a page.
    function seedPrompt(uint256 poolId, uint256 day, uint64 words) external {
        if (msg.sender != curator && msg.sender != owner()) revert NotCurator();
        if (poolId >= _state.poolCount) revert UnknownPool();
        PoolLib.seedPrompt(_state, uint32(poolId), day, words);
    }

    function setRoomFee(uint64 fee) external onlyOwner {
        if (fee != 0 && reward.token == address(0)) revert FeesDisabled();
        roomFee = fee;
    }

    /// @notice Set once: a replaceable staking contract could seat players who never paid.
    function setStakedRooms(address staking) external onlyOwner {
        if (stakedRooms != address(0)) revert AlreadySet();
        stakedRooms = staking;
    }

    function setReward(uint64 ratePerPoint, uint64 dailyBudget, uint64 playerDailyCap) external onlyOwner {
        reward.ratePerPoint = ratePerPoint;
        reward.dailyBudget = dailyBudget;
        reward.playerDailyCap = playerDailyCap;
    }

    function withdrawRewards(address to, uint64 amount) external onlyOwner nonReentrant {
        address token = reward.token;
        euint64 value = FHE.asEuint64(amount);
        FHE.allowTransient(value, token);
        IERC7984(token).confidentialTransfer(to, value);
    }

    // ---------------------------------------------------------------- session keys

    /// @notice Both the player and the session key sign the same Delegate struct.
    function delegate(
        address player,
        address sessionKey,
        uint64 expiry,
        bytes calldata playerSig,
        bytes calldata sessionKeySig
    ) external {
        if (sessionKey == address(0) || sessionKey == player) revert BadSession();
        if (expiry <= block.timestamp || expiry > block.timestamp + MAX_SESSION) revert Expired();
        if (sessionRevoked[player][sessionKey]) revert BadSession();
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(DELEGATE_TYPEHASH, player, sessionKey, expiry)));
        if (!SignatureChecker.isValidSignatureNow(player, digest, playerSig)) revert BadSignature();
        _requireSigner(sessionKey, digest, sessionKeySig);
        delegationExpiry[player][sessionKey] = expiry;
        emit Delegated(player, sessionKey, expiry);
    }

    /// @notice Permanent for the pair: no earlier delegation can bring it back.
    function revoke(address player, address sessionKey, bytes calldata playerSig) external {
        if (msg.sender != player || playerSig.length != 0) {
            bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(REVOKE_TYPEHASH, player, sessionKey)));
            if (!SignatureChecker.isValidSignatureNow(player, digest, playerSig)) revert BadSignature();
        }
        sessionRevoked[player][sessionKey] = true;
        delete delegationExpiry[player][sessionKey];
        emit Revoked(player, sessionKey);
    }

    // ---------------------------------------------------------------- moves

    /**
     * @notice Applies each move in isolation. A failing move is reported and leaves no trace; running
     *         out of gas reverts the whole batch so that gas estimation stays truthful.
     */
    function submitBatch(Move[] calldata moves) external {
        for (uint256 i = 0; i < moves.length; ++i) {
            uint256 gasBefore = gasleft();
            // delegatecall keeps msg.sender: the FHE input proofs are bound to the relayer
            (bool ok, bytes memory ret) = address(this).delegatecall(abi.encodeCall(this.applyMove, (moves[i])));
            bytes4 selector;
            if (!ok) {
                if (ret.length == 0 && gasleft() < gasBefore / 8) revert OutOfGas();
                if (ret.length >= 4) {
                    assembly ("memory-safe") {
                        selector := mload(add(ret, 32))
                    }
                }
            }
            emit MoveResult(i, moves[i].player, moves[i].nonce, ok, selector);
        }
    }

    /// @notice A player may call this directly without a signature.
    function applyMove(Move calldata m) external {
        if (msg.sender != m.player) _authorize(m);
        if (block.timestamp > m.deadline) revert Expired();
        if (nonceUsed[m.player][m.nonce]) revert NonceUsed();
        nonceUsed[m.player][m.nonce] = true;

        uint8 kind = m.kind;
        if (kind == KIND_SUBMIT_WORDS) return _submitWords(m);
        if (kind == KIND_SUBMIT_DRAWING) return _submitDrawing(m);
        if (kind == KIND_SUBMIT_CODE) return _submitCode(m);
        if (m.handles.length != 0 || m.sealedDrawing.length != 0) revert BadMove();
        if (kind == KIND_CREATE_ROOM) {
            RoomLib.create(_state, m.player, m.data, _feeFor(m.player), false, false);
        } else if (kind == KIND_CREATE_TEAM_ROOM) {
            RoomLib.create(_state, m.player, m.data, _feeFor(m.player), false, true);
        } else if (kind == KIND_JOIN_ROOM) {
            address invite = _inviteSigner(m.target, m.player, m.data);
            RoomLib.join(_state, _id64(m.target), m.player, invite, isBot[m.player], false);
        } else if (kind == KIND_TAKE_TURN) {
            if (m.target >= _state.poolCount) revert UnknownPool();
            PoolLib.takeTurn(_state, uint32(m.target), m.player);
        } else if (kind == KIND_SKIP_TURN) {
            PoolLib.skipTurn(_state, _id64(m.target), _step(m), m.player);
        } else {
            revert BadKind();
        }
    }

    // ---------------------------------------------------------------- rooms, print, finalize

    function advance(uint256 roomId) external {
        RoomLib.advance(_state, _id64(roomId));
    }

    function printChain(uint256 chainId) external {
        PrintLib.printChain(_state, _id64(chainId));
    }

    /// @notice One KMS proof per chain, cleartexts in the order of handlesOf.
    function finalize(uint256[] calldata chainIds, bytes[] calldata cleartexts, bytes[] calldata proofs)
        external
        nonReentrant
    {
        PrintLib.finalize(_state, reward.ratePerPoint, chainIds, cleartexts, proofs);
    }

    // ---------------------------------------------------------------- paid and staked rooms

    /**
     * @notice The host's own wallet pays for an over-quota room, after making this contract a token
     *         operator. Not a move: session keys can never spend.
     */
    function payRoom(uint256 roomId) external nonReentrant {
        Room storage r = _state.rooms[_id64(roomId)];
        if (msg.sender != r.creator) revert NotHost();
        if (r.active) revert AlreadySet();
        if (r.paid != 0) revert PaymentPending();
        address token = reward.token;
        euint64 fee = FHE.asEuint64(r.fee);
        FHE.allowTransient(fee, token);
        euint64 moved = IERC7984(token).confidentialTransferFrom(msg.sender, address(this), fee);
        ebool paid = FHE.eq(moved, r.fee);
        FHE.allowThis(paid);
        FHE.makePubliclyDecryptable(paid);
        r.paid = ebool.unwrap(paid);
        emit PaymentRequested(roomId, r.paid);
    }

    /// @notice Anyone may deliver the public decryption. A payment that moved nothing can be retried.
    function activateRoom(uint256 roomId, bytes calldata cleartext, bytes calldata proof) external nonReentrant {
        Room storage r = _state.rooms[_id64(roomId)];
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = r.paid;
        if (handles[0] == 0) revert NoPayment();
        if (cleartext.length != 32) revert BadCleartexts();
        FHE.checkSignatures(handles, cleartext, proof);
        delete r.paid;
        if (abi.decode(cleartext, (bool))) {
            r.active = true;
            emit RoomActivated(roomId);
        }
    }

    function createStakedRoom(address host, bytes calldata data) external returns (uint256) {
        if (msg.sender != stakedRooms) revert StakedRoom();
        return RoomLib.create(_state, host, data, _feeFor(host), true, false);
    }

    /// @dev The staking contract has checked the invite before taking the stake.
    function seatStaked(uint256 roomId, address player) external {
        if (msg.sender != stakedRooms) revert StakedRoom();
        RoomLib.join(_state, _id64(roomId), player, address(0), isBot[player], true);
    }

    /// @notice Anyone may push a player's rewards; they only ever go to the player.
    function claimReward(address player) external nonReentrant {
        RewardLib.claim(_state, reward, player);
    }

    // ---------------------------------------------------------------- views

    function roomStatus(uint256 roomId) external view returns (bool active, bool staked, uint64 fee, bytes32 paid) {
        Room storage r = _state.rooms[_id64(roomId)];
        return (r.active, r.staked, r.fee, r.paid);
    }

    /// @notice A room is finished when its round reaches `steps`.
    function roomShape(uint256 roomId) external view returns (bool teams, uint8 steps) {
        Room storage r = _state.rooms[_id64(roomId)];
        return (r.teams, r.steps);
    }

    function poolMode(uint256 poolId) external view returns (PoolMode memory) {
        if (poolId >= _state.poolCount) revert UnknownPool();
        return _state.poolMode[uint32(poolId)];
    }

    function roomRelay(uint256 roomId, address player) external view returns (uint256) {
        return _state.roomRelay[_id64(roomId)][player];
    }

    /// @notice Everything a player has ever earned, in token units.
    function rewardEarned(address player) external view returns (uint256) {
        return _state.rewardEarned[player];
    }

    /// @notice euint64 handle of what has reached the player so far; only the player can decrypt it.
    function rewardPaid(address player) external view returns (bytes32) {
        return _state.rewardPaid[player];
    }

    /// @notice True if `sig` is the room's invite for this player, or the room needs none.
    function checkInvite(uint256 roomId, address player, bytes calldata sig) external view returns (bool) {
        address key = _state.rooms[_id64(roomId)].inviteKey;
        return key == address(0) || _inviteSigner(roomId, player, sig) == key;
    }

    function handlesOf(uint256 chainId) external view returns (bytes32[] memory) {
        return PrintLib.handlesOf(_state, _id64(chainId));
    }

    /// @notice The euint256 handles of a lossy drawing; all zero for any other page.
    function codeOf(uint256 chainId, uint8 step) external view returns (bytes32[4] memory) {
        return _state.codes[_id64(chainId)][step];
    }

    function printable(uint256 chainId) external view returns (bool) {
        return PrintLib.printable(_state, _id64(chainId));
    }

    function room(uint256 roomId) external view returns (RoomView memory) {
        Room storage r = _state.rooms[_id64(roomId)];
        return RoomView(
            r.creator,
            r.seats,
            r.joined,
            r.round,
            r.deadline,
            r.drawSecs,
            r.readSecs,
            r.botsAllowed,
            r.dictHash,
            r.inviteKey,
            r.lossy
        );
    }

    function seatsOf(uint256 roomId) external view returns (address[] memory) {
        return _state.seats[_id64(roomId)];
    }

    /// @notice Classic room: index c is the chain seat c opens. Team room: index t is team t's chain.
    function chainsOf(uint256 roomId) external view returns (uint256[] memory ids) {
        Room storage r = _state.rooms[_id64(roomId)];
        ids = new uint256[](r.chains);
        for (uint256 i = 0; i < ids.length; ++i) {
            ids[i] = r.firstChain + i;
        }
    }

    function pool(uint256 poolId) external view returns (Pool memory) {
        if (poolId >= _state.poolCount) revert UnknownPool();
        return _state.pools[uint32(poolId)];
    }

    function chain(uint256 chainId) external view returns (ChainView memory v) {
        Chain storage c = _state.chains[_id64(chainId)];
        v.roomId = c.roomId;
        v.poolId = c.poolId;
        v.length = c.length;
        v.printed = c.printed;
        v.settled = c.settled;
        if (c.roomId != 0) {
            Room storage r = _state.rooms[c.roomId];
            // in a room every chain moves with the round
            v.nextStep = r.round;
            v.complete = r.round == c.length;
            v.dictHash = r.dictHash;
        } else if (c.length != 0) {
            v.nextStep = c.nextStep;
            v.complete = c.completedAt != 0;
            v.dictHash = _state.pools[c.poolId].dictHash;
        }
    }

    function page(uint256 chainId, uint8 step) external view returns (PageView memory) {
        uint64 id = _id64(chainId);
        Page storage p = _state.pages[id][step];
        PageView memory v;
        v.author = p.author;
        v.submitted = p.author != address(0);
        v.sealedHash = p.sealedHash;
        if (step % 2 == 0) v.words = p.a;
        else v.key = p.a;
        v.card = p.b;
        v.slotMask = p.c;
        return v;
    }

    function sideReadings(uint256 chainId, uint8 step) external view returns (PageView[] memory out) {
        SideReading[] storage sides = _state.sides[_id64(chainId)][step];
        out = new PageView[](sides.length);
        for (uint256 i = 0; i < out.length; ++i) {
            out[i].author = sides[i].reader;
            out[i].submitted = true;
            out[i].words = sides[i].words;
        }
    }

    function holdOf(address player) external view returns (PlayerHold memory) {
        return _state.playerHold[player];
    }

    function holdExpiry(uint256 chainId, uint8 step, address player) external view returns (uint64) {
        PlayerHold storage h = _state.playerHold[player];
        return h.chainId == chainId && h.step == step ? h.expiry : 0;
    }

    function score(address player) external view returns (uint256) {
        return _state.score[player];
    }

    function rarityScore(address player) external view returns (uint256) {
        return _state.rarityScore[player];
    }

    function roomCount() external view returns (uint256) {
        return _state.roomCount;
    }

    function poolCount() external view returns (uint256) {
        return _state.poolCount;
    }

    function chainCount() external view returns (uint256) {
        return _state.chainCount;
    }

    // ---------------------------------------------------------------- internals

    function _authorize(Move calldata m) private view {
        if (m.sessionKey != m.player) {
            uint64 expiry = delegationExpiry[m.player][m.sessionKey];
            if (expiry == 0 || expiry < block.timestamp) revert BadSession();
        }
        bytes32 digest = _hashTypedDataV4(
            keccak256(
                bytes.concat(
                    abi.encode(MOVE_TYPEHASH, m.player, m.sessionKey, m.nonce, m.deadline, m.kind, m.target, m.step),
                    abi.encode(
                        keccak256(m.data),
                        keccak256(abi.encodePacked(m.handles)),
                        keccak256(m.inputProof),
                        keccak256(m.sealedDrawing)
                    )
                )
            )
        );
        _requireSigner(m.sessionKey, digest, m.sig);
    }

    /// @dev The signature names the joiner, so one seen in calldata is useless to anyone else.
    function _inviteSigner(uint256 roomId, address player, bytes memory sig) private view returns (address) {
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(INVITE_TYPEHASH, roomId, player)));
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, sig);
        return err == ECDSA.RecoverError.NoError ? signer : address(0);
    }

    /// @dev Bot-hosted rooms do not count against any quota.
    function _feeFor(address host) private view returns (uint64) {
        return isBot[host] ? 0 : roomFee;
    }

    function _requireSigner(address signer, bytes32 digest, bytes calldata sig) private pure {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, sig);
        if (err != ECDSA.RecoverError.NoError || recovered != signer) revert BadSignature();
    }

    /**
     * @dev handles = [owner, words]. A proof is required: without one FHE.fromExternal would accept any
     *      handle the sender merely has access to. A bundle copied from another player yields zero.
     */
    function _submitWords(Move calldata m) private {
        if (m.handles.length != 2 || m.inputProof.length == 0 || m.sealedDrawing.length != 0) revert BadMove();
        ebool mine = _isOwner(m);
        euint64 words = FHE.select(
            mine, FHE.fromExternal(externalEuint64.wrap(m.handles[1]), m.inputProof), FHE.asEuint64(0)
        );

        uint64 chainId = _id64(m.target);
        uint8 step = _step(m);
        Chain storage c = _state.chains[chainId];
        if (c.length == 0) revert UnknownChain();
        if (step >= c.length || step % 2 != 0) revert WrongStep();
        if (c.roomId != 0) RoomLib.submitWords(_state, chainId, step, m.player, words);
        else PoolLib.submitWords(_state, chainId, step, m.player, words);
        emit PageSubmitted(chainId, step, m.player, m.kind);
    }

    /// @dev handles = [owner, AES key, real words].
    function _submitDrawing(Move calldata m) private {
        uint256 size = m.sealedDrawing.length;
        if (m.handles.length != 3 || m.inputProof.length == 0 || size == 0 || size > MAX_SEALED) revert BadMove();
        ebool mine = _isOwner(m);
        euint128 zero = FHE.asEuint128(0);
        euint128 key = FHE.select(mine, FHE.fromExternal(externalEuint128.wrap(m.handles[1]), m.inputProof), zero);
        euint128 real = FHE.select(mine, FHE.fromExternal(externalEuint128.wrap(m.handles[2]), m.inputProof), zero);

        uint64 chainId = _id64(m.target);
        uint8 step = _step(m);
        Chain storage c = _state.chains[chainId];
        if (c.length == 0) revert UnknownChain();
        if (step >= c.length || step % 2 != 1) revert WrongStep();
        bytes32 sealedHash = keccak256(m.sealedDrawing);
        if (c.roomId != 0) RoomLib.submitDrawing(_state, chainId, step, m.player, key, real, sealedHash);
        else PoolLib.submitDrawing(_state, chainId, step, m.player, key, real, sealedHash);
        emit PageSubmitted(chainId, step, m.player, m.kind);
    }

    /// @dev handles = [owner, four code words, real words]. Only hosted lossy rooms take codes.
    function _submitCode(Move calldata m) private {
        if (m.handles.length != 6 || m.inputProof.length == 0 || m.sealedDrawing.length != 0) revert BadMove();
        ebool mine = _isOwner(m);
        euint256 blank = FHE.asEuint256(0);
        euint256[4] memory code;
        for (uint256 i = 0; i < 4; ++i) {
            code[i] = FHE.select(
                mine, FHE.fromExternal(externalEuint256.wrap(m.handles[i + 1]), m.inputProof), blank
            );
        }
        euint128 real = FHE.select(
            mine, FHE.fromExternal(externalEuint128.wrap(m.handles[5]), m.inputProof), FHE.asEuint128(0)
        );

        uint64 chainId = _id64(m.target);
        uint8 step = _step(m);
        Chain storage c = _state.chains[chainId];
        if (c.length == 0) revert UnknownChain();
        if (step >= c.length || step % 2 != 1) revert WrongStep();
        if (c.roomId == 0) revert BadMove();
        RoomLib.submitCode(_state, chainId, step, m.player, code, real);
        emit PageSubmitted(chainId, step, m.player, m.kind);
    }

    function _isOwner(Move calldata m) private returns (ebool) {
        eaddress owner_ = FHE.fromExternal(externalEaddress.wrap(m.handles[0]), m.inputProof);
        return FHE.eq(owner_, m.player);
    }

    function _id64(uint256 id) private pure returns (uint64) {
        if (id > type(uint64).max) revert BadParams();
        return uint64(id);
    }

    function _step(Move calldata m) private pure returns (uint8) {
        if (m.step >= 12) revert WrongStep();
        return uint8(m.step);
    }
}
