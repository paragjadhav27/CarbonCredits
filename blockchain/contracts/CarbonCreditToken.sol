// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract CarbonCreditToken is ERC20, Ownable {
    event CreditMinted(
        address indexed to,
        uint256 amount,
        uint256 indexed projectId,
        uint256 pactScoreBps
    );
    event CreditRetired(address indexed by, uint256 amount);

    constructor() ERC20("Carbon Credit Token", "CCT") Ownable(msg.sender) {}

    /// @notice One CCT is one tonne of CO2e, so the token is indivisible.
    /// @dev Without this, wallets such as MetaMask divide balances by 10^18.
    function decimals() public pure override returns (uint8) {
        return 0;
    }

    function mint(
        address to,
        uint256 amount,
        uint256 projectId,
        uint256 pactScoreBps
    ) external onlyOwner {
        _mint(to, amount);
        emit CreditMinted(to, amount, projectId, pactScoreBps);
    }

    function retire(uint256 amount) external {
        _burn(msg.sender, amount);
        emit CreditRetired(msg.sender, amount);
    }

    /// @notice Burn credits the owner holds in custody on behalf of a beneficiary.
    /// @dev Mirrors CarbonRegistry.recordTrade/recordLeaseMilestone: the owner
    ///      signs, but the real actor is passed in so the audit event names them.
    function retireFor(address beneficiary, uint256 amount) external onlyOwner {
        require(beneficiary != address(0), "beneficiary is zero address");
        _burn(msg.sender, amount);
        emit CreditRetired(beneficiary, amount);
    }
}
