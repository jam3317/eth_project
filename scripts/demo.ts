/**
 * Demo of scenario S1 on a local chain (FR-H04).
 *   A=0.10, B=0.12, C=0.11 commit → all reveal → finalize → everyone withdraws.
 *
 * Run:  npm run demo
 * (Uses Hardhat's built-in network, so time can be fast-forwarded. Finishes in seconds.)
 */
import { ethers, network } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

const { parseEther, formatEther, keccak256, AbiCoder, hexlify, randomBytes, ZeroHash } = ethers;

function commitmentOf(id: bigint, bidder: string, amount: bigint, nonce: string) {
  return keccak256(AbiCoder.defaultAbiCoder().encode(["uint256", "address", "uint256", "bytes32"], [id, bidder, amount, nonce]));
}

async function main() {
  if (network.name !== "hardhat" && network.name !== "localhost") {
    throw new Error("The demo fast-forwards time, so it only runs on a local network.");
  }

  const [seller, alice, bob, carol] = await ethers.getSigners();
  const MIN_BID = parseEther("0.01");
  const DEPOSIT = parseEther("0.001");
  const FIVE_MIN = 5 * 60;

  console.log("1) Deploy contract");
  const auction = await ethers.deployContract("SealedBidAuction");
  console.log("   address:", await auction.getAddress());

  console.log("2) Seller creates an auction (min 0.01 ETH, deposit 0.001 ETH, 5 min + 5 min)");
  await (await auction.connect(seller).createAuction("ipfs://demo-artwork", ZeroHash, MIN_BID, DEPOSIT, FIVE_MIN, FIVE_MIN)).wait();
  const id = await auction.auctionCount();

  const bidders = [
    { name: "Alice", signer: alice, amount: parseEther("0.10"), nonce: hexlify(randomBytes(32)) },
    { name: "Bob  ", signer: bob, amount: parseEther("0.12"), nonce: hexlify(randomBytes(32)) },
    { name: "Carol", signer: carol, amount: parseEther("0.11"), nonce: hexlify(randomBytes(32)) },
  ];

  console.log("3) Commit phase — only hashes go on-chain");
  for (const b of bidders) {
    const c = commitmentOf(id, b.signer.address, b.amount, b.nonce);
    await (await auction.connect(b.signer).commitBid(id, c, { value: DEPOSIT })).wait();
    console.log(`   ${b.name} committed ${c.slice(0, 18)}…`);
  }

  const a0 = await auction.getAuction(id);
  await time.increaseTo(a0.commitEnd);
  console.log("4) Reveal phase — amount + nonce + payment");
  for (const b of bidders) {
    await (await auction.connect(b.signer).revealBid(id, b.amount, b.nonce, { value: b.amount })).wait();
    console.log(`   ${b.name} revealed ${formatEther(b.amount)} ETH`);
  }

  await time.increaseTo(a0.revealEnd);
  console.log("5) Finalize (anyone can call)");
  await (await auction.connect(carol).finalizeAuction(id)).wait();
  const a = await auction.getAuction(id);
  const winner = bidders.find((b) => b.signer.address === a.highestBidder)!;
  console.log(`   Winner: ${winner.name.trim()} at ${formatEther(a.highestBid)} ETH`);

  console.log("6) Withdrawals (pull payment)");
  for (const b of bidders) {
    const tx = await auction.connect(b.signer).withdrawBid(id);
    const r = await tx.wait();
    const ev = r!.logs.map((l) => auction.interface.parseLog(l)).find((e) => e?.name === "Withdrawn");
    console.log(`   ${b.name} withdrew ${formatEther(ev!.args.amount)} ETH`);
  }
  await (await auction.connect(seller).withdrawProceeds(id)).wait();
  console.log(`   Seller withdrew ${formatEther(a.highestBid)} ETH`);

  const left = await ethers.provider.getBalance(await auction.getAddress());
  console.log(`7) Contract balance left: ${formatEther(left)} ETH (expected 0)`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
