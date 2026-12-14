// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @notice Test-only ERC-7984 with an open mint.
contract MockToken is ERC7984, ZamaEthereumConfig {
    constructor() ERC7984("Mock cUSDT", "cUSDTm", "") {}

    bool public paused;

    function setPaused(bool value) external {
        paused = value;
    }

    function _update(address from, address to, euint64 amount) internal override returns (euint64) {
        require(!paused, "paused");
        return super._update(from, to, amount);
    }

    function mint(address to, uint64 amount) external {
        _mint(to, FHE.asEuint64(amount));
    }
}
