// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {Impl} from "@fhevm/solidity/lib/Impl.sol";
import {PoolLib} from "./PoolLib.sol";
import "../FaxDriftTypes.sol";

/// @notice Public reveal of finished chains, proof verification, scoring and reward accrual.
library PrintLib {
    uint256 private constant MAX_STEPS = 12;
    uint256 private constant MAX_HANDLES = 48;
    uint256 private constant MAX_CHAINS = 16;

    /// @dev Position (index + 1, zero = absent) of each value inside a chain's handle list.
    struct Layout {
        bytes32[] handles;
        uint256 count;
        uint8[12] card; // prompt card at step 0, drawing card at odd steps
        uint8[12] mask; // slot mask of a drawing
        uint8[FAN_READERS][12] words;
        address[FAN_READERS][12] reader;
    }

    struct Tally {
        address[] player;
        uint256[] relay;
        uint256[] rarity;
        uint256 n;
    }

    function handlesOf(State storage st, uint64 chainId) public view returns (bytes32[] memory) {
        return _layout(st, chainId).handles;
    }

    function printChain(State storage st, uint64 chainId) external {
        Chain storage c = st.chains[chainId];
        if (c.length == 0) revert IFaxDriftErrors.UnknownChain();
        if (c.printed) revert IFaxDriftErrors.Printed();
        if (!printable(st, chainId)) revert IFaxDriftErrors.NotPrintable();
        c.printed = true;
        bytes32[] memory handles = handlesOf(st, chainId);
        for (uint256 i = 0; i < handles.length; ++i) {
            Impl.makePubliclyDecryptable(handles[i]); // mixed types: the ACL entry is type agnostic
        }
        if (c.roomId == 0) PoolLib.unlink(st, chainId);
        else if (st.rooms[c.roomId].lossy) _openCodes(st, chainId, c.length);
        emit IFaxDriftEvents.ChainPrinted(chainId);
    }

    /// @dev Settled chains are skipped, so repeating a call changes nothing. No token is touched here.
    function finalize(
        State storage st,
        uint256 ratePerPoint,
        uint256[] calldata chainIds,
        bytes[] calldata cleartexts,
        bytes[] calldata proofs
    ) external {
        if (chainIds.length > MAX_CHAINS) revert IFaxDriftErrors.TooMany();
        if (cleartexts.length != chainIds.length || proofs.length != chainIds.length) revert IFaxDriftErrors.BadParams();

        for (uint256 i = 0; i < chainIds.length; ++i) {
            if (chainIds[i] > type(uint64).max) revert IFaxDriftErrors.UnknownChain();
            uint64 chainId = uint64(chainIds[i]);
            Chain storage c = st.chains[chainId];
            if (!c.printed) revert IFaxDriftErrors.NotPrinted();
            if (c.settled) continue;

            Layout memory l = _layout(st, chainId);
            if (l.handles.length != 0) {
                if (cleartexts[i].length != l.handles.length * 32) revert IFaxDriftErrors.BadCleartexts();
                FHE.checkSignatures(l.handles, cleartexts[i], proofs[i]);
            }
            c.settled = true;
            Tally memory t = _score(st, chainId, l, cleartexts[i]);

            for (uint256 j = 0; j < t.n; ++j) {
                address player = t.player[j];
                st.score[player] += t.relay[j];
                st.rarityScore[player] += t.rarity[j];
                if (c.roomId != 0) st.roomRelay[c.roomId][player] += t.relay[j];
                emit IFaxDriftEvents.Points(chainId, player, uint32(t.relay[j]), uint32(t.rarity[j]));
                uint256 earned = t.rarity[j] * ratePerPoint;
                if (earned != 0) {
                    st.rewardEarned[player] += earned;
                    emit IFaxDriftEvents.RewardEarned(player, earned);
                }
            }
            emit IFaxDriftEvents.ChainScored(chainId);
        }
    }

    /// @dev Codes do not score, so they stay out of handlesOf and each is decrypted with its own proof.
    function _openCodes(State storage st, uint64 chainId, uint256 length) private {
        for (uint256 s = 1; s < length; s += 2) {
            for (uint256 i = 0; i < 4; ++i) {
                bytes32 handle = st.codes[chainId][s][i];
                if (handle != 0) Impl.makePubliclyDecryptable(handle);
            }
        }
    }

    function printable(State storage st, uint64 chainId) public view returns (bool) {
        Chain storage c = st.chains[chainId];
        if (c.length == 0 || c.printed) return false;
        if (c.roomId != 0) {
            Room storage r = st.rooms[c.roomId];
            return r.round == c.length;
        }
        // a daily chain stays secret until its day is over, then prints however far it got
        if (c.openDay != 0) return block.timestamp / 1 days > c.openDay;
        if (c.completedAt == 0) return false;
        // readers of the last drawing: the main one plus side readers of the final page
        return 1 + st.sides[chainId][c.length - 1].length >= MAX_READERS
            || block.timestamp >= c.completedAt + PRINT_GRACE;
    }

    function _layout(State storage st, uint64 chainId) private view returns (Layout memory l) {
        uint256 length = st.chains[chainId].length;
        l.handles = new bytes32[](MAX_HANDLES);
        for (uint256 s = 0; s < length; ++s) {
            Page storage p = st.pages[chainId][s];
            if (s % 2 == 0) {
                if (p.author == address(0)) continue;
                if (s == 0) l.card[0] = _push(l, p.b);
                l.words[s][0] = _push(l, p.a);
                l.reader[s][0] = p.author;
                SideReading[] storage sides = st.sides[chainId][s];
                for (uint256 i = 0; i < sides.length; ++i) {
                    l.words[s][i + 1] = _push(l, sides[i].words);
                    l.reader[s][i + 1] = sides[i].reader;
                }
            } else if (p.author != address(0)) {
                if (p.a != 0) _push(l, p.a); // a lossy drawing has no key
                // a card nobody read stays secret, which also keeps the request within the KMS size limit
                if (s + 1 < length && st.pages[chainId][s + 1].author != address(0)) {
                    l.card[s] = _push(l, p.b);
                    if (p.c != 0) l.mask[s] = _push(l, p.c);
                }
            }
        }
        bytes32[] memory handles = l.handles;
        uint256 count = l.count;
        assembly ("memory-safe") {
            mstore(handles, count)
        }
    }

    function _push(Layout memory l, bytes32 handle) private pure returns (uint8) {
        l.handles[l.count++] = handle;
        return uint8(l.count);
    }

    /**
     * @dev A word counts once per page and only if it is on the card it was picked from.
     *      Relay: a picked word that is in the prompt scores for the reader and for that drawing's author.
     *      Rarity: with two or more readers, each word scores (readers - readers who picked it).
     *      A drawing whose card does not carry the words its drawer received scores nothing at all, and
     *      words in mask slots the drawer was free to fill (fewer than three received) never count.
     */
    function _score(State storage st, uint64 chainId, Layout memory l, bytes calldata clear)
        private
        view
        returns (Tally memory t)
    {
        t.player = new address[](MAX_STEPS * MAX_READERS);
        t.relay = new uint256[](MAX_STEPS * MAX_READERS);
        t.rarity = new uint256[](MAX_STEPS * MAX_READERS);
        uint256[] memory prompt = l.words[0][0] == 0
            ? new uint256[](0)
            : _picks(_value(clear, l.words[0][0]), _value(clear, l.card[0]), 0);
        // a community prompt was voted on in the open, so hitting it earns no relay points
        if (st.chains[chainId].roomId == 0 && l.reader[0][0] == address(this)) prompt = new uint256[](0);
        uint256 length = st.chains[chainId].length;
        for (uint256 s = 2; s < length; s += 2) {
            // zero card: the drawing was blank, so nothing on this page can count
            if (l.card[s - 1] == 0) continue;
            uint256 card = _value(clear, l.card[s - 1]);
            (bool honest, uint256 free) = _checkDrawer(l, clear, s, card);
            if (!honest) continue;
            address drawer = st.pages[chainId][s - 1].author;
            uint256[][] memory picks = new uint256[][](FAN_READERS);
            uint256 readers;
            for (; readers < FAN_READERS && l.words[s][readers] != 0; ++readers) {
                picks[readers] = _picks(_value(clear, l.words[s][readers]), card, free);
            }
            for (uint256 r = 0; r < readers; ++r) {
                uint256 reader = _index(t, l.reader[s][r]);
                for (uint256 w = 0; w < picks[r].length; ++w) {
                    uint256 word = picks[r][w];
                    if (_has(prompt, word)) {
                        t.relay[reader] += 1;
                        t.relay[_index(t, drawer)] += 1;
                    }
                    if (readers >= 2) {
                        uint256 same;
                        for (uint256 o = 0; o < readers; ++o) {
                            if (_has(picks[o], word)) ++same;
                        }
                        t.rarity[reader] += readers - same;
                    }
                }
            }
        }
    }

    /**
     * @dev The drawer of page s - 1 received the words of page s - 2 and had to put them, in order, in the
     *      mask's slots from the lowest up. `free` marks the mask slots left over. With no mask (the page
     *      before was blank) the card is all random and there is nothing to check.
     */
    function _checkDrawer(Layout memory l, bytes calldata clear, uint256 s, uint256 card)
        private
        pure
        returns (bool honest, uint256 free)
    {
        if (l.mask[s - 1] == 0 || l.words[s - 2][0] == 0) return (true, 0);
        uint256 mask = _value(clear, l.mask[s - 1]);
        uint256 received = _value(clear, l.words[s - 2][0]);
        uint256 count = (received >> 36) & 3;
        uint256 n;
        for (uint256 slot = 0; slot < 8; ++slot) {
            if ((mask >> slot) & 1 == 0) continue;
            if (n >= count) free |= 1 << slot;
            else if ((card >> (12 * slot)) & 0xFFF != (received >> (12 * n)) & 0xFFF) return (false, 0);
            ++n;
        }
        return (true, free);
    }

    /// @dev Distinct picked ids that appear on the card outside the excluded slots.
    function _picks(uint256 words, uint256 card, uint256 excluded) private pure returns (uint256[] memory out) {
        uint256 count = (words >> 36) & 3;
        out = new uint256[](count);
        uint256 n;
        for (uint256 i = 0; i < count; ++i) {
            uint256 id = (words >> (12 * i)) & 0xFFF;
            bool onCard;
            for (uint256 j = 0; j < 8; ++j) {
                if ((excluded >> j) & 1 == 0 && (card >> (12 * j)) & 0xFFF == id) onCard = true;
            }
            if (!onCard) continue;
            bool seen;
            for (uint256 j = 0; j < n; ++j) {
                if (out[j] == id) seen = true;
            }
            if (!seen) out[n++] = id;
        }
        assembly ("memory-safe") {
            mstore(out, n)
        }
    }

    function _has(uint256[] memory list, uint256 word) private pure returns (bool) {
        for (uint256 i = 0; i < list.length; ++i) {
            if (list[i] == word) return true;
        }
        return false;
    }

    function _value(bytes calldata clear, uint8 position) private pure returns (uint256) {
        uint256 offset = (uint256(position) - 1) * 32;
        return uint256(bytes32(clear[offset:offset + 32]));
    }

    function _index(Tally memory t, address player) private pure returns (uint256 i) {
        while (i < t.n && t.player[i] != player) ++i;
        if (i == t.n) t.player[t.n++] = player;
    }
}
