# Sealed-Bid Auction (Commit–Reveal)

A verifiable **first-price sealed-bid auction** on Ethereum.
SKKU Blockchain, Team 6 — final project, Tier 1 (smart contract).

- Bids stay **secret** during the commit phase: only a hash goes on-chain.
- Any change to a bid after committing is **detected** at reveal (the hash would not match).
- Anyone can **verify** the result: all state and events are public, and the contract has no admin.

## How an auction works

| Phase | Who | What happens |
| --- | --- | --- |
| Create | Seller | Sets min bid, deposit, commit duration, reveal duration (1 min – 30 days each) |
| Commit | Bidders | Send `keccak256(abi.encode(auctionId, bidder, amountWei, nonce))` + the deposit |
| Reveal | Bidders | Send `amount` + `nonce` **and pay `amount`**. The contract re-computes the hash |
| Finalize | Anyone | After `revealEnd`. Highest revealed bid wins; ties go to the earlier commit |
| Withdraw | Everyone | Losers: bid + deposit. Winner: deposit. Seller: winning bid. Never revealed: deposit frozen |

The contract never sends money on its own. Every payout is pulled by the receiver (`withdrawBid`, `withdrawProceeds`).

## Quick start

```bash
npm install          # install everything in package.json
npm test             # run all 45 tests
npm run demo         # play scenario S1 on a local chain (~5 seconds)
npm run test:gas     # tests + gas report
npm run coverage     # test coverage report (coverage/index.html)
```

## Web app (Tier 2)

A static React site in `web/` (Vite + React + TypeScript + ethers v6). No server, no database: every screen is built from contract calls and events.

| Screen | Route | What you can do |
| --- | --- | --- |
| Auction list (W2) | `#/` | All auctions, phase badge, countdown |
| Create (W3) | `#/create` | Seller form, "시연 모드" preset (2 min / 2 min) |
| Auction detail (W4) | `#/auction/1` | Commit → Reveal → Finalize → Withdraw, depending on the phase |
| My bids (W5) | `#/my` | Saved secrets, export / import JSON |
| Verifier (W6) | `#/verify/1` | Event timeline, independent winner check, commitment checker |

Bid secrets (amount + nonce) are saved in the browser **before** the commit is sent, and never leave the browser.

### Run it locally (3 terminals)

```bash
npm run node                 # 1) local blockchain on :8545 (keep it running)
npm run deploy:local         # 2) deploy the contract → 0x5FbDB2315678afecb367f032d93F642f64180aa3
npm run web:install          # 3) first time only
npm run web:dev              #    then open http://localhost:5173
```

In MetaMask: add network **Hardhat Local** (RPC `http://127.0.0.1:8545`, chain ID `31337`), then import one of the test accounts that `npm run node` prints. Those keys are public test keys: never send real ETH to them.
If you restart `npm run node`, MetaMask may show a nonce error: Settings → Advanced → **Clear activity tab data**.

After changing the contract: `npx hardhat compile` then `npm run web:sync-abi`.

### Build for Sepolia

```bash
VITE_CHAIN_ID=11155111 VITE_RPC_URL=https://… VITE_AUCTION_ADDRESS=0x… VITE_DEPLOY_BLOCK=… npm run web:build
```

The `web/dist/` folder can be uploaded to any static host (GitHub Pages, Vercel).

## Project layout

```text
contracts/
  SealedBidAuction.sol        the auction contract
  test/ReentrancyAttacker.sol test-only malicious bidder (scenario E10)
test/SealedBidAuction.test.ts tests, named after the spec (FR-xx, S1~S5, E1~E16)
scripts/demo.ts               scenario S1 end to end (FR-H04)
scripts/deploy.ts             deploy (+ Etherscan verify on Sepolia)
hardhat.config.ts             compiler 0.8.28, optimizer on, EVM cancun
web/                          the web app (see "Web app" above)
  src/lib/                    chain reads, wallet, commitment, secret storage, error messages
  src/pages/                  one file per screen
```

## Spec coverage

All scenarios in chapter 10 of the requirements spec have a test:

| Scenario | Test |
| --- | --- |
| S1 full auction | `S1: B wins at 0.12 …` |
| S2 wrong reveal, then retry | `S2 / D03 …` |
| S3 top bidder never reveals | `S3 …` |
| S4 tie → earlier commit wins | `S4 / D07 …`, `S4 reverse order …` |
| S5 no way to change the winner | `No privileged functions (FR-H02, S5)`, `E06 / S5 …` |
| E1–E16 | one test each, the test name starts with the E number |

Latest local run: **45 passing**, line coverage **100%** for `SealedBidAuction.sol`.

## Spec additions (v0.1 → implementation)

| # | Addition | Why |
| --- | --- | --- |
| 1 | `AuctionNotFound()` for id 0 or id > `auctionCount` | Enum default is `ACTIVE`, so an id that was never created could otherwise be "finalized" |
| 2 | `NotFinalized()` for withdrawals before `finalizeAuction` | The spec gives no error for this case (FR-F09) |
| 3 | Empty commitment (`0x00…`) → `InvalidParams()` | It can never be revealed, so the bidder would only lose the deposit |
| 4 | `computeCommitment(id, bidder, amount, nonce)` view | Lets the web app and verifiers check they hash exactly like the contract |
| 5 | Seller proceeds emit `ProceedsWithdrawn`, bidders emit `Withdrawn` | Follows the event list in spec 5.3 |

Decisions D1–D5 follow the spec's assumed values: pay at reveal, per-auction parameters, frozen deposits, Hardhat + ethers v6, seller cannot bid.

## Deploy to Sepolia (later)

Secrets are stored with Hardhat's private variable store, **never in a file in this repo**:

```bash
npx hardhat vars set SEPOLIA_RPC_URL      # e.g. from Alchemy or Infura
npx hardhat vars set SEPOLIA_PRIVATE_KEY  # a test-only wallet, never your real one
npx hardhat vars set ETHERSCAN_API_KEY
npm run deploy:sepolia                    # deploys and verifies on Etherscan
```

Deployed address: _not deployed yet_
