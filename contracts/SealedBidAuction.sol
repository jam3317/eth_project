// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title Verifiable first-price sealed-bid auction (commit-reveal)
/// @notice Lifecycle of one auction:
///         create -> COMMIT phase (sealed hashes + equal deposit)
///                -> REVEAL phase (show amount + nonce, pay the bid)
///                -> finalize (anyone) -> everyone withdraws (pull payment).
/// @dev Requirements: "6조 요구사항 명세서 v0.1". FR-xx / NFR-xx / S·E numbers refer to it.
///      There is no owner, admin, pause, or setter (FR-H02, NFR-02).
contract SealedBidAuction is ReentrancyGuard {
    // ---------------------------------------------------------------------
    // Types (spec 5.1)
    // ---------------------------------------------------------------------

    /// @notice Stored status. The time-based phase is derived, not stored (spec 3.1).
    enum Status {
        ACTIVE,
        CANCELLED,
        FINALIZED,
        FAILED
    }

    /// @notice Derived view for front-ends (FR-G03).
    enum Phase {
        COMMIT,
        REVEAL,
        ENDED,
        CANCELLED,
        FINALIZED,
        FAILED
    }

    struct Auction {
        address seller;
        string metadataURI; // item info (off-chain link)
        bytes32 metadataHash; // hash of the off-chain item data (FR-A07)
        uint256 minBid; // wei
        uint256 deposit; // wei, same for every bidder
        uint64 commitEnd; // unix seconds
        uint64 revealEnd; // unix seconds
        Status status;
        uint32 bidCount; // number of commits (used by cancel + commitIndex)
        address highestBidder;
        uint256 highestBid;
        uint32 highestCommitIndex; // tie-break: smaller index wins (FR-D07)
        bool proceedsWithdrawn;
    }

    struct Bid {
        bytes32 commitment;
        uint32 commitIndex; // 1, 2, 3 ... (0 = never committed)
        bool revealed;
        uint256 amount; // set at reveal
        bool withdrawn;
    }

    // ---------------------------------------------------------------------
    // Constants & storage
    // ---------------------------------------------------------------------

    /// @notice Shortest allowed phase. Short enough for a live demo, long enough
    ///         to absorb block timestamp drift (NFR-04).
    uint64 public constant MIN_DURATION = 1 minutes;
    uint64 public constant MAX_DURATION = 30 days;

    /// @notice Number of auctions created. IDs are 1..auctionCount (FR-A05).
    uint256 public auctionCount;

    mapping(uint256 => Auction) private _auctions;
    mapping(uint256 => mapping(address => Bid)) private _bids;

    // ---------------------------------------------------------------------
    // Events (spec 5.3) — together they let anyone rebuild the whole history (FR-G04)
    // ---------------------------------------------------------------------

    event AuctionCreated(
        uint256 indexed id,
        address indexed seller,
        uint256 minBid,
        uint256 deposit,
        uint64 commitEnd,
        uint64 revealEnd,
        string metadataURI
    );
    event AuctionCancelled(uint256 indexed id);
    event BidCommitted(uint256 indexed id, address indexed bidder, uint32 commitIndex, bytes32 commitment);
    event BidRevealed(uint256 indexed id, address indexed bidder, uint256 amount);
    event AuctionFinalized(uint256 indexed id, address indexed winner, uint256 amount);
    event AuctionFailed(uint256 indexed id);
    event Withdrawn(uint256 indexed id, address indexed account, uint256 amount);
    event ProceedsWithdrawn(uint256 indexed id, address indexed seller, uint256 amount);

    // ---------------------------------------------------------------------
    // Custom errors (spec 5.4 + two additions, see README "Spec additions")
    // ---------------------------------------------------------------------

    error InvalidParams();
    error AuctionNotFound(); // addition: id 0 or id > auctionCount
    error NotSeller();
    error AuctionNotActive();
    error CannotCancel();
    error NotInCommitPhase();
    error NotInRevealPhase();
    error NotEnded();
    error NotFinalized(); // addition: withdraw before finalizeAuction
    error WrongDeposit();
    error WrongPayment();
    error AlreadyCommitted();
    error SellerCannotBid();
    error NoCommitment();
    error AlreadyRevealed();
    error InvalidReveal();
    error BelowMinBid();
    error NothingToWithdraw();
    error TransferFailed();

    // ---------------------------------------------------------------------
    // A. Create (FR-A01~A07)
    // ---------------------------------------------------------------------

    /// @notice Create an auction. The caller becomes the seller.
    /// @return id The new auction id (starts at 1).
    function createAuction(
        string calldata metadataURI,
        bytes32 metadataHash,
        uint256 minBid,
        uint256 deposit,
        uint64 commitDuration,
        uint64 revealDuration
    ) external returns (uint256 id) {
        if (
            minBid == 0 ||
            deposit == 0 ||
            commitDuration < MIN_DURATION ||
            commitDuration > MAX_DURATION ||
            revealDuration < MIN_DURATION ||
            revealDuration > MAX_DURATION
        ) revert InvalidParams();

        id = ++auctionCount;

        Auction storage a = _auctions[id];
        a.seller = msg.sender;
        a.metadataURI = metadataURI;
        a.metadataHash = metadataHash;
        a.minBid = minBid;
        a.deposit = deposit;
        // Deadlines are fixed forever at creation (FR-A04).
        a.commitEnd = uint64(block.timestamp) + commitDuration;
        a.revealEnd = a.commitEnd + revealDuration;
        a.status = Status.ACTIVE;

        _emitCreated(id, a);
    }

    /// @dev Split out only to avoid the compiler's "stack too deep" limit
    ///      (a function can juggle at most ~16 local values at once).
    function _emitCreated(uint256 id, Auction storage a) private {
        emit AuctionCreated(id, a.seller, a.minBid, a.deposit, a.commitEnd, a.revealEnd, a.metadataURI);
    }

    // ---------------------------------------------------------------------
    // B. Cancel (FR-B01~B04)
    // ---------------------------------------------------------------------

    /// @notice Seller can cancel only while nobody has committed.
    function cancelAuction(uint256 id) external {
        Auction storage a = _existing(id);
        if (msg.sender != a.seller) revert NotSeller();
        if (a.status != Status.ACTIVE) revert AuctionNotActive();
        if (a.bidCount > 0) revert CannotCancel();

        a.status = Status.CANCELLED;
        emit AuctionCancelled(id);
    }

    // ---------------------------------------------------------------------
    // C. Commit — sealed bid (FR-C01~C07)
    // ---------------------------------------------------------------------

    /// @notice Submit a sealed bid. Send exactly `deposit` wei.
    /// @param commitment keccak256(abi.encode(id, msg.sender, amountWei, nonce)), computed off-chain.
    ///        The amount and nonce never touch the chain at this stage (FR-C06).
    function commitBid(uint256 id, bytes32 commitment) external payable {
        Auction storage a = _existing(id);
        if (a.status != Status.ACTIVE) revert AuctionNotActive();
        if (block.timestamp >= a.commitEnd) revert NotInCommitPhase();
        if (msg.sender == a.seller) revert SellerCannotBid();
        if (commitment == bytes32(0)) revert InvalidParams(); // an empty hash can never be revealed

        Bid storage b = _bids[id][msg.sender];
        if (b.commitIndex != 0) revert AlreadyCommitted();
        if (msg.value != a.deposit) revert WrongDeposit();

        uint32 index = ++a.bidCount;
        b.commitment = commitment;
        b.commitIndex = index;

        emit BidCommitted(id, msg.sender, index, commitment);
    }

    // ---------------------------------------------------------------------
    // D. Reveal — open the bid and pay it (FR-D01~D09)
    // ---------------------------------------------------------------------

    /// @notice Reveal your bid. Send exactly `amount` wei (decision D1: pay at reveal).
    /// @dev O(1): no loops over bidders (FR-D09, NFR-05).
    function revealBid(uint256 id, uint256 amount, bytes32 nonce) external payable {
        Auction storage a = _existing(id);
        if (a.status != Status.ACTIVE) revert AuctionNotActive();
        if (block.timestamp < a.commitEnd || block.timestamp >= a.revealEnd) revert NotInRevealPhase();

        Bid storage b = _bids[id][msg.sender];
        if (b.commitIndex == 0) revert NoCommitment();
        if (b.revealed) revert AlreadyRevealed();

        // Re-compute the hash and compare (FR-D03). id and msg.sender are part of the
        // hash, so a commitment copied from another auction or bidder fails (E15, NFR-03).
        // On mismatch the bid stays COMMITTED and can be retried in time (S2).
        if (computeCommitment(id, msg.sender, amount, nonce) != b.commitment) revert InvalidReveal();
        if (amount < a.minBid) revert BelowMinBid();
        if (msg.value != amount) revert WrongPayment();

        b.revealed = true;
        b.amount = amount;

        // Keep the running winner up to date, so finalize needs no loop (FR-D07, FR-E03).
        // Tie: the earlier commit (smaller commitIndex) wins, whoever reveals first (S4).
        if (amount > a.highestBid || (amount == a.highestBid && b.commitIndex < a.highestCommitIndex)) {
            a.highestBidder = msg.sender;
            a.highestBid = amount;
            a.highestCommitIndex = b.commitIndex;
        }

        emit BidRevealed(id, msg.sender, amount);
    }

    // ---------------------------------------------------------------------
    // E. Finalize (FR-E01~E06)
    // ---------------------------------------------------------------------

    /// @notice Anyone can close the auction after the reveal phase. Callable once.
    function finalizeAuction(uint256 id) external {
        Auction storage a = _existing(id);
        if (a.status != Status.ACTIVE) revert AuctionNotActive();
        if (block.timestamp < a.revealEnd) revert NotEnded();

        if (a.highestBidder == address(0)) {
            a.status = Status.FAILED;
            emit AuctionFailed(id);
        } else {
            a.status = Status.FINALIZED;
            emit AuctionFinalized(id, a.highestBidder, a.highestBid);
        }
    }

    // ---------------------------------------------------------------------
    // F. Withdraw — pull payment (FR-F01~F09)
    // ---------------------------------------------------------------------

    /// @notice Bidders take back their money after the auction is closed.
    ///         Loser: bid + deposit. Winner: deposit only. Never revealed: nothing (deposit frozen, D3).
    function withdrawBid(uint256 id) external nonReentrant {
        Auction storage a = _existing(id);
        if (a.status == Status.ACTIVE) revert NotFinalized();

        Bid storage b = _bids[id][msg.sender];
        // CANCELLED auctions have no bids, and unrevealed bids are frozen, so both land here.
        if (!b.revealed || b.withdrawn) revert NothingToWithdraw();

        bool isWinner = a.status == Status.FINALIZED && msg.sender == a.highestBidder;
        uint256 payout = isWinner ? a.deposit : a.deposit + b.amount;

        // Checks-Effects-Interactions: mark as paid BEFORE sending (FR-F05).
        b.withdrawn = true;
        _send(msg.sender, payout);

        emit Withdrawn(id, msg.sender, payout);
    }

    /// @notice Seller takes the winning bid, once.
    function withdrawProceeds(uint256 id) external nonReentrant {
        Auction storage a = _existing(id);
        if (msg.sender != a.seller) revert NotSeller();
        if (a.status == Status.ACTIVE) revert NotFinalized();
        if (a.status != Status.FINALIZED || a.proceedsWithdrawn) revert NothingToWithdraw();

        a.proceedsWithdrawn = true;
        uint256 amount = a.highestBid;
        _send(msg.sender, amount);

        emit ProceedsWithdrawn(id, msg.sender, amount);
    }

    // ---------------------------------------------------------------------
    // G. Views (FR-G01~G05)
    // ---------------------------------------------------------------------

    function getAuction(uint256 id) external view returns (Auction memory) {
        return _existing(id);
    }

    function getBid(uint256 id, address bidder) external view returns (Bid memory) {
        _existing(id);
        return _bids[id][bidder];
    }

    function getPhase(uint256 id) external view returns (Phase) {
        Auction storage a = _existing(id);
        if (a.status == Status.CANCELLED) return Phase.CANCELLED;
        if (a.status == Status.FINALIZED) return Phase.FINALIZED;
        if (a.status == Status.FAILED) return Phase.FAILED;
        if (block.timestamp < a.commitEnd) return Phase.COMMIT;
        if (block.timestamp < a.revealEnd) return Phase.REVEAL;
        return Phase.ENDED;
    }

    /// @notice The exact hash rule bidders must use off-chain (spec 4.3).
    ///         Exposed so the web app and verifiers can double-check their encoding.
    /// @dev abi.encode (not encodePacked) avoids ambiguous concatenation.
    function computeCommitment(
        uint256 id,
        address bidder,
        uint256 amount,
        bytes32 nonce
    ) public pure returns (bytes32) {
        return keccak256(abi.encode(id, bidder, amount, nonce));
    }

    // ---------------------------------------------------------------------
    // Internal helpers
    // ---------------------------------------------------------------------

    /// @dev Without this check, an id that was never created would look ACTIVE
    ///      (enum default 0) and could be "finalized" as FAILED.
    function _existing(uint256 id) private view returns (Auction storage a) {
        if (id == 0 || id > auctionCount) revert AuctionNotFound();
        a = _auctions[id];
    }

    /// @dev `call` instead of `transfer` (FR-F08): transfer's 2300 gas limit can break
    ///      smart-contract wallets. Failure reverts the whole withdrawal.
    function _send(address to, uint256 amount) private {
        (bool ok, ) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
