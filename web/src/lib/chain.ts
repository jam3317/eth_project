/**
 * Reading the contract. Uses a plain RPC connection, so everything can be viewed
 * without a wallet (FR-W01, FR-W10: no server, no database — only the chain).
 */
import { Contract, JsonRpcProvider, type ContractRunner } from "ethers";
import artifact from "../generated/SealedBidAuction.json";
import { CONFIG } from "../config";

export const AUCTION_ABI = artifact.abi;

export const readProvider = new JsonRpcProvider(CONFIG.rpcUrl, CONFIG.chainId, { staticNetwork: true });

export function auctionContract(runner: ContractRunner = readProvider) {
  return new Contract(CONFIG.auctionAddress, AUCTION_ABI, runner);
}

export const STATUS = ["ACTIVE", "CANCELLED", "FINALIZED", "FAILED"] as const;
export type Status = (typeof STATUS)[number];
export type Phase = "COMMIT" | "REVEAL" | "ENDED" | "CANCELLED" | "FINALIZED" | "FAILED";

export interface AuctionView {
  id: bigint;
  seller: string;
  metadataURI: string;
  metadataHash: string;
  minBid: bigint;
  deposit: bigint;
  commitEnd: number; // unix seconds
  revealEnd: number;
  status: Status;
  bidCount: number;
  highestBidder: string;
  highestBid: bigint;
  highestCommitIndex: number;
  proceedsWithdrawn: boolean;
}

export interface BidView {
  commitment: string;
  commitIndex: number;
  revealed: boolean;
  amount: bigint;
  withdrawn: boolean;
}

export async function fetchAuctionCount(): Promise<bigint> {
  return auctionContract().auctionCount();
}

export async function fetchAuction(id: bigint): Promise<AuctionView> {
  const a = await auctionContract().getAuction(id);
  return {
    id,
    seller: a.seller,
    metadataURI: a.metadataURI,
    metadataHash: a.metadataHash,
    minBid: a.minBid,
    deposit: a.deposit,
    commitEnd: Number(a.commitEnd),
    revealEnd: Number(a.revealEnd),
    status: STATUS[Number(a.status)],
    bidCount: Number(a.bidCount),
    highestBidder: a.highestBidder,
    highestBid: a.highestBid,
    highestCommitIndex: Number(a.highestCommitIndex),
    proceedsWithdrawn: a.proceedsWithdrawn,
  };
}

export async function fetchAllAuctions(): Promise<AuctionView[]> {
  const count = Number(await fetchAuctionCount());
  const ids = Array.from({ length: count }, (_, i) => BigInt(count - i)); // newest first
  return Promise.all(ids.map(fetchAuction));
}

export async function fetchBid(id: bigint, bidder: string): Promise<BidView> {
  const b = await auctionContract().getBid(id, bidder);
  return {
    commitment: b.commitment,
    commitIndex: Number(b.commitIndex),
    revealed: b.revealed,
    amount: b.amount,
    withdrawn: b.withdrawn,
  };
}

/**
 * Same rule as the contract's getPhase(), computed with a given clock so the
 * countdown updates every second without calling the chain (FR-G03, FR-W09).
 */
export function phaseOf(a: AuctionView, now: number): Phase {
  if (a.status !== "ACTIVE") return a.status;
  if (now < a.commitEnd) return "COMMIT";
  if (now < a.revealEnd) return "REVEAL";
  return "ENDED";
}

/** Latest block time. On a local chain it can run ahead of the wall clock after time travel. */
export async function fetchChainTime(): Promise<number> {
  const block = await readProvider.getBlock("latest");
  return block ? Number(block.timestamp) : Math.floor(Date.now() / 1000);
}

/** True if a contract is deployed at the configured address on the configured chain. */
export async function contractExists(): Promise<boolean> {
  const code = await readProvider.getCode(CONFIG.auctionAddress);
  return code !== "0x";
}
