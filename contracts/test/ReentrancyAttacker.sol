// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {SealedBidAuction} from "../SealedBidAuction.sol";

/// @title Test-only malicious bidder (scenario E10)
/// @notice Bids like a normal user, then tries to call withdrawBid again from inside
///         the ETH transfer it receives. If the auction were vulnerable, it would be paid twice.
/// @dev Never deployed to a real network.
contract ReentrancyAttacker {
    SealedBidAuction public immutable auction;
    uint256 public auctionId;

    /// @notice true when the nested withdrawBid call was rejected.
    bool public reentryBlocked;
    /// @notice When true, receive() reverts — used to test TransferFailed.
    bool public rejectPayments;
    uint256 public receiveCount;

    constructor(SealedBidAuction _auction) {
        auction = _auction;
    }

    function commit(uint256 id, bytes32 commitment) external payable {
        auctionId = id;
        auction.commitBid{value: msg.value}(id, commitment);
    }

    function reveal(uint256 id, uint256 amount, bytes32 nonce) external payable {
        auction.revealBid{value: msg.value}(id, amount, nonce);
    }

    function withdraw() external {
        auction.withdrawBid(auctionId);
    }

    function setRejectPayments(bool value) external {
        rejectPayments = value;
    }

    receive() external payable {
        if (rejectPayments) revert("no thanks");
        receiveCount++;
        if (receiveCount == 1) {
            // Try to withdraw a second time while the first payment is still in progress.
            try auction.withdrawBid(auctionId) {
                reentryBlocked = false;
            } catch {
                reentryBlocked = true;
            }
        }
    }
}
