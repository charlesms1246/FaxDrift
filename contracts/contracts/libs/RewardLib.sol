// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import "../FaxDriftTypes.sol";

/**
 * @notice Pays earned rewards within daily limits. A token reports a short balance only by moving an
 *         encrypted zero, so the debt is kept as "earned minus what really moved": nothing that was not
 *         sent is ever written off, and no proof round trip is needed.
 */
library RewardLib {
    function claim(State storage st, RewardConfig storage config, address player) external {
        address token = config.token;
        uint256 earned = st.rewardEarned[player];
        if (earned == 0 || token == address(0)) revert IFaxDriftErrors.NothingOwed();
        if (earned > type(uint64).max) earned = type(uint64).max;
        uint256 day = block.timestamp / 1 days;

        euint64 paid = _load(st.rewardPaid[player]);
        euint64 mine = _load(st.rewardPaidOn[player][day]);
        euint64 all = _load(st.totalPaidOn[day]);
        euint64 due = FHE.sub(FHE.asEuint64(uint64(earned)), paid);
        due = FHE.min(due, _left(config.playerDailyCap, mine));
        due = FHE.min(due, _left(config.dailyBudget, all));
        FHE.allowTransient(due, token);
        euint64 moved = IERC7984(token).confidentialTransfer(player, due);

        paid = FHE.add(paid, moved);
        mine = FHE.add(mine, moved);
        all = FHE.add(all, moved);
        FHE.allowThis(paid);
        FHE.allow(paid, player);
        FHE.allowThis(mine);
        FHE.allowThis(all);
        st.rewardPaid[player] = euint64.unwrap(paid);
        st.rewardPaidOn[player][day] = euint64.unwrap(mine);
        st.totalPaidOn[day] = euint64.unwrap(all);
        emit IFaxDriftEvents.RewardClaimed(player);
    }

    function _load(bytes32 handle) private returns (euint64) {
        return handle == 0 ? FHE.asEuint64(0) : euint64.wrap(handle);
    }

    /// @dev What remains of a daily limit; safe when the limit was lowered below what already went out.
    function _left(uint64 limit, euint64 used) private returns (euint64) {
        return FHE.sub(FHE.asEuint64(limit), FHE.min(used, limit));
    }
}
