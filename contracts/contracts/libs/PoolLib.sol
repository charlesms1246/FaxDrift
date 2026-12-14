// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint8, euint64, euint128} from "@fhevm/solidity/lib/FHE.sol";
import {CardLib} from "./CardLib.sol";
import "../FaxDriftTypes.sol";

/// @notice Freeroam pools: chains move forward as players take turns; drawings fork into side readings.
library PoolLib {
    uint256 private constant MAX_SCAN = 32;
    uint40 private constant HOLD_SECS = 10 minutes;

    function createPool(State storage st, uint8 length, bytes32 dictHash, PoolMode calldata mode)
        external
        returns (uint32 poolId)
    {
        if (length < 3 || length > 9 || length % 2 == 0) revert IFaxDriftErrors.BadParams();
        poolId = st.poolCount++;
        st.pools[poolId].length = length;
        st.pools[poolId].dictHash = dictHash;
        st.poolMode[poolId] = mode;
        emit IFaxDriftEvents.PoolCreated(poolId, length, dictHash);
    }

    /// @dev Words are public once voted on, so they are only fixed for a day that has not begun.
    function seedPrompt(State storage st, uint32 poolId, uint256 day, uint64 words) external {
        uint256 count = words >> 36;
        if (!st.poolMode[poolId].daily || day <= block.timestamp / 1 days || count == 0 || count > 3) {
            revert IFaxDriftErrors.BadParams();
        }
        st.seeds[poolId][day] = words;
        emit IFaxDriftEvents.PromptSeeded(poolId, day, words);
    }

    function takeTurn(State storage st, uint32 poolId, address player) external {
        Pool storage pool = st.pools[poolId];
        if (pool.length == 0) revert IFaxDriftErrors.UnknownPool();
        if (st.playerHold[player].expiry >= block.timestamp) revert IFaxDriftErrors.HasHold();

        PoolMode memory mode = st.poolMode[poolId];
        uint256 today = block.timestamp / 1 days;
        if (mode.turnsPerDay != 0 && ++st.turnsOnDay[poolId][player][today] > mode.turnsPerDay) {
            revert IFaxDriftErrors.TurnLimit();
        }

        uint64 chainId = pool.head;
        uint8 step;
        bool found;
        for (uint256 n = 0; n < MAX_SCAN && chainId != 0; ++n) {
            uint64 next = st.chains[chainId].next;
            if (mode.daily && st.chains[chainId].openDay != today) {
                // yesterday's chains are closed; dropping them keeps the scan on today's
                unlink(st, chainId);
            } else if (!st.touched[chainId][player]) {
                (found, step) = _openStep(st, chainId, _readers(mode));
                if (found) break;
            }
            chainId = next;
        }
        if (!found) (chainId, step) = _newChain(st, pool, poolId);

        st.touched[chainId][player] = true;
        uint40 expiry = uint40(block.timestamp) + HOLD_SECS;
        _claim(st.holds[chainId][step], _readers(mode), player, expiry);
        st.playerHold[player] = PlayerHold(chainId, step, expiry);
        _handOff(st, chainId, step, player);
        emit IFaxDriftEvents.TurnTaken(chainId, step, player, expiry);
    }

    function skipTurn(State storage st, uint64 chainId, uint8 step, address player) external {
        _release(st, chainId, step, player);
        emit IFaxDriftEvents.TurnSkipped(chainId, step, player);
    }

    function submitWords(State storage st, uint64 chainId, uint8 step, address player, euint64 words) external {
        Chain storage c = _submittable(st, chainId);
        _release(st, chainId, step, player);
        FHE.allowThis(words);
        FHE.allow(words, player);
        Page storage p = st.pages[chainId][step];
        if (p.author == address(0)) {
            p.author = player;
            p.a = euint64.unwrap(words);
            c.nextStep = step + 1;
            if (c.nextStep == c.length) {
                c.completedAt = uint40(block.timestamp);
                emit IFaxDriftEvents.ChainCompleted(chainId);
            }
        } else {
            st.sides[chainId][step].push(SideReading(player, euint64.unwrap(words)));
        }
    }

    /// @dev The card stays contract-only until a reader takes the next step.
    function submitDrawing(
        State storage st,
        uint64 chainId,
        uint8 step,
        address player,
        euint128 key,
        euint128 realWords,
        bytes32 sealedHash
    ) external {
        Chain storage c = _submittable(st, chainId);
        _release(st, chainId, step, player);
        Page storage p = st.pages[chainId][step];
        euint128 card = CardLib.card(euint8.wrap(p.c), realWords);
        p.author = player;
        p.sealedHash = sealedHash;
        p.a = euint128.unwrap(key);
        p.b = euint128.unwrap(card);
        c.nextStep = step + 1;
        FHE.allowThis(key);
        FHE.allow(key, player);
        FHE.allowThis(card);
    }

    /// @dev Removes a printed chain from its pool's open list.
    function unlink(State storage st, uint64 chainId) public {
        Chain storage c = st.chains[chainId];
        Pool storage pool = st.pools[c.poolId];
        if (c.prev == 0 && pool.head != chainId) return; // already dropped
        if (c.prev == 0) pool.head = c.next;
        else st.chains[c.prev].next = c.next;
        if (c.next == 0) pool.tail = c.prev;
        else st.chains[c.next].prev = c.prev;
        c.prev = 0;
        c.next = 0;
    }

    /// @dev A day's first chain takes the community prompt, if one was set, and so starts at the drawing.
    function _newChain(State storage st, Pool storage pool, uint32 poolId)
        private
        returns (uint64 chainId, uint8 step)
    {
        chainId = ++st.chainCount;
        Chain storage c = st.chains[chainId];
        c.poolId = poolId;
        c.length = pool.length;
        if (st.poolMode[poolId].daily) c.openDay = uint32(block.timestamp / 1 days);
        c.prev = pool.tail;
        if (pool.tail == 0) pool.head = chainId;
        else st.chains[pool.tail].next = chainId;
        pool.tail = chainId;

        Page storage prompt = st.pages[chainId][0];
        uint64 seed = st.seeds[poolId][block.timestamp / 1 days];
        if (seed == 0) {
            euint128 promptCard = FHE.randEuint128();
            FHE.allowThis(promptCard);
            prompt.b = euint128.unwrap(promptCard);
        } else {
            delete st.seeds[poolId][block.timestamp / 1 days];
            euint64 words = FHE.asEuint64(seed);
            euint128 card = FHE.asEuint128(seed & ((uint64(1) << 36) - 1));
            FHE.allowThis(words);
            FHE.allowThis(card);
            prompt.author = address(this);
            prompt.a = euint64.unwrap(words);
            prompt.b = euint128.unwrap(card);
            c.nextStep = 1;
            step = 1;
        }
        emit IFaxDriftEvents.ChainDealt(chainId, poolId);
    }

    /// @dev Oldest page with a free slot: side readings of earlier drawings, then the chain's frontier.
    function _readers(PoolMode memory mode) private pure returns (uint256) {
        return mode.readers == 0 ? MAX_READERS : mode.readers;
    }

    function _openStep(State storage st, uint64 chainId, uint256 readers) private view returns (bool, uint8) {
        Chain storage c = st.chains[chainId];
        uint8 frontier = c.nextStep;
        for (uint8 s = 2; s < frontier; s += 2) {
            // a full page is skipped without reading its hold slots
            uint256 taken = 1 + st.sides[chainId][s].length;
            if (taken < readers && taken + _active(st.holds[chainId][s], readers) < readers) return (true, s);
        }
        if (frontier < c.length) {
            uint256 slots = (frontier != 0 && frontier % 2 == 0) ? readers : 1;
            if (_active(st.holds[chainId][frontier], readers) < slots) return (true, frontier);
        }
        return (false, 0);
    }

    function _active(Hold[FAN_READERS] storage h, uint256 readers) private view returns (uint256 n) {
        for (uint256 i = 0; i < readers; ++i) {
            if (h[i].holder != address(0) && h[i].expiry >= block.timestamp) ++n;
        }
    }

    function _claim(Hold[FAN_READERS] storage h, uint256 readers, address player, uint40 expiry) private {
        for (uint256 i = 0; i < readers; ++i) {
            if (h[i].holder == address(0) || h[i].expiry < block.timestamp) {
                h[i] = Hold(player, expiry);
                return;
            }
        }
        revert IFaxDriftErrors.TooMany();
    }

    function _release(State storage st, uint64 chainId, uint8 step, address player) private {
        PlayerHold memory mine = st.playerHold[player];
        if (mine.chainId != chainId || mine.step != step || mine.expiry < block.timestamp) {
            revert IFaxDriftErrors.NoHold();
        }
        Hold[FAN_READERS] storage h = st.holds[chainId][step];
        uint256 readers = _readers(st.poolMode[st.chains[chainId].poolId]);
        for (uint256 i = 0; i < readers; ++i) {
            if (h[i].holder == player) {
                delete h[i];
                delete st.playerHold[player];
                return;
            }
        }
        revert IFaxDriftErrors.NoHold();
    }

    function _submittable(State storage st, uint64 chainId) private view returns (Chain storage c) {
        c = st.chains[chainId];
        if (c.printed) revert IFaxDriftErrors.Printed();
        if (c.openDay != 0 && c.openDay != block.timestamp / 1 days) revert IFaxDriftErrors.DayOver();
    }

    function _handOff(State storage st, uint64 chainId, uint8 step, address player) private {
        if (step == 0) {
            FHE.allow(euint128.wrap(st.pages[chainId][0].b), player);
        } else if (step % 2 == 1) {
            FHE.allow(euint64.wrap(st.pages[chainId][step - 1].a), player);
            euint8 mask = CardLib.slotMask();
            FHE.allowThis(mask);
            FHE.allow(mask, player);
            st.pages[chainId][step].c = euint8.unwrap(mask);
        } else {
            Page storage drawing = st.pages[chainId][step - 1];
            FHE.allow(euint128.wrap(drawing.a), player);
            FHE.allow(euint128.wrap(drawing.b), player);
        }
    }
}
