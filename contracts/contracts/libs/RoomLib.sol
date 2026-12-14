// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint8, euint64, euint128} from "@fhevm/solidity/lib/FHE.sol";
import {CardLib} from "./CardLib.sol";
import "../FaxDriftTypes.sol";

/// @notice Hosted rooms: chain c, step s is played by seat (c + s) % seats.
library RoomLib {
    /// @param fee charged once the creator is past the free daily rooms; zero switches the quota off
    function create(State storage st, address player, bytes calldata data, uint64 fee, bool staked)
        external
        returns (uint64 roomId)
    {
        (uint8 seats, uint32 drawSecs, uint32 readSecs, bytes32 dictHash, bytes32 inviteHash, bool botsAllowed) =
            abi.decode(data, (uint8, uint32, uint32, bytes32, bytes32, bool));
        if (seats < 4 || seats > 12 || drawSecs < 30 || drawSecs > 1 days || readSecs < 20 || readSecs > 1 days) {
            revert IFaxDriftErrors.BadParams();
        }
        roomId = ++st.roomCount;
        uint64 firstChain = st.chainCount + 1;
        st.chainCount += seats;
        Room storage r = st.rooms[roomId];
        r.creator = player;
        r.seats = seats;
        r.botsAllowed = botsAllowed && !staked;
        r.staked = staked;
        r.drawSecs = drawSecs;
        r.readSecs = readSecs;
        r.firstChain = firstChain;
        r.dictHash = dictHash;
        r.inviteHash = inviteHash;
        for (uint64 i = 0; i < seats; ++i) {
            Chain storage c = st.chains[firstChain + i];
            c.roomId = roomId;
            c.length = seats;
        }
        emit IFaxDriftEvents.RoomCreated(roomId, player);
        if (fee != 0 && ++st.roomsOnDay[player][block.timestamp / 1 days] > FREE_ROOMS_PER_DAY) {
            r.fee = fee;
            emit IFaxDriftEvents.RoomPending(roomId, fee);
        } else {
            r.active = true;
        }
    }

    function join(State storage st, uint64 roomId, address player, bytes32 secret, bool isBot, bool viaStaking)
        external
    {
        Room storage r = st.rooms[roomId];
        if (r.seats == 0) revert IFaxDriftErrors.UnknownRoom();
        if (!r.active) revert IFaxDriftErrors.RoomInactive();
        if (r.staked != viaStaking) revert IFaxDriftErrors.StakedRoom();
        if (r.joined == r.seats) revert IFaxDriftErrors.RoomFull();
        if (st.seatOf[roomId][player] != 0) revert IFaxDriftErrors.AlreadySeated();
        if (r.inviteHash != 0 && keccak256(abi.encode(secret)) != r.inviteHash) revert IFaxDriftErrors.BadInvite();
        if (isBot && !r.botsAllowed) revert IFaxDriftErrors.BotsNotAllowed();

        uint8 seat = r.joined++;
        st.seats[roomId].push(player);
        st.seatOf[roomId][player] = uint256(seat) + 1;

        euint128 promptCard = FHE.randEuint128();
        FHE.allowThis(promptCard);
        FHE.allow(promptCard, player);
        st.pages[r.firstChain + seat][0].b = euint128.unwrap(promptCard);
        emit IFaxDriftEvents.Joined(roomId, player, seat);

        if (r.joined == r.seats) {
            r.deadline = uint64(block.timestamp) + r.readSecs;
            emit IFaxDriftEvents.RoomStarted(roomId, r.deadline);
        }
    }

    /// @dev Stores a words page and hands it to the next drawer.
    function submitWords(State storage st, uint64 chainId, uint8 step, address player, euint64 words) external {
        (Room storage r, uint256 c) = _turn(st, chainId, step, player);
        Page storage p = st.pages[chainId][step];
        p.author = player;
        p.a = euint64.unwrap(words);
        FHE.allowThis(words);
        FHE.allow(words, player);
        if (step + 1 < r.seats) {
            address drawer = st.seats[st.chains[chainId].roomId][(c + step + 1) % r.seats];
            FHE.allow(words, drawer);
            euint8 mask = CardLib.slotMask();
            FHE.allowThis(mask);
            FHE.allow(mask, drawer);
            st.pages[chainId][step + 1].c = euint8.unwrap(mask);
        }
        _count(r, st.chains[chainId].roomId);
    }

    /// @dev The last drawing of an even-sized room has no reader, so no card is built for it.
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
        Page storage p = st.pages[chainId][step];
        p.author = player;
        p.sealedHash = sealedHash;
        p.a = euint128.unwrap(key);
        FHE.allowThis(key);
        FHE.allow(key, player);
        if (step + 1 < r.seats) {
            address reader = st.seats[st.chains[chainId].roomId][(c + step + 1) % r.seats];
            euint128 card = p.c == 0 ? CardLib.randomCard() : CardLib.card(euint8.wrap(p.c), realWords);
            p.b = euint128.unwrap(card);
            FHE.allowThis(card);
            FHE.allow(card, reader);
            FHE.allow(key, reader);
        }
        _count(r, st.chains[chainId].roomId);
    }

    function advance(State storage st, uint64 roomId) external {
        Room storage r = st.rooms[roomId];
        if (r.seats == 0) revert IFaxDriftErrors.UnknownRoom();
        if (r.joined != r.seats || r.round >= r.seats) revert IFaxDriftErrors.NotStarted();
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
        if (step != r.round || step >= r.seats) revert IFaxDriftErrors.WrongStep();
        c = chainId - r.firstChain;
        if (st.seats[roomId][(c + step) % r.seats] != player) revert IFaxDriftErrors.NotYourTurn();
        if (st.pages[chainId][step].author != address(0)) revert IFaxDriftErrors.AlreadySubmitted();
    }

    function _count(Room storage r, uint64 roomId) private {
        if (++r.submitted == r.seats) _nextRound(r, roomId);
    }

    function _nextRound(Room storage r, uint64 roomId) private {
        uint8 round = ++r.round;
        r.submitted = 0;
        if (round == r.seats) {
            emit IFaxDriftEvents.RoomFinished(roomId);
        } else {
            r.deadline = uint64(block.timestamp) + (round % 2 == 1 ? r.drawSecs : r.readSecs);
            emit IFaxDriftEvents.RoundAdvanced(roomId, round, r.deadline);
        }
    }
}
