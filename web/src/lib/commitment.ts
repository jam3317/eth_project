/**
 * The sealed-bid hash, encoded exactly like the contract (FR-W06):
 *   keccak256(abi.encode(uint256 auctionId, address bidder, uint256 amountWei, bytes32 nonce))
 */
import { AbiCoder, hexlify, keccak256 } from "ethers";

export function computeCommitment(auctionId: bigint, bidder: string, amountWei: bigint, nonce: string): string {
  return keccak256(
    AbiCoder.defaultAbiCoder().encode(["uint256", "address", "uint256", "bytes32"], [auctionId, bidder, amountWei, nonce]),
  );
}

/** 32 random bytes from the browser's cryptographic generator (FR-W03). Never typed by the user. */
export function newNonce(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return hexlify(bytes);
}

export function isNonce(value: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(value.trim());
}
