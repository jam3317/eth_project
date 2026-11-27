/**
 * Tests for SealedBidAuction.
 * Each `it(...)` names the requirement (FR-xx) or scenario (S1~S6, E1~E16)
 * from "6조 요구사항 명세서 v0.1" chapter 10, so the spec can be checked line by line.
 *
 * Run:  npx hardhat test
 *       npx hardhat test --grep S4     (only tests whose name contains "S4")
 */
import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { SealedBidAuction } from "../typechain-types";

const { parseEther, keccak256, AbiCoder, hexlify, randomBytes, ZeroHash } = ethers;

// Demo-like defaults (spec chapter 6)
const MIN_BID = parseEther("0.01");
const DEPOSIT = parseEther("0.001");
const COMMIT_DURATION = 5 * 60; // 5 minutes
const REVEAL_DURATION = 5 * 60;

// Status / Phase enum values as numbers (Solidity enums become uint8)
const Status = { ACTIVE: 0n, CANCELLED: 1n, FINALIZED: 2n, FAILED: 3n };
const Phase = { COMMIT: 0n, REVEAL: 1n, ENDED: 2n, CANCELLED: 3n, FINALIZED: 4n, FAILED: 5n };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Same rule as the contract: keccak256(abi.encode(id, bidder, amount, nonce)). */
function commitmentOf(id: bigint, bidder: string, amount: bigint, nonce: string): string {
  return keccak256(
    AbiCoder.defaultAbiCoder().encode(["uint256", "address", "uint256", "bytes32"], [id, bidder, amount, nonce]),
  );
}

/** A fresh 32-byte random secret, like the web app will generate. */
function newNonce(): string {
  return hexlify(randomBytes(32));
}

type Ctx = Awaited<ReturnType<typeof deployFixture>>;

async function createAuction(auction: SealedBidAuction, seller: HardhatEthersSigner) {
  await auction
    .connect(seller)
    .createAuction("ipfs://item-1", ZeroHash, MIN_BID, DEPOSIT, COMMIT_DURATION, REVEAL_DURATION);
  const id = await auction.auctionCount();
  const a = await auction.getAuction(id);
  return { id, commitEnd: a.commitEnd, revealEnd: a.revealEnd };
}

/** Deploys a fresh contract with one auction (id 1). loadFixture re-uses a snapshot, so tests stay fast. */
async function deployFixture() {
  const [seller, alice, bob, carol, dave, stranger] = await ethers.getSigners();
  const auction = await ethers.deployContract("SealedBidAuction");
  const { id, commitEnd, revealEnd } = await createAuction(auction, seller);
  return { auction, seller, alice, bob, carol, dave, stranger, id, commitEnd, revealEnd };
}

/** Commit `amount` for `bidder`. Returns the nonce the bidder must keep for reveal. */
async function commit(ctx: Ctx, bidder: HardhatEthersSigner, amount: bigint, id = ctx.id) {
  const nonce = newNonce();
  await ctx.auction.connect(bidder).commitBid(id, commitmentOf(id, bidder.address, amount, nonce), { value: DEPOSIT });
  return nonce;
}

function reveal(ctx: Ctx, bidder: HardhatEthersSigner, amount: bigint, nonce: string, id = ctx.id) {
  return ctx.auction.connect(bidder).revealBid(id, amount, nonce, { value: amount });
}

const toRevealPhase = (ctx: Ctx) => time.increaseTo(ctx.commitEnd);
const toEnded = (ctx: Ctx) => time.increaseTo(ctx.revealEnd);

/**
 * NFR-10 / E16: contract balance must equal exactly what is still owed + what is frozen.
 * owed = unwithdrawn deposits + unwithdrawn non-winning bids + unwithdrawn seller proceeds
 * frozen = deposits of bidders who never revealed (they are "unwithdrawn deposits" forever)
 */
