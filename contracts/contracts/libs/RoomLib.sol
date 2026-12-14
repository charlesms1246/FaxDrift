// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint8, euint64, euint128, euint256} from "@fhevm/solidity/lib/FHE.sol";
import {CardLib} from "./CardLib.sol";
import "../FaxDriftTypes.sol";

/**
 * @notice Hosted rooms. Classic: one chain per seat, chain c, step s is played by seat (c + s) % seats.
 *         Team relay: teams are the even and the odd seats, each with one chain; member m of team t sits
 *         at seat 2m + t and plays step m + 1, after a prompt the contract draws and nobody can read
 *         until the print (only the two first drawers receive its words).
 */
library RoomLib {
    /// @param fee charged once the creator is past the free daily rooms; zero switches the quota off
    function create(State storage st, address player, bytes calldata data, uint64 fee, bool staked, bool teams)
        external
        returns (uint64 roomId)
    {
        (
            uint8 seats,
            uint32 drawSecs,
            uint32 readSecs,
            bytes32 dictHash,
            address inviteKey,
            bool botsAllowed,
            bool lossy
        ) = abi.decode(data, (uint8, uint32, uint32, bytes32, address, bool, bool));
        if (seats < 4 || seats > 12 || drawSecs < 30 || drawSecs > 1 days || readSecs < 20 || readSecs > 1 days) {
            revert IFaxDriftErrors.BadParams();
        }
        // four per team member pair keeps each team even, so both chains end on a reading
        if (teams && seats % 4 != 0) revert IFaxDriftErrors.BadParams();
        uint8 chains = teams ? 2 : seats;
        uint8 steps = teams ? seats / 2 + 1 : seats;
        roomId = ++st.roomCount;
        uint64 firstChain = st.chainCount + 1;
        st.chainCount += chains;
        Room storage r = st.rooms[roomId];
        r.creator = player;
        r.seats = seats;
        r.botsAllowed = botsAllowed && !staked;
        r.staked = staked;
        r.drawSecs = drawSecs;
        r.readSecs = readSecs;
        r.firstChain = firstChain;
        r.teams = teams;
        r.steps = steps;
        r.chains = chains;
        r.dictHash = dictHash;
        r.inviteKey = inviteKey;
        r.lossy = lossy;
        for (uint64 i = 0; i < chains; ++i) {
            Chain storage c = st.chains[firstChain + i];
            c.roomId = roomId;
            c.length = steps;
        }
        emit IFaxDriftEvents.RoomCreated(roomId, player);
        if (fee != 0 && ++st.roomsOnDay[player][block.timestamp / 1 days] > FREE_ROOMS_PER_DAY) {
            r.fee = fee;
            emit IFaxDriftEvents.RoomPending(roomId, fee);
        } else {
            r.active = true;
        }
    }

    /// @param invite the address that signed this player's invite, already recovered by the caller
    function join(State storage st, uint64 roomId, address player, address invite, bool isBot, bool viaStaking)
        external
    {
        Room storage r = st.rooms[roomId];
        if (r.seats == 0) revert IFaxDriftErrors.UnknownRoom();
        if (!r.active) revert IFaxDriftErrors.RoomInactive();
        if (r.staked != viaStaking) revert IFaxDriftErrors.StakedRoom();
        if (r.joined == r.seats) revert IFaxDriftErrors.RoomFull();
        if (st.seatOf[roomId][player] != 0) revert IFaxDriftErrors.AlreadySeated();
        // the staking contract checks the invite itself, before it takes the stake
        if (!viaStaking && r.inviteKey != address(0) && invite != r.inviteKey) revert IFaxDriftErrors.BadInvite();
        if (isBot && !r.botsAllowed) revert IFaxDriftErrors.BotsNotAllowed();

        uint8 seat = r.joined++;
        st.seats[roomId].push(player);
        st.seatOf[roomId][player] = uint256(seat) + 1;

        if (!r.teams) {
            euint128 promptCard = FHE.randEuint128();
            FHE.allowThis(promptCard);
            FHE.allow(promptCard, player);
            st.pages[r.firstChain + seat][0].b = euint128.unwrap(promptCard);
        }
        emit IFaxDriftEvents.Joined(roomId, player, seat);

        if (r.joined == r.seats) {
            if (r.teams) _dealTeams(st, r, roomId);
            r.deadline = uint64(block.timestamp) + (r.teams ? r.drawSecs : r.readSecs);
            emit IFaxDriftEvents.RoomStarted(roomId, r.deadline);
        }
    }

    /// @dev Both chains get the same prompt: the first three ids of one random card, authored by the game.
    function _dealTeams(State storage st, Room storage r, uint64 roomId) private {
        euint128 card = FHE.randEuint128();
        euint64 words = FHE.or(FHE.and(FHE.asEuint64(card), (uint64(1) << 36) - 1), uint64(3) << 36);
        FHE.allowThis(card);
        FHE.allowThis(words);
        for (uint64 t = 0; t < 2; ++t) {
            Page storage prompt = st.pages[r.firstChain + t][0];
            prompt.author = address(this);
            prompt.a = euint64.unwrap(words);
            prompt.b = euint128.unwrap(card);
            _handToDrawer(st, r.firstChain + t, 1, st.seats[roomId][t], words);
        }
        r.round = 1;
    }

    function _handToDrawer(State storage st, uint64 chainId, uint256 step, address drawer, euint64 words) private {
        FHE.allow(words, drawer);
        euint8 mask = CardLib.slotMask();
        FHE.allowThis(mask);
        FHE.allow(mask, drawer);
        st.pages[chainId][step].c = euint8.unwrap(mask);
    }

    function _seat(Room storage r, uint256 c, uint256 step) private view returns (uint256) {
        return r.teams ? 2 * (step - 1) + c : (c + step) % r.seats;
    }

    /// @dev Stores a words page and hands it to the next drawer.
    function submitWords(State storage st, uint64 chainId, uint8 step, address player, euint64 words) external {
        (Room storage r, uint256 c) = _turn(st, chainId, step, player);
        Page storage p = st.pages[chainId][step];
        p.author = player;
        p.a = euint64.unwrap(words);
        FHE.allowThis(words);
        FHE.allow(words, player);
        if (step + 1 < r.steps) {
            address drawer = st.seats[st.chains[chainId].roomId][_seat(r, c, step + 1)];
            _handToDrawer(st, chainId, step + 1, drawer, words);
        }
        _count(r, st.chains[chainId].roomId);
    }

    function submitDrawing(
        State storage st,
        uint64 chainId,
        uint8 step,
        address player,
        euint128 key,
        euint128 realWords,
        bytes32 sealedHash
    ) external {
        (Room storage r, uint256 c) = _turn(st, chainId, step, player);
        if (r.lossy) revert IFaxDriftErrors.BadMove();
        Page storage p = st.pages[chainId][step];
        p.author = player;
        p.sealedHash = sealedHash;
        p.a = euint128.unwrap(key);
        FHE.allowThis(key);
        FHE.allow(key, player);
        address reader = _dealCard(st, r, c, chainId, step, realWords);
        if (reader != address(0)) FHE.allow(key, reader);
        _count(r, st.chains[chainId].roomId);
    }

    /// @dev A lossy drawing: the code itself is the ciphertext, readable by the same two seats as a key would be.
    function submitCode(
        State storage st,
        uint64 chainId,
        uint8 step,
        address player,
        euint256[4] calldata code,
        euint128 realWords
    ) external {
        (Room storage r, uint256 c) = _turn(st, chainId, step, player);
        if (!r.lossy) revert IFaxDriftErrors.BadMove();
        st.pages[chainId][step].author = player;
        address reader = _dealCard(st, r, c, chainId, step, realWords);
        for (uint256 i = 0; i < 4; ++i) {
            st.codes[chainId][step][i] = euint256.unwrap(code[i]);
            FHE.allowThis(code[i]);
            FHE.allow(code[i], player);
            if (reader != address(0)) FHE.allow(code[i], reader);
        }
        _count(r, st.chains[chainId].roomId);
    }

    /// @dev The last drawing of an even-sized room has no reader, so no card is built for it.
    function _dealCard(
        State storage st,
        Room storage r,
        uint256 c,
        uint64 chainId,
        uint256 step,
        euint128 realWords
    ) private returns (address reader) {
        if (step + 1 >= r.steps) return address(0);
        Page storage p = st.pages[chainId][step];
        reader = st.seats[st.chains[chainId].roomId][_seat(r, c, step + 1)];
        euint128 card = p.c == 0 ? CardLib.randomCard() : CardLib.card(euint8.wrap(p.c), realWords);
        p.b = euint128.unwrap(card);
        FHE.allowThis(card);
        FHE.allow(card, reader);
    }

    function advance(State storage st, uint64 roomId) external {
        Room storage r = st.rooms[roomId];
        if (r.seats == 0) revert IFaxDriftErrors.UnknownRoom();
        if (r.joined != r.seats || r.round >= r.steps) revert IFaxDriftErrors.NotStarted();
        if (block.timestamp <= r.deadline) revert IFaxDriftErrors.TooEarly();
        _nextRound(r, roomId);
    }

    function _turn(State storage st, uint64 chainId, uint8 step, address player)
        private
        view
        returns (Room storage r, uint256 c)
    {
        uint64 roomId = st.chains[chainId].roomId;
        r = st.rooms[roomId];
        if (r.joined != r.seats) revert IFaxDriftErrors.NotStarted();
        if (step != r.round || step >= r.steps) revert IFaxDriftErrors.WrongStep();
        c = chainId - r.firstChain;
        if (st.seats[roomId][_seat(r, c, step)] != player) revert IFaxDriftErrors.NotYourTurn();
        if (st.pages[chainId][step].author != address(0)) revert IFaxDriftErrors.AlreadySubmitted();
    }

    function _count(Room storage r, uint64 roomId) private {
        // every chain gets one page per round
        if (++r.submitted == r.chains) _nextRound(r, roomId);
    }

    function _nextRound(Room storage r, uint64 roomId) private {
        uint8 round = ++r.round;
        r.submitted = 0;
        if (round == r.steps) {
            emit IFaxDriftEvents.RoomFinished(roomId);
        } else {
            r.deadline = uint64(block.timestamp) + (round % 2 == 1 ? r.drawSecs : r.readSecs);
            emit IFaxDriftEvents.RoundAdvanced(roomId, round, r.deadline);
        }
    }
}
