/**
 * Deploy SealedBidAuction and print the address.
 *
 * Local:    npx hardhat node            (terminal 1, keeps running)
 *           npm run deploy:local        (terminal 2)
 * Sepolia:  see README "Deploy to Sepolia" — keys are stored with `npx hardhat vars`, never in files.
 */
import { ethers, network, run } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log(`Network: ${network.name}`);
  console.log(`Deployer: ${deployer.address}`);
  console.log(`Balance: ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} ETH`);

  const auction = await ethers.deployContract("SealedBidAuction");
  await auction.waitForDeployment();
  const address = await auction.getAddress();
  console.log(`SealedBidAuction deployed at: ${address}`);

  if (network.name === "sepolia") {
    console.log("Waiting for 5 confirmations before Etherscan verification…");
    await auction.deploymentTransaction()?.wait(5);
    await run("verify:verify", { address, constructorArguments: [] });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
