// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint8, euint64, euint128} from "@fhevm/solidity/lib/FHE.sol";

/// @notice Branchless construction of 8-slot cards (12 bits per slot, 96 bits used).
library CardLib {
    uint64 private constant REPS = 0x0025154323130B07;
    uint128 private constant USED = (uint128(1) << 96) - 1;
    uint128 private constant ONES = 0x001001001001001001001001; // bit 0 of every slot
    uint128 private constant LOW4 = 0x00F00F00F00F00F00F00F00F;
    uint128 private constant SPREAD_4 = 0x00000000000F00000000000F;
    uint128 private constant SPREAD_2 = 0x000003000003000003000003;

    /// @dev One of the 56 three-of-eight subsets, uniformly: a rotation class then a rotation.
    function slotMask() external returns (euint8) {
        // byte c of REPS is the representative of rotation class c of the 3-subsets of 8 slots
        euint8 cls = FHE.asEuint8(FHE.rem(FHE.randEuint16(), 7));
        euint8 base = FHE.asEuint8(FHE.shr(FHE.asEuint64(REPS), FHE.shl(cls, 3)));
        return FHE.rotl(base, FHE.randEuint8(8));
    }

    /// @dev Card for a drawing whose previous page was blank: decoys only.
    function randomCard() external returns (euint128) {
        return FHE.and(FHE.randEuint128(), USED);
    }

    /**
     * @dev real words are kept only in the on-chain mask's slots; near decoys share the 16-word block
     *      of a real word and sit k slots further up; every remaining slot is random.
     */
    function card(euint8 mask, euint128 realWords) external returns (euint128) {
        euint128 field = _expand(mask);
        euint128 real = FHE.and(realWords, field);

        euint128 delta = FHE.or(FHE.and(FHE.randEuint128(), LOW4), ONES);
        euint128 near = FHE.and(FHE.xor(real, delta), field);
        euint8 k = FHE.randEuint8(8);
        near = _rotateSlots(near, k);

        euint128 rotated = _expand(FHE.rotl(mask, k));
        euint128 rest = FHE.and(FHE.not(FHE.or(field, rotated)), USED);
        return FHE.or(
            FHE.or(real, FHE.and(near, FHE.not(field))),
            FHE.and(FHE.randEuint128(), rest)
        );
    }

    /// @dev Bit i of the slot mask becomes 0xFFF in slot i.
    function _expand(euint8 mask) private returns (euint128 x) {
        x = FHE.asEuint128(mask);
        x = FHE.and(FHE.or(x, FHE.shl(x, 44)), SPREAD_4);
        x = FHE.and(FHE.or(x, FHE.shl(x, 22)), SPREAD_2);
        x = FHE.and(FHE.or(x, FHE.shl(x, 11)), ONES);
        x = FHE.sub(FHE.shl(x, 12), x);
    }

    /// @dev Rotates up by k slots (0..7) inside the 96 used bits; k = 0 shifts everything out on the right.
    function _rotateSlots(euint128 x, euint8 k) private returns (euint128) {
        euint8 bits = FHE.mul(k, 12);
        return FHE.and(FHE.or(FHE.shl(x, bits), FHE.shr(x, FHE.sub(FHE.asEuint8(96), bits))), USED);
    }
}
