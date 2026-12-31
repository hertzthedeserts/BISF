const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("KenyanPredictionMarket", function () {
  let market;
  let owner;
  let user1;
  let user2;

  beforeEach(async function () {
    [owner, user1, user2] = await ethers.getSigners();
    
    const KenyanPredictionMarket = await ethers.getContractFactory("KenyanPredictionMarket");
    market = await KenyanPredictionMarket.deploy();
    await market.deployed();
  });

  describe("Market Creation", function () {
    it("Should create a new market", async function () {
      const futureTime = Math.floor(Date.now() / 1000) + 86400; // 1 day from now
      
      await expect(market.createMarket(
        "Will it rain in Nairobi tomorrow?",
        "Weather",
        "https://example.com/image.jpg",
        futureTime
      )).to.emit(market, "MarketCreated")
        .withArgs(0, "Will it rain in Nairobi tomorrow?", "Weather", futureTime, owner.address);

      const marketData = await market.getMarket(0);
      expect(marketData.question).to.equal("Will it rain in Nairobi tomorrow?");
      expect(marketData.category).to.equal("Weather");
      expect(marketData.yesPrice).to.equal(500);
      expect(marketData.noPrice).to.equal(500);
      expect(marketData.status).to.equal(0); // Open
    });

    it("Should fail if resolution time is in the past", async function () {
      const pastTime = Math.floor(Date.now() / 1000) - 86400;
      
      await expect(market.createMarket(
        "Test question?",
        "Test",
        "",
        pastTime
      )).to.be.revertedWith("Resolution time must be in future");
    });

    it("Should fail if question is empty", async function () {
      const futureTime = Math.floor(Date.now() / 1000) + 86400;
      
      await expect(market.createMarket(
        "",
        "Test",
        "",
        futureTime
      )).to.be.revertedWith("Question cannot be empty");
    });
  });

  describe("Deposits and Withdrawals", function () {
    it("Should allow users to deposit ETH", async function () {
      await market.connect(user1).deposit({ value: ethers.utils.parseEther("1") });
      
      const balance = await market.connect(user1).getBalance();
      expect(balance).to.equal(ethers.utils.parseEther("1"));
    });

    it("Should allow users to withdraw", async function () {
      await market.connect(user1).deposit({ value: ethers.utils.parseEther("1") });
      await market.connect(user1).withdraw(ethers.utils.parseEther("0.5"));
      
      const balance = await market.connect(user1).getBalance();
      expect(balance).to.equal(ethers.utils.parseEther("0.5"));
    });

    it("Should fail withdrawal if insufficient balance", async function () {
      await expect(market.connect(user1).withdraw(ethers.utils.parseEther("1")))
        .to.be.revertedWith("Insufficient balance");
    });
  });

  describe("Buying Shares", function () {
    beforeEach(async function () {
      const futureTime = Math.floor(Date.now() / 1000) + 86400;
      await market.createMarket(
        "Will Kenya win the next AFCON?",
        "Sports",
        "https://example.com/afcon.jpg",
        futureTime
      );
      await market.connect(user1).deposit({ value: ethers.utils.parseEther("1") });
    });

    it("Should allow buying YES shares", async function () {
      // Buy 100 shares at 0.5 KES each = 0.05 KES + 2% fee
      await market.connect(user1).buyShares(0, 1, 100); // 1 = Yes
      
      const [yesShares, noShares] = await market.getUserShares(0, user1.address);
      expect(yesShares).to.equal(100);
      expect(noShares).to.equal(0);
    });

    it("Should allow buying NO shares", async function () {
      await market.connect(user1).buyShares(0, 2, 100); // 2 = No
      
      const [yesShares, noShares] = await market.getUserShares(0, user1.address);
      expect(yesShares).to.equal(0);
      expect(noShares).to.equal(100);
    });

    it("Should fail if insufficient balance", async function () {
      await expect(market.connect(user2).buyShares(0, 1, 1000))
        .to.be.revertedWith("Insufficient balance");
    });

    it("Should fail if market is closed", async function () {
      // Fast forward time
      await ethers.provider.send("evm_increaseTime", [86401]);
      await ethers.provider.send("evm_mine");

      await expect(market.connect(user1).buyShares(0, 1, 100))
        .to.be.revertedWith("Market expired");
    });
  });

  describe("Market Resolution", function () {
    beforeEach(async function () {
      const futureTime = Math.floor(Date.now() / 1000) + 86400;
      await market.createMarket(
        "Will the price of Bitcoin exceed $50k?",
        "Crypto",
        "",
        futureTime
      );
    });

    it("Should allow owner to resolve market", async function () {
      // Fast forward time
      await ethers.provider.send("evm_increaseTime", [86401]);
      await ethers.provider.send("evm_mine");

      await expect(market.resolveMarket(0, 1)) // 1 = Yes
        .to.emit(market, "MarketResolved")
        .withArgs(0, 1, 0);

      const marketData = await market.getMarket(0);
      expect(marketData.status).to.equal(2); // Resolved
      expect(marketData.outcome).to.equal(1); // Yes
    });

    it("Should fail if non-owner tries to resolve", async function () {
      await ethers.provider.send("evm_increaseTime", [86401]);
      await ethers.provider.send("evm_mine");

      await expect(market.connect(user1).resolveMarket(0, 1))
        .to.be.revertedWith("Ownable: caller is not the owner");
    });

    it("Should fail if resolution time not reached", async function () {
      await expect(market.resolveMarket(0, 1))
        .to.be.revertedWith("Resolution time not reached");
    });
  });

  describe("Claiming Winnings", function () {
    beforeEach(async function () {
      const futureTime = Math.floor(Date.now() / 1000) + 86400;
      await market.createMarket(
        "Will Ethereum 2.0 launch in 2024?",
        "Crypto",
        "",
        futureTime
      );
      
      await market.connect(user1).deposit({ value: ethers.utils.parseEther("1") });
      await market.connect(user1).buyShares(0, 1, 100); // Buy YES shares
      
      // Fast forward and resolve
      await ethers.provider.send("evm_increaseTime", [86401]);
      await ethers.provider.send("evm_mine");
      await market.resolveMarket(0, 1); // Yes wins
    });

    it("Should allow winners to claim", async function () {
      const initialBalance = await market.connect(user1).getBalance();
      
      await expect(market.connect(user1).claimWinnings(0))
        .to.emit(market, "WinningsClaimed");

      const finalBalance = await market.connect(user1).getBalance();
      expect(finalBalance).to.be.gt(initialBalance);
    });

    it("Should fail if already claimed", async function () {
      await market.connect(user1).claimWinnings(0);
      
      await expect(market.connect(user1).claimWinnings(0))
        .to.be.revertedWith("Already claimed");
    });

    it("Should fail if user has no winning shares", async function () {
      await expect(market.connect(user2).claimWinnings(0))
        .to.be.revertedWith("No winning shares");
    });
  });

  describe("Platform Fee", function () {
    it("Should allow owner to update platform fee", async function () {
      await market.setPlatformFee(50); // 5%
      
      // Read the public variable
      const fee = await market.platformFee();
      expect(fee).to.equal(50);
    });

    it("Should fail if fee exceeds 10%", async function () {
      await expect(market.setPlatformFee(101))
        .to.be.revertedWith("Fee cannot exceed 10%");
    });

    it("Should fail if non-owner tries to update fee", async function () {
      await expect(market.connect(user1).setPlatformFee(50))
        .to.be.revertedWith("Ownable: caller is not the owner");
    });
  });
});
