/**
 * The only settings the web app needs (NFR-W02): which chain, which contract, which RPC.
 * Defaults point at a local `npx hardhat node` with the first deployment.
 * For Sepolia, build with:
 *   VITE_CHAIN_ID=11155111 VITE_RPC_URL=https://... VITE_AUCTION_ADDRESS=0x... npm run build
 */
const env = import.meta.env;

const chainId = Number(env.VITE_CHAIN_ID ?? 31337);

const KNOWN_CHAINS: Record<number, { name: string; explorer: string; currency: string }> = {
  31337: { name: "Hardhat Local", explorer: "", currency: "ETH" },
  11155111: { name: "Sepolia", explorer: "https://sepolia.etherscan.io", currency: "SepoliaETH" },
};

const chain = KNOWN_CHAINS[chainId] ?? { name: `Chain ${chainId}`, explorer: "", currency: "ETH" };

export const CONFIG = {
  chainId,
  chainName: chain.name,
  currency: chain.currency,
  explorer: chain.explorer,
  rpcUrl: (env.VITE_RPC_URL as string | undefined) ?? "http://127.0.0.1:8545",
  auctionAddress: (env.VITE_AUCTION_ADDRESS as string | undefined) ?? "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  /** Block where the contract was deployed — event queries start here. */
  deployBlock: Number(env.VITE_DEPLOY_BLOCK ?? 0),
};