async function expectFundsInvariant(auction: SealedBidAuction, ids: bigint[], bidders: HardhatEthersSigner[]) {
  let expected = 0n;
  for (const id of ids) {
    const a = await auction.getAuction(id);
    const finalized = a.status === Status.FINALIZED;
    for (const bidder of bidders) {
      const b = await auction.getBid(id, bidder.address);
      if (b.commitIndex === 0n || b.withdrawn) continue;
      expected += a.deposit;
      const isWinner = finalized && bidder.address === a.highestBidder;
      if (b.revealed && !isWinner) expected += b.amount;
    }
    if (finalized && !a.proceedsWithdrawn) expected += a.highestBid;
  }
  expect(await ethers.provider.getBalance(await auction.getAddress())).to.equal(expected);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("SealedBidAuction", function () {
  describe("No privileged functions (FR-H02, S5)", function () {
    it("the ABI has only the expected functions — no owner/admin/pause/setWinner", async function () {
      const { auction } = await loadFixture(deployFixture);
      const names = auction.interface.fragments
        .filter((f) => f.type === "function")
        .map((f) => (f as any).name as string)
        .sort();
      expect(names).to.deep.equal(
        [
          "MAX_DURATION",
          "MIN_DURATION",
          "auctionCount",
          "cancelAuction",
          "commitBid",
          "computeCommitment",
          "createAuction",
          "finalizeAuction",
          "getAuction",
          "getBid",
          "getPhase",
          "revealBid",
          "withdrawBid",
          "withdrawProceeds",
        ].sort(),
      );
      for (const n of names) expect(n.toLowerCase()).to.not.match(/owner|admin|pause|setwinner|upgrade/);
    });

    it("has no receive/fallback, so plain ETH transfers are rejected", async function () {
      const { auction, alice } = await loadFixture(deployFixture);
      await expect(alice.sendTransaction({ to: await auction.getAddress(), value: 1n })).to.be.reverted;
    });
  });

  describe("A. Create auction (FR-A)", function () {
    it("A01~A06: caller is seller, values and deadlines are stored, event is emitted", async function () {
      const { auction, seller } = await loadFixture(deployFixture);
      const hash = keccak256(ethers.toUtf8Bytes("item details"));
      const tx = auction
        .connect(seller)
        .createAuction("ipfs://item-2", hash, MIN_BID, DEPOSIT, COMMIT_DURATION, REVEAL_DURATION);
      await expect(tx).to.emit(auction, "AuctionCreated");

      const now = BigInt(await time.latest());
      const a = await auction.getAuction(2);
      expect(a.seller).to.equal(seller.address);
      expect(a.metadataURI).to.equal("ipfs://item-2");
      expect(a.metadataHash).to.equal(hash);
      expect(a.minBid).to.equal(MIN_BID);
      expect(a.deposit).to.equal(DEPOSIT);
      expect(a.commitEnd).to.equal(now + BigInt(COMMIT_DURATION));
      expect(a.revealEnd).to.equal(now + BigInt(COMMIT_DURATION + REVEAL_DURATION));
      expect(a.status).to.equal(Status.ACTIVE);
      await expect(tx)
        .to.emit(auction, "AuctionCreated")
        .withArgs(2, seller.address, MIN_BID, DEPOSIT, a.commitEnd, a.revealEnd, "ipfs://item-2");
    });

    it("A05: ids start at 1 and increase by 1", async function () {
      const { auction, seller } = await loadFixture(deployFixture);
      expect(await auction.auctionCount()).to.equal(1);
      await createAuction(auction, seller);
      await createAuction(auction, seller);
      expect(await auction.auctionCount()).to.equal(3);
    });

    it("A03 / E14: out-of-range parameters revert with InvalidParams", async function () {
      const { auction, seller } = await loadFixture(deployFixture);
      const c = auction.connect(seller);
      const DAY30 = 30 * 24 * 60 * 60;
      await expect(c.createAuction("x", ZeroHash, 0, DEPOSIT, 300, 300)).to.be.revertedWithCustomError(auction, "InvalidParams");
      await expect(c.createAuction("x", ZeroHash, MIN_BID, 0, 300, 300)).to.be.revertedWithCustomError(auction, "InvalidParams");
      await expect(c.createAuction("x", ZeroHash, MIN_BID, DEPOSIT, 30, 300)).to.be.revertedWithCustomError(auction, "InvalidParams"); // E14
      await expect(c.createAuction("x", ZeroHash, MIN_BID, DEPOSIT, 300, 59)).to.be.revertedWithCustomError(auction, "InvalidParams");
      await expect(c.createAuction("x", ZeroHash, MIN_BID, DEPOSIT, DAY30 + 1, 300)).to.be.revertedWithCustomError(auction, "InvalidParams");
      // exact limits are allowed
      await expect(c.createAuction("x", ZeroHash, 1, 1, 60, DAY30)).to.emit(auction, "AuctionCreated");
    });

    it("unknown auction ids revert with AuctionNotFound", async function () {
      const { auction, alice } = await loadFixture(deployFixture);
      for (const bad of [0n, 99n]) {
        await expect(auction.finalizeAuction(bad)).to.be.revertedWithCustomError(auction, "AuctionNotFound");
        await expect(auction.connect(alice).commitBid(bad, ethers.id("x"), { value: DEPOSIT })).to.be.revertedWithCustomError(auction, "AuctionNotFound");
        await expect(auction.getAuction(bad)).to.be.revertedWithCustomError(auction, "AuctionNotFound");
        await expect(auction.getPhase(bad)).to.be.revertedWithCustomError(auction, "AuctionNotFound");
      }
    });
  });

  describe("B. Cancel (FR-B)", function () {
    it("B01/B04: seller can cancel while there are no commits", async function () {
      const ctx = await loadFixture(deployFixture);
      await expect(ctx.auction.connect(ctx.seller).cancelAuction(ctx.id)).to.emit(ctx.auction, "AuctionCancelled").withArgs(ctx.id);
      expect(await ctx.auction.getPhase(ctx.id)).to.equal(Phase.CANCELLED);
    });

    it("E8 / B01: after one commit, cancel reverts with CannotCancel", async function () {
      const ctx = await loadFixture(deployFixture);
      await commit(ctx, ctx.alice, parseEther("0.1"));
      await expect(ctx.auction.connect(ctx.seller).cancelAuction(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "CannotCancel");
    });

    it("B02: only the seller can cancel", async function () {
      const ctx = await loadFixture(deployFixture);
      await expect(ctx.auction.connect(ctx.alice).cancelAuction(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NotSeller");
    });

    it("B03: a cancelled auction rejects every state change", async function () {
      const ctx = await loadFixture(deployFixture);
      await ctx.auction.connect(ctx.seller).cancelAuction(ctx.id);
      const A = ctx.auction;
      await expect(A.connect(ctx.seller).cancelAuction(ctx.id)).to.be.revertedWithCustomError(A, "AuctionNotActive");
      await expect(A.connect(ctx.alice).commitBid(ctx.id, ethers.id("x"), { value: DEPOSIT })).to.be.revertedWithCustomError(A, "AuctionNotActive");
      await toRevealPhase(ctx);
      await expect(A.connect(ctx.alice).revealBid(ctx.id, MIN_BID, ZeroHash, { value: MIN_BID })).to.be.revertedWithCustomError(A, "AuctionNotActive");
      await toEnded(ctx);
      await expect(A.finalizeAuction(ctx.id)).to.be.revertedWithCustomError(A, "AuctionNotActive");
      await expect(A.connect(ctx.alice).withdrawBid(ctx.id)).to.be.revertedWithCustomError(A, "NothingToWithdraw");
      await expect(A.connect(ctx.seller).withdrawProceeds(ctx.id)).to.be.revertedWithCustomError(A, "NothingToWithdraw");
    });
  });

  describe("C. Commit — sealed bid (FR-C)", function () {
    it("C04/C07: stores commitment and commit order, emits BidCommitted", async function () {
      const ctx = await loadFixture(deployFixture);
      const nonce = newNonce();
      const c = commitmentOf(ctx.id, ctx.alice.address, parseEther("0.1"), nonce);
      await expect(ctx.auction.connect(ctx.alice).commitBid(ctx.id, c, { value: DEPOSIT }))
        .to.emit(ctx.auction, "BidCommitted")
        .withArgs(ctx.id, ctx.alice.address, 1, c);
      await commit(ctx, ctx.bob, parseEther("0.2"));

      const a = await ctx.auction.getBid(ctx.id, ctx.alice.address);
      expect(a.commitment).to.equal(c);
      expect(a.commitIndex).to.equal(1);
      expect(a.revealed).to.equal(false);
      expect((await ctx.auction.getBid(ctx.id, ctx.bob.address)).commitIndex).to.equal(2);
      expect((await ctx.auction.getAuction(ctx.id)).bidCount).to.equal(2);
    });

    it("C06: the commit transaction contains only the id and the hash (no amount, no nonce)", async function () {
      const ctx = await loadFixture(deployFixture);
      const amount = parseEther("0.123456789");
      const nonce = newNonce();
      const c = commitmentOf(ctx.id, ctx.alice.address, amount, nonce);
      const tx = await ctx.auction.connect(ctx.alice).commitBid(ctx.id, c, { value: DEPOSIT });
      const data = tx.data.toLowerCase();
      expect(data).to.include(c.slice(2).toLowerCase());
      expect(data).to.not.include(nonce.slice(2).toLowerCase());
      expect(data).to.not.include(ethers.toBeHex(amount, 32).slice(2));
      expect(tx.value).to.equal(DEPOSIT); // every bidder sends the same value
    });

    it("E13 / C02: deposit must match exactly (more or less is rejected)", async function () {
      const ctx = await loadFixture(deployFixture);
      const c = ethers.id("any");
      await expect(ctx.auction.connect(ctx.alice).commitBid(ctx.id, c, { value: DEPOSIT - 1n })).to.be.revertedWithCustomError(ctx.auction, "WrongDeposit");
      await expect(ctx.auction.connect(ctx.alice).commitBid(ctx.id, c, { value: DEPOSIT + 1n })).to.be.revertedWithCustomError(ctx.auction, "WrongDeposit");
      await expect(ctx.auction.connect(ctx.alice).commitBid(ctx.id, c, { value: 0 })).to.be.revertedWithCustomError(ctx.auction, "WrongDeposit");
    });

    it("E2 / C03: a second commit from the same address reverts with AlreadyCommitted", async function () {
      const ctx = await loadFixture(deployFixture);
      await commit(ctx, ctx.alice, parseEther("0.1"));
      await expect(commit(ctx, ctx.alice, parseEther("0.2"))).to.be.revertedWithCustomError(ctx.auction, "AlreadyCommitted");
    });

    it("C05: the seller cannot bid on their own auction", async function () {
      const ctx = await loadFixture(deployFixture);
      await expect(commit(ctx, ctx.seller, parseEther("0.1"))).to.be.revertedWithCustomError(ctx.auction, "SellerCannotBid");
    });

    it("an empty commitment (0x00…) is rejected", async function () {
      const ctx = await loadFixture(deployFixture);
      await expect(ctx.auction.connect(ctx.alice).commitBid(ctx.id, ZeroHash, { value: DEPOSIT })).to.be.revertedWithCustomError(ctx.auction, "InvalidParams");
    });

    it("E1 / C01: the last second before commitEnd works; from commitEnd it reverts", async function () {
      const ctx = await loadFixture(deployFixture);
      await time.setNextBlockTimestamp(ctx.commitEnd - 1n);
      await commit(ctx, ctx.alice, parseEther("0.1"));
      await time.setNextBlockTimestamp(ctx.commitEnd);
      await expect(commit(ctx, ctx.bob, parseEther("0.1"))).to.be.revertedWithCustomError(ctx.auction, "NotInCommitPhase");
    });
  });

  describe("D. Reveal — open and pay (FR-D)", function () {
    it("E3: revealing before commitEnd reverts with NotInRevealPhase", async function () {
      const ctx = await loadFixture(deployFixture);
      const amount = parseEther("0.1");
      const nonce = await commit(ctx, ctx.alice, amount);
      await expect(reveal(ctx, ctx.alice, amount, nonce)).to.be.revertedWithCustomError(ctx.auction, "NotInRevealPhase");
    });

    it("D01 boundaries / E4: reveal works from commitEnd exactly, and fails from revealEnd", async function () {
      const ctx = await loadFixture(deployFixture);
      const amount = parseEther("0.1");
      const nA = await commit(ctx, ctx.alice, amount);
      const nB = await commit(ctx, ctx.bob, amount);
      await time.setNextBlockTimestamp(ctx.commitEnd);
      await reveal(ctx, ctx.alice, amount, nA); // first second of reveal phase
      await time.setNextBlockTimestamp(ctx.revealEnd);
      await expect(reveal(ctx, ctx.bob, amount, nB)).to.be.revertedWithCustomError(ctx.auction, "NotInRevealPhase"); // E4
    });

    it("D06/D08: a valid reveal stores the amount, marks REVEALED, emits BidRevealed", async function () {
      const ctx = await loadFixture(deployFixture);
      const amount = parseEther("0.1");
      const nonce = await commit(ctx, ctx.alice, amount);
      await toRevealPhase(ctx);
      await expect(reveal(ctx, ctx.alice, amount, nonce))
        .to.emit(ctx.auction, "BidRevealed")
        .withArgs(ctx.id, ctx.alice.address, amount);
      const b = await ctx.auction.getBid(ctx.id, ctx.alice.address);
      expect(b.revealed).to.equal(true);
      expect(b.amount).to.equal(amount);
    });

    it("D02: no commit → NoCommitment; second reveal → AlreadyRevealed", async function () {
      const ctx = await loadFixture(deployFixture);
      const amount = parseEther("0.1");
      const nonce = await commit(ctx, ctx.alice, amount);
      await toRevealPhase(ctx);
      await expect(reveal(ctx, ctx.bob, amount, nonce)).to.be.revertedWithCustomError(ctx.auction, "NoCommitment");
      await reveal(ctx, ctx.alice, amount, nonce);
      await expect(reveal(ctx, ctx.alice, amount, nonce)).to.be.revertedWithCustomError(ctx.auction, "AlreadyRevealed");
    });

    it("S2 / D03: wrong amount or nonce → InvalidReveal; the correct values still work afterwards", async function () {
      const ctx = await loadFixture(deployFixture);
      const amount = parseEther("0.1");
      const nonce = await commit(ctx, ctx.alice, amount);
      await toRevealPhase(ctx);

      await expect(reveal(ctx, ctx.alice, parseEther("0.2"), nonce)).to.be.revertedWithCustomError(ctx.auction, "InvalidReveal");
      await expect(reveal(ctx, ctx.alice, amount, newNonce())).to.be.revertedWithCustomError(ctx.auction, "InvalidReveal");
      expect((await ctx.auction.getBid(ctx.id, ctx.alice.address)).revealed).to.equal(false); // still COMMITTED

      await expect(reveal(ctx, ctx.alice, amount, nonce)).to.emit(ctx.auction, "BidRevealed");
    });

    it("E5 / D04: hash matches but amount < minBid → BelowMinBid", async function () {
      const ctx = await loadFixture(deployFixture);
      const low = MIN_BID - 1n;
      const nonce = await commit(ctx, ctx.alice, low);
      await toRevealPhase(ctx);
      await expect(reveal(ctx, ctx.alice, low, nonce)).to.be.revertedWithCustomError(ctx.auction, "BelowMinBid");
    });

    it("E5 boundary: a bid of exactly minBid is accepted", async function () {
      const ctx = await loadFixture(deployFixture);
      const nonce = await commit(ctx, ctx.alice, MIN_BID);
      await toRevealPhase(ctx);
      await expect(reveal(ctx, ctx.alice, MIN_BID, nonce)).to.emit(ctx.auction, "BidRevealed");
    });

    it("E6 / D05: msg.value different from the revealed amount → WrongPayment", async function () {
      const ctx = await loadFixture(deployFixture);
      const amount = parseEther("0.1");
      const nonce = await commit(ctx, ctx.alice, amount);
      await toRevealPhase(ctx);
      const A = ctx.auction.connect(ctx.alice);
      await expect(A.revealBid(ctx.id, amount, nonce, { value: amount - 1n })).to.be.revertedWithCustomError(ctx.auction, "WrongPayment");
      await expect(A.revealBid(ctx.id, amount, nonce, { value: amount + 1n })).to.be.revertedWithCustomError(ctx.auction, "WrongPayment");
      await expect(A.revealBid(ctx.id, amount, nonce, { value: 0 })).to.be.revertedWithCustomError(ctx.auction, "WrongPayment");
    });

    it("E15 / NFR-03: a commitment copied from another auction or bidder cannot be revealed", async function () {
      const ctx = await loadFixture(deployFixture);
      const { id: id2 } = await createAuction(ctx.auction, ctx.seller);
      const amount = parseEther("0.1");

      // Alice commits in auction 1. Bob watches the chain and copies her hash into auction 1 and 2.
      const aliceNonce = await commit(ctx, ctx.alice, amount);
      const aliceHash = (await ctx.auction.getBid(ctx.id, ctx.alice.address)).commitment;
      await ctx.auction.connect(ctx.bob).commitBid(ctx.id, aliceHash, { value: DEPOSIT });
      await ctx.auction.connect(ctx.alice).commitBid(id2, aliceHash, { value: DEPOSIT });

      await toRevealPhase(ctx);
      // Even with Alice's real amount and nonce, the copies fail: the hash includes id and sender.
      await expect(reveal(ctx, ctx.bob, amount, aliceNonce)).to.be.revertedWithCustomError(ctx.auction, "InvalidReveal");
      await expect(reveal(ctx, ctx.alice, amount, aliceNonce, id2)).to.be.revertedWithCustomError(ctx.auction, "InvalidReveal");
      await expect(reveal(ctx, ctx.alice, amount, aliceNonce)).to.emit(ctx.auction, "BidRevealed"); // the original works
    });

    it("D07: each higher reveal becomes the new highest bid", async function () {
      const ctx = await loadFixture(deployFixture);
      const nA = await commit(ctx, ctx.alice, parseEther("0.10"));
      const nB = await commit(ctx, ctx.bob, parseEther("0.12"));
      const nC = await commit(ctx, ctx.carol, parseEther("0.11"));
      await toRevealPhase(ctx);

      await reveal(ctx, ctx.alice, parseEther("0.10"), nA);
      expect((await ctx.auction.getAuction(ctx.id)).highestBidder).to.equal(ctx.alice.address);
      await reveal(ctx, ctx.bob, parseEther("0.12"), nB);
      expect((await ctx.auction.getAuction(ctx.id)).highestBidder).to.equal(ctx.bob.address);
      await reveal(ctx, ctx.carol, parseEther("0.11"), nC);
      const a = await ctx.auction.getAuction(ctx.id);
      expect(a.highestBidder).to.equal(ctx.bob.address);
      expect(a.highestBid).to.equal(parseEther("0.12"));
    });

    it("S4 / D07: tie — A committed first, B revealed first → A wins", async function () {
      const ctx = await loadFixture(deployFixture);
      const amount = parseEther("0.12");
      const nA = await commit(ctx, ctx.alice, amount); // commitIndex 1
      const nB = await commit(ctx, ctx.bob, amount); // commitIndex 2
      await toRevealPhase(ctx);

      await reveal(ctx, ctx.bob, amount, nB); // B reveals first
      expect((await ctx.auction.getAuction(ctx.id)).highestBidder).to.equal(ctx.bob.address);
      await reveal(ctx, ctx.alice, amount, nA); // A reveals second but committed earlier
      expect((await ctx.auction.getAuction(ctx.id)).highestBidder).to.equal(ctx.alice.address);

      await toEnded(ctx);
      await expect(ctx.auction.finalizeAuction(ctx.id))
        .to.emit(ctx.auction, "AuctionFinalized")
        .withArgs(ctx.id, ctx.alice.address, amount);
    });

    it("S4 reverse order: the earlier committer keeps the lead when the later one reveals the same amount", async function () {
      const ctx = await loadFixture(deployFixture);
      const amount = parseEther("0.12");
      const nA = await commit(ctx, ctx.alice, amount);
      const nB = await commit(ctx, ctx.bob, amount);
      await toRevealPhase(ctx);
      await reveal(ctx, ctx.alice, amount, nA);
      await reveal(ctx, ctx.bob, amount, nB);
      expect((await ctx.auction.getAuction(ctx.id)).highestBidder).to.equal(ctx.alice.address);
    });

    it("D09: reveal gas does not grow with the number of bidders", async function () {
      const ctx = await loadFixture(deployFixture);
      const signers = (await ethers.getSigners()).slice(1, 13); // 12 bidders
      const amount = parseEther("0.05");
      const nonces: string[] = [];
      for (const s of signers) nonces.push(await commit(ctx, s, amount));
      await toRevealPhase(ctx);

      // Reveal #1 sets the highest bid. Reveals #2..#12 are equal (not higher, later index) → same code path.
      await reveal(ctx, signers[0], amount, nonces[0]);
      const gas: bigint[] = [];
      for (let i = 1; i < signers.length; i++) {
        const r = await (await reveal(ctx, signers[i], amount, nonces[i])).wait();
        gas.push(r!.gasUsed);
      }
      // 2nd bidder and 12th bidder pay the same gas. The small tolerance only covers calldata:
      // random nonces contain a different number of zero bytes (4 vs 16 gas per byte).
      const spread = gas.reduce((m, g) => (g > m ? g : m), 0n) - gas.reduce((m, g) => (g < m ? g : m), gas[0]);
      expect(spread).to.be.lessThanOrEqual(400n);
    });

    it("computeCommitment matches the ethers encoding used by the web app (FR-W06)", async function () {
      const { auction, alice } = await loadFixture(deployFixture);
      const nonce = newNonce();
      const amount = parseEther("0.42");
      expect(await auction.computeCommitment(7, alice.address, amount, nonce)).to.equal(commitmentOf(7n, alice.address, amount, nonce));
    });
  });

  describe("E. Finalize (FR-E)", function () {
    it("E12: before revealEnd → NotEnded; from revealEnd anyone can finalize", async function () {
      const ctx = await loadFixture(deployFixture);
      await expect(ctx.auction.finalizeAuction(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NotEnded");
      await time.setNextBlockTimestamp(ctx.revealEnd - 1n);
      await expect(ctx.auction.connect(ctx.stranger).finalizeAuction(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NotEnded");
      await time.setNextBlockTimestamp(ctx.revealEnd);
      await expect(ctx.auction.connect(ctx.stranger).finalizeAuction(ctx.id)).to.emit(ctx.auction, "AuctionFailed");
    });

    it("G03: phase moves COMMIT → REVEAL → ENDED → FINALIZED", async function () {
      const ctx = await loadFixture(deployFixture);
      const amount = parseEther("0.1");
      expect(await ctx.auction.getPhase(ctx.id)).to.equal(Phase.COMMIT);
      const nonce = await commit(ctx, ctx.alice, amount);
      await toRevealPhase(ctx);
      expect(await ctx.auction.getPhase(ctx.id)).to.equal(Phase.REVEAL);
      await reveal(ctx, ctx.alice, amount, nonce);
      await toEnded(ctx);
      expect(await ctx.auction.getPhase(ctx.id)).to.equal(Phase.ENDED);
      await ctx.auction.finalizeAuction(ctx.id);
      expect(await ctx.auction.getPhase(ctx.id)).to.equal(Phase.FINALIZED);
    });

    it("E7: zero commits → FAILED with AuctionFailed", async function () {
      const ctx = await loadFixture(deployFixture);
      await toEnded(ctx);
      await expect(ctx.auction.finalizeAuction(ctx.id)).to.emit(ctx.auction, "AuctionFailed").withArgs(ctx.id);
      expect((await ctx.auction.getAuction(ctx.id)).status).to.equal(Status.FAILED);
      expect(await ctx.auction.getPhase(ctx.id)).to.equal(Phase.FAILED);
    });

    it("commits but no reveals → FAILED, and the deposits stay frozen", async function () {
      const ctx = await loadFixture(deployFixture);
      await commit(ctx, ctx.alice, parseEther("0.1"));
      await commit(ctx, ctx.bob, parseEther("0.2"));
      await toEnded(ctx);
      await expect(ctx.auction.finalizeAuction(ctx.id)).to.emit(ctx.auction, "AuctionFailed");
      await expect(ctx.auction.connect(ctx.alice).withdrawBid(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NothingToWithdraw");
      expect(await ethers.provider.getBalance(await ctx.auction.getAddress())).to.equal(DEPOSIT * 2n);
      await expectFundsInvariant(ctx.auction, [ctx.id], [ctx.alice, ctx.bob]);
    });

    it("E06 / S5: finalize works once; the second call reverts with AuctionNotActive", async function () {
      const ctx = await loadFixture(deployFixture);
      await toEnded(ctx);
      await ctx.auction.finalizeAuction(ctx.id);
      await expect(ctx.auction.connect(ctx.stranger).finalizeAuction(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "AuctionNotActive");
    });
  });

  describe("F. Withdraw — pull payment (FR-F)", function () {
    /** Runs scenario S1 up to finalize: A=0.10, B=0.12, C=0.11, everyone reveals. */
    async function s1Finalized() {
      const ctx = await loadFixture(deployFixture);
      const bids = { alice: parseEther("0.10"), bob: parseEther("0.12"), carol: parseEther("0.11") };
      const nA = await commit(ctx, ctx.alice, bids.alice);
      const nB = await commit(ctx, ctx.bob, bids.bob);
      const nC = await commit(ctx, ctx.carol, bids.carol);
      await toRevealPhase(ctx);
      await reveal(ctx, ctx.alice, bids.alice, nA);
      await reveal(ctx, ctx.bob, bids.bob, nB);
      await reveal(ctx, ctx.carol, bids.carol, nC);
      await toEnded(ctx);
      await expect(ctx.auction.finalizeAuction(ctx.id))
        .to.emit(ctx.auction, "AuctionFinalized")
        .withArgs(ctx.id, ctx.bob.address, bids.bob);
      return { ctx, bids };
    }

    it("S1: B wins at 0.12; A and C get bid + deposit, B gets deposit, seller gets 0.12", async function () {
      const { ctx, bids } = await s1Finalized();
      const A = ctx.auction;
      const all = [ctx.alice, ctx.bob, ctx.carol];
      await expectFundsInvariant(A, [ctx.id], all);

      await expect(A.connect(ctx.alice).withdrawBid(ctx.id)).to.changeEtherBalances([ctx.alice, A], [bids.alice + DEPOSIT, -(bids.alice + DEPOSIT)]);
      await expect(A.connect(ctx.carol).withdrawBid(ctx.id)).to.changeEtherBalances([ctx.carol, A], [bids.carol + DEPOSIT, -(bids.carol + DEPOSIT)]);
      await expect(A.connect(ctx.bob).withdrawBid(ctx.id))
        .to.emit(A, "Withdrawn")
        .withArgs(ctx.id, ctx.bob.address, DEPOSIT);
      await expectFundsInvariant(A, [ctx.id], all);

      await expect(A.connect(ctx.seller).withdrawProceeds(ctx.id))
        .to.emit(A, "ProceedsWithdrawn")
        .withArgs(ctx.id, ctx.seller.address, bids.bob);
      expect(await ethers.provider.getBalance(await A.getAddress())).to.equal(0); // E16: everything paid out
    });

    it("S3: the highest bidder never reveals → next best wins; their deposit is frozen", async function () {
      const ctx = await loadFixture(deployFixture);
      const nA = await commit(ctx, ctx.alice, parseEther("0.10"));
      await commit(ctx, ctx.bob, parseEther("0.12")); // Bob will not reveal
      const nC = await commit(ctx, ctx.carol, parseEther("0.11"));
      await toRevealPhase(ctx);
      await reveal(ctx, ctx.alice, parseEther("0.10"), nA);
      await reveal(ctx, ctx.carol, parseEther("0.11"), nC);
      await toEnded(ctx);
      await expect(ctx.auction.finalizeAuction(ctx.id))
        .to.emit(ctx.auction, "AuctionFinalized")
        .withArgs(ctx.id, ctx.carol.address, parseEther("0.11"));

      await expect(ctx.auction.connect(ctx.bob).withdrawBid(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NothingToWithdraw");
      await ctx.auction.connect(ctx.alice).withdrawBid(ctx.id);
      await ctx.auction.connect(ctx.carol).withdrawBid(ctx.id);
      await ctx.auction.connect(ctx.seller).withdrawProceeds(ctx.id);
      // E16: only Bob's frozen deposit remains
      expect(await ethers.provider.getBalance(await ctx.auction.getAddress())).to.equal(DEPOSIT);
      await expectFundsInvariant(ctx.auction, [ctx.id], [ctx.alice, ctx.bob, ctx.carol]);
    });

    it("E9 / F06: a second withdrawBid reverts with NothingToWithdraw", async function () {
      const { ctx } = await s1Finalized();
      await ctx.auction.connect(ctx.alice).withdrawBid(ctx.id);
      await expect(ctx.auction.connect(ctx.alice).withdrawBid(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NothingToWithdraw");
    });

    it("F03 / E11: only the seller can take proceeds, and only once", async function () {
      const { ctx } = await s1Finalized();
      await expect(ctx.auction.connect(ctx.alice).withdrawProceeds(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NotSeller"); // E11
      await ctx.auction.connect(ctx.seller).withdrawProceeds(ctx.id);
      await expect(ctx.auction.connect(ctx.seller).withdrawProceeds(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NothingToWithdraw");
    });

    it("F09: no withdrawals before finalize (NotFinalized)", async function () {
      const ctx = await loadFixture(deployFixture);
      const amount = parseEther("0.1");
      const nonce = await commit(ctx, ctx.alice, amount);
      await toRevealPhase(ctx);
      await reveal(ctx, ctx.alice, amount, nonce);
      await toEnded(ctx);
      await expect(ctx.auction.connect(ctx.alice).withdrawBid(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NotFinalized");
      await expect(ctx.auction.connect(ctx.seller).withdrawProceeds(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NotFinalized");
    });

    it("a FAILED auction has no proceeds; a stranger has nothing to withdraw", async function () {
      const ctx = await loadFixture(deployFixture);
      await toEnded(ctx);
      await ctx.auction.finalizeAuction(ctx.id);
      await expect(ctx.auction.connect(ctx.seller).withdrawProceeds(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NothingToWithdraw");
      await expect(ctx.auction.connect(ctx.stranger).withdrawBid(ctx.id)).to.be.revertedWithCustomError(ctx.auction, "NothingToWithdraw");
    });

    it("E10 / F05: a malicious contract cannot withdraw twice by re-entering", async function () {
      const ctx = await loadFixture(deployFixture);
      const attacker = await ethers.deployContract("ReentrancyAttacker", [await ctx.auction.getAddress()]);
      const attackerAddr = await attacker.getAddress();
      const amount = parseEther("0.10");
      const nonce = newNonce();

      await attacker.commit(ctx.id, commitmentOf(ctx.id, attackerAddr, amount, nonce), { value: DEPOSIT });
      const nBob = await commit(ctx, ctx.bob, parseEther("0.20")); // Bob wins, so attacker is a loser owed bid + deposit
      await toRevealPhase(ctx);
      await attacker.reveal(ctx.id, amount, nonce, { value: amount });
      await reveal(ctx, ctx.bob, parseEther("0.20"), nBob);
      await toEnded(ctx);
      await ctx.auction.finalizeAuction(ctx.id);

      await expect(attacker.withdraw()).to.changeEtherBalance(attacker, amount + DEPOSIT); // paid exactly once
      expect(await attacker.reentryBlocked()).to.equal(true);
      expect(await attacker.receiveCount()).to.equal(1);
      await expectFundsInvariant(ctx.auction, [ctx.id], [ctx.bob]);
    });

    it("F08: if the receiver rejects ETH, the withdrawal reverts with TransferFailed and can be retried", async function () {
      const ctx = await loadFixture(deployFixture);
      const attacker = await ethers.deployContract("ReentrancyAttacker", [await ctx.auction.getAddress()]);
      const attackerAddr = await attacker.getAddress();
      const amount = parseEther("0.10");
      const nonce = newNonce();
      await attacker.commit(ctx.id, commitmentOf(ctx.id, attackerAddr, amount, nonce), { value: DEPOSIT });
      await toRevealPhase(ctx);
      await attacker.reveal(ctx.id, amount, nonce, { value: amount });
      await toEnded(ctx);
      await ctx.auction.finalizeAuction(ctx.id);

      await attacker.setRejectPayments(true);
      await expect(attacker.withdraw()).to.be.revertedWithCustomError(ctx.auction, "TransferFailed");
      expect((await ctx.auction.getBid(ctx.id, attackerAddr)).withdrawn).to.equal(false); // nothing was lost
    });

    it("E16 / NFR-10: funds invariant holds across several auctions at every step", async function () {
      const ctx = await loadFixture(deployFixture);
      const { id: id2 } = await createAuction(ctx.auction, ctx.seller);
      const people = [ctx.alice, ctx.bob, ctx.carol, ctx.dave];
      const ids = [ctx.id, id2];
      const check = () => expectFundsInvariant(ctx.auction, ids, people);

      const n1 = await commit(ctx, ctx.alice, parseEther("0.3"));
      const n2 = await commit(ctx, ctx.bob, parseEther("0.2"));
      await commit(ctx, ctx.carol, parseEther("0.5")); // never reveals
      const n4 = await commit(ctx, ctx.dave, parseEther("0.4"), id2);
      await check();

      await toRevealPhase(ctx);
      await reveal(ctx, ctx.alice, parseEther("0.3"), n1);
      await reveal(ctx, ctx.bob, parseEther("0.2"), n2);
      await reveal(ctx, ctx.dave, parseEther("0.4"), n4, id2);
      await check();

      await toEnded(ctx);
      await ctx.auction.finalizeAuction(ctx.id);
      await ctx.auction.finalizeAuction(id2);
      await check();

      for (const [who, id] of [[ctx.alice, ctx.id], [ctx.bob, ctx.id], [ctx.dave, id2]] as const) {
        await ctx.auction.connect(who).withdrawBid(id);
        await check();
      }
      await ctx.auction.connect(ctx.seller).withdrawProceeds(ctx.id);
      await ctx.auction.connect(ctx.seller).withdrawProceeds(id2);
      await check();
      expect(await ethers.provider.getBalance(await ctx.auction.getAddress())).to.equal(DEPOSIT); // Carol's frozen deposit
    });
  });
});
