// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract CarbonRegistry is Ownable {
    struct ProjectVerification {
        uint256 projectId;
        uint256 pactScoreBps;
        string dataSource;
    }

    struct Trade {
        uint256 tradeId;
        address trader;
        string tradeType;
        uint256 amount;
        uint256 priceWei;
    }

    struct LeaseMilestoneRecord {
        uint256 contractId;
        string milestone;
        address actor;
    }

    uint256 public projectVerificationCount;
    uint256 public tradeRecordCount;
    uint256 public leaseMilestoneCount;

    mapping(uint256 => ProjectVerification) public projectVerifications;
    mapping(uint256 => Trade) public tradeRecords;
    mapping(uint256 => LeaseMilestoneRecord) public leaseMilestones;

    event ProjectVerified(
        uint256 indexed projectId,
        uint256 pactScoreBps,
        string dataSource
    );
    event TradeRecorded(
        uint256 indexed tradeId,
        address indexed trader,
        string tradeType,
        uint256 amount,
        uint256 priceWei
    );
    event LeaseMilestone(
        uint256 indexed contractId,
        string milestone,
        address indexed actor
    );

    constructor() Ownable(msg.sender) {}

    function recordProjectVerification(
        uint256 projectId,
        uint256 pactScoreBps,
        string calldata dataSource
    ) external onlyOwner returns (uint256 recordId) {
        recordId = ++projectVerificationCount;
        projectVerifications[recordId] = ProjectVerification(
            projectId,
            pactScoreBps,
            dataSource
        );
        emit ProjectVerified(projectId, pactScoreBps, dataSource);
    }

    function recordTrade(
        uint256 tradeId,
        address trader,
        string calldata tradeType,
        uint256 amount,
        uint256 priceWei
    ) external onlyOwner returns (uint256 recordId) {
        recordId = ++tradeRecordCount;
        tradeRecords[recordId] = Trade(
            tradeId,
            trader,
            tradeType,
            amount,
            priceWei
        );
        emit TradeRecorded(tradeId, trader, tradeType, amount, priceWei);
    }

    function recordLeaseMilestone(
        uint256 contractId,
        string calldata milestone,
        address actor
    ) external onlyOwner returns (uint256 recordId) {
        recordId = ++leaseMilestoneCount;
        leaseMilestones[recordId] = LeaseMilestoneRecord(
            contractId,
            milestone,
            actor
        );
        emit LeaseMilestone(contractId, milestone, actor);
    }
}
