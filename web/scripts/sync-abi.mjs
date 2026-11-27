// Copies the contract ABI from Hardhat's build output into the web app.
// Run after changing the contract:  (root) npx hardhat compile  →  (web) npm run sync-abi
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const artifact = resolve(here, "../../artifacts/contracts/SealedBidAuction.sol/SealedBidAuction.json");
const out = resolve(here, "../src/generated/SealedBidAuction.json");

const { contractName, abi } = JSON.parse(readFileSync(artifact, "utf8"));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ contractName, abi }, null, 2) + "\n");
console.log(`Wrote ${abi.length} ABI entries to src/generated/SealedBidAuction.json`);
