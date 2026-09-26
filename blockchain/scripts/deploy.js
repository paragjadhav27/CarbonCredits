const fs = require("fs");
const path = require("path");
const { ethers } = require("hardhat");

// CONTRACTS_OUTPUT_DIR lets Docker write the exports to a volume the backend mounts.
const contractsOutputDir = process.env.CONTRACTS_OUTPUT_DIR
  ? path.resolve(process.env.CONTRACTS_OUTPUT_DIR)
  : path.resolve(__dirname, "../../backend/services/contracts");

function artifactExport(contractName) {
  const artifactPath = path.resolve(
    __dirname,
    `../artifacts/contracts/${contractName}.sol/${contractName}.json`
  );
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  return {
    abi: artifact.abi,
    bytecode: artifact.bytecode
  };
}

async function deploy(contractName) {
  const factory = await ethers.getContractFactory(contractName);
  const contract = await factory.deploy();
  await contract.waitForDeployment();
  return contract;
}

async function main() {
  fs.mkdirSync(contractsOutputDir, { recursive: true });

  const token = await deploy("CarbonCreditToken");
  const registry = await deploy("CarbonRegistry");
  const addresses = {
    CarbonCreditToken: await token.getAddress(),
    CarbonRegistry: await registry.getAddress()
  };

  fs.writeFileSync(
    path.join(contractsOutputDir, "CarbonCreditToken.json"),
    `${JSON.stringify(artifactExport("CarbonCreditToken"), null, 2)}\n`
  );
  fs.writeFileSync(
    path.join(contractsOutputDir, "CarbonRegistry.json"),
    `${JSON.stringify(artifactExport("CarbonRegistry"), null, 2)}\n`
  );
  fs.writeFileSync(
    path.join(contractsOutputDir, "addresses.json"),
    `${JSON.stringify(addresses, null, 2)}\n`
  );

  console.log(`CarbonCreditToken deployed to ${addresses.CarbonCreditToken}`);
  console.log(`CarbonRegistry deployed to ${addresses.CarbonRegistry}`);
  console.log(`Contract exports written to ${contractsOutputDir}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
