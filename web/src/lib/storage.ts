/**
 * Bid secrets (amount + nonce) live ONLY in this browser (NFR-W03).
 * They are saved BEFORE the commit transaction is sent (FR-W04), and can be
 * exported/imported as JSON (W5) so they survive a browser change.
 */
import { getAddress } from "ethers";
import { isNonce } from "./commitment";
import { CONFIG } from "../config";

export interface BidSecret {
  chainId: number;
  contract: string;
  auctionId: string; // decimal string (JSON has no bigint)
  bidder: string;
  amountWei: string;
  nonce: string;
  savedAt: string; // ISO date
}

const KEY = "sealed-bid-auction:secrets:v1";

function sameAddress(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase();
}

export function loadSecrets(): BidSecret[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isSecret) : [];
  } catch {
    return [];
  }
}

function saveAll(list: BidSecret[]) {
  localStorage.setItem(KEY, JSON.stringify(list, null, 2));
}

function sameBid(a: BidSecret, b: Pick<BidSecret, "chainId" | "contract" | "auctionId" | "bidder">) {
  return a.chainId === b.chainId && sameAddress(a.contract, b.contract) && a.auctionId === b.auctionId && sameAddress(a.bidder, b.bidder);
}

/** Insert or replace the secret for (chain, contract, auction, bidder). */
export function saveSecret(secret: BidSecret) {
  const list = loadSecrets().filter((s) => !sameBid(s, secret));
  list.push(secret);
  saveAll(list);
}

export function findSecret(auctionId: bigint, bidder: string): BidSecret | undefined {
  return loadSecrets().find((s) =>
    sameBid(s, { chainId: CONFIG.chainId, contract: CONFIG.auctionAddress, auctionId: auctionId.toString(), bidder }),
  );
}

export function removeSecret(secret: BidSecret) {
  saveAll(loadSecrets().filter((s) => !sameBid(s, secret)));
}

export function secretsForThisContract(): BidSecret[] {
  return loadSecrets().filter((s) => s.chainId === CONFIG.chainId && sameAddress(s.contract, CONFIG.auctionAddress));
}

export function makeSecret(auctionId: bigint, bidder: string, amountWei: bigint, nonce: string): BidSecret {
  return {
    chainId: CONFIG.chainId,
    contract: getAddress(CONFIG.auctionAddress),
    auctionId: auctionId.toString(),
    bidder: getAddress(bidder),
    amountWei: amountWei.toString(),
    nonce,
    savedAt: new Date().toISOString(),
  };
}

export function isSecret(x: unknown): x is BidSecret {
  if (!x || typeof x !== "object") return false;
  const s = x as Record<string, unknown>;
  return (
    typeof s.chainId === "number" &&
    typeof s.contract === "string" &&
    typeof s.auctionId === "string" &&
    /^\d+$/.test(s.auctionId) &&
    typeof s.bidder === "string" &&
    typeof s.amountWei === "string" &&
    /^\d+$/.test(s.amountWei) &&
    typeof s.nonce === "string" &&
    isNonce(s.nonce)
  );
}

/** Accepts one secret or a list. Returns how many were imported. */
export function importSecrets(json: string): number {
  const data = JSON.parse(json);
  const items = (Array.isArray(data) ? data : [data]).filter(isSecret);
  if (items.length === 0) throw new Error("올바른 입찰 비밀값 JSON이 아닙니다.");
  for (const s of items) saveSecret({ ...s, savedAt: s.savedAt ?? new Date().toISOString() });
  return items.length;
}

export function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
