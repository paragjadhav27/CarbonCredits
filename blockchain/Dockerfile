# Local Hardhat chain + contract deployer (development / demo only).
FROM node:20-slim

WORKDIR /app/blockchain

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY hardhat.config.js ./
COPY contracts contracts
COPY scripts scripts
RUN npx hardhat compile

EXPOSE 8545
CMD ["npx", "hardhat", "node", "--hostname", "0.0.0.0"]
