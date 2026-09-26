require("@nomicfoundation/hardhat-toolbox");

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: "0.8.24",
  networks: {
    hardhat: {},
    localhost: {
      // Overridable so the deployer container can reach the `chain` service.
      url: process.env.HARDHAT_RPC_URL || "http://127.0.0.1:8545"
    }
  }
};
