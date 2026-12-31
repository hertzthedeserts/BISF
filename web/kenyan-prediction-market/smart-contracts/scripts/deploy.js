const hre = require("hardhat");

async function main() {
  console.log("Deploying KenyanPredictionMarket contract...");

  const KenyanPredictionMarket = await hre.ethers.getContractFactory("KenyanPredictionMarket");
  const market = await KenyanPredictionMarket.deploy();

  await market.deployed();

  console.log("✅ KenyanPredictionMarket deployed to:", market.address);
  console.log("Network:", hre.network.name);
  console.log("Chain ID:", (await hre.ethers.provider.getNetwork()).chainId);

  // Wait for a few block confirmations
  console.log("Waiting for block confirmations...");
  await market.deployTransaction.wait(5);

  console.log("\n📋 Deployment Summary:");
  console.log("------------------------");
  console.log("Contract Address:", market.address);
  console.log("Deployer:", (await hre.ethers.getSigners())[0].address);
  console.log("Transaction Hash:", market.deployTransaction.hash);
  console.log("------------------------");

  // Verify contract on Polygonscan if on Mumbai
  if (hre.network.name === "mumbai" && process.env.POLYGONSCAN_API_KEY) {
    console.log("\n🔍 Verifying contract on Polygonscan...");
    try {
      await hre.run("verify:verify", {
        address: market.address,
        constructorArguments: [],
      });
      console.log("✅ Contract verified!");
    } catch (error) {
      console.log("⚠️ Verification failed:", error.message);
    }
  }

  // Save deployment info
  const fs = require("fs");
  const deploymentInfo = {
    contractAddress: market.address,
    network: hre.network.name,
    chainId: (await hre.ethers.provider.getNetwork()).chainId,
    deployer: (await hre.ethers.getSigners())[0].address,
    transactionHash: market.deployTransaction.hash,
    timestamp: new Date().toISOString()
  };

  fs.writeFileSync(
    `deployment-${hre.network.name}.json`,
    JSON.stringify(deploymentInfo, null, 2)
  );
  console.log("\n💾 Deployment info saved to deployment-" + hre.network.name + ".json");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Deployment failed:", error);
    process.exit(1);
  });
