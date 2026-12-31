// SPDX-License-Identifier: MIT
pragma solidity ^0.8.17;

import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

contract KenyanPredictionMarket is ReentrancyGuard, Ownable {
    enum MarketStatus { Open, Closed, Resolved, Cancelled }
    enum Outcome { None, Yes, No }

    struct Market {
        string question;
        string category;
        string imageUrl;
        uint256 resolutionTime;
        uint256 yesPrice;
        uint256 noPrice;
        uint256 totalYesShares;
        uint256 totalNoShares;
        uint256 totalVolume;
        MarketStatus status;
        Outcome outcome;
        address creator;
        mapping(address => uint256) yesShares;
        mapping(address => uint256) noShares;
        mapping(address => bool) hasClaimed;
    }

    struct MarketDisplay {
        uint256 id;
        string question;
        string category;
        string imageUrl;
        uint256 resolutionTime;
        uint256 yesPrice;
        uint256 noPrice;
        uint256 totalYesShares;
        uint256 totalNoShares;
        uint256 totalVolume;
        MarketStatus status;
        Outcome outcome;
        address creator;
    }

    mapping(uint256 => Market) public markets;
    mapping(address => uint256) public userBalances;
    uint256 public marketCount;
    uint256 public platformFee = 20; // 2% fee (basis points)
    uint256 public constant PRICE_PRECISION = 1000; // Prices in 0.001 KES increments

    event MarketCreated(
        uint256 indexed marketId,
        string question,
        string category,
        uint256 resolutionTime,
        address creator
    );

    event SharesPurchased(
        uint256 indexed marketId,
        address indexed buyer,
        Outcome outcome,
        uint256 shares,
        uint256 cost
    );

    event MarketResolved(
        uint256 indexed marketId,
        Outcome outcome,
        uint256 totalPayout
    );

    event WinningsClaimed(
        uint256 indexed marketId,
        address indexed user,
        uint256 amount
    );

    event Deposit(address indexed user, uint256 amount);
    event Withdrawal(address indexed user, uint256 amount);

    modifier marketExists(uint256 _marketId) {
        require(_marketId < marketCount, "Market does not exist");
        _;
    }

    modifier marketOpen(uint256 _marketId) {
        require(markets[_marketId].status == MarketStatus.Open, "Market not open");
        require(block.timestamp < markets[_marketId].resolutionTime, "Market expired");
        _;
    }

    function createMarket(
        string memory _question,
        string memory _category,
        string memory _imageUrl,
        uint256 _resolutionTime
    ) external returns (uint256) {
        require(_resolutionTime > block.timestamp, "Resolution time must be in future");
        require(bytes(_question).length > 0, "Question cannot be empty");

        uint256 marketId = marketCount;
        Market storage newMarket = markets[marketId];
        
        newMarket.question = _question;
        newMarket.category = _category;
        newMarket.imageUrl = _imageUrl;
        newMarket.resolutionTime = _resolutionTime;
        newMarket.yesPrice = 500; // Initial price 0.5 KES (500 / 1000)
        newMarket.noPrice = 500;
        newMarket.status = MarketStatus.Open;
        newMarket.outcome = Outcome.None;
        newMarket.creator = msg.sender;

        marketCount++;

        emit MarketCreated(
            marketId,
            _question,
            _category,
            _resolutionTime,
            msg.sender
        );

        return marketId;
    }

    function buyShares(
        uint256 _marketId,
        Outcome _outcome,
        uint256 _shares
    ) external nonReentrant marketExists(_marketId) marketOpen(_marketId) {
        require(_outcome != Outcome.None, "Invalid outcome");
        require(_shares > 0, "Must buy at least 1 share");

        Market storage market = markets[_marketId];
        uint256 price = _outcome == Outcome.Yes ? market.yesPrice : market.noPrice;
        uint256 cost = (_shares * price) / PRICE_PRECISION;
        uint256 fee = (cost * platformFee) / 1000;
        uint256 totalCost = cost + fee;

        require(userBalances[msg.sender] >= totalCost, "Insufficient balance");

        userBalances[msg.sender] -= totalCost;
        userBalances[owner()] += fee;

        if (_outcome == Outcome.Yes) {
            market.yesShares[msg.sender] += _shares;
            market.totalYesShares += _shares;
            // Update yes price based on demand (simplified AMM)
            market.yesPrice = 500 + ((market.totalYesShares * 100) / (market.totalYesShares + market.totalNoShares + 1));
            market.noPrice = 1000 - market.yesPrice;
        } else {
            market.noShares[msg.sender] += _shares;
            market.totalNoShares += _shares;
            // Update no price based on demand
            market.noPrice = 500 + ((market.totalNoShares * 100) / (market.totalYesShares + market.totalNoShares + 1));
            market.yesPrice = 1000 - market.noPrice;
        }

        market.totalVolume += cost;

        emit SharesPurchased(_marketId, msg.sender, _outcome, _shares, cost);
    }

    function resolveMarket(
        uint256 _marketId,
        Outcome _outcome
    ) external onlyOwner marketExists(_marketId) {
        Market storage market = markets[_marketId];
        require(block.timestamp >= market.resolutionTime, "Resolution time not reached");
        require(market.status == MarketStatus.Open, "Market not open");
        require(_outcome != Outcome.None, "Invalid outcome");

        market.status = MarketStatus.Resolved;
        market.outcome = _outcome;

        uint256 totalPayout = _outcome == Outcome.Yes 
            ? (market.totalYesShares * PRICE_PRECISION) / market.yesPrice
            : (market.totalNoShares * PRICE_PRECISION) / market.noPrice;

        emit MarketResolved(_marketId, _outcome, totalPayout);
    }

    function claimWinnings(
        uint256 _marketId
    ) external nonReentrant marketExists(_marketId) {
        Market storage market = markets[_marketId];
        require(market.status == MarketStatus.Resolved, "Market not resolved");
        require(!market.hasClaimed[msg.sender], "Already claimed");

        uint256 userShares;
        uint256 payout;

        if (market.outcome == Outcome.Yes) {
            userShares = market.yesShares[msg.sender];
            require(userShares > 0, "No winning shares");
            payout = (userShares * PRICE_PRECISION) / market.yesPrice;
        } else if (market.outcome == Outcome.No) {
            userShares = market.noShares[msg.sender];
            require(userShares > 0, "No winning shares");
            payout = (userShares * PRICE_PRECISION) / market.noPrice;
        }

        market.hasClaimed[msg.sender] = true;
        userBalances[msg.sender] += payout;

        emit WinningsClaimed(_marketId, msg.sender, payout);
    }

    function deposit() external payable {
        require(msg.value > 0, "Must deposit some amount");
        userBalances[msg.sender] += msg.value;
        emit Deposit(msg.sender, msg.value);
    }

    function withdraw(uint256 _amount) external nonReentrant {
        require(_amount > 0, "Must withdraw some amount");
        require(userBalances[msg.sender] >= _amount, "Insufficient balance");
        
        userBalances[msg.sender] -= _amount;
        (bool success, ) = payable(msg.sender).call{value: _amount}("");
        require(success, "Transfer failed");
        
        emit Withdrawal(msg.sender, _amount);
    }

    function getBalance() external view returns (uint256) {
        return userBalances[msg.sender];
    }

    function getMarket(
        uint256 _marketId
    ) external view marketExists(_marketId) returns (MarketDisplay memory) {
        Market storage m = markets[_marketId];
        return MarketDisplay({
            id: _marketId,
            question: m.question,
            category: m.category,
            imageUrl: m.imageUrl,
            resolutionTime: m.resolutionTime,
            yesPrice: m.yesPrice,
            noPrice: m.noPrice,
            totalYesShares: m.totalYesShares,
            totalNoShares: m.totalNoShares,
            totalVolume: m.totalVolume,
            status: m.status,
            outcome: m.outcome,
            creator: m.creator
        });
    }

    function getUserShares(
        uint256 _marketId,
        address _user
    ) external view marketExists(_marketId) returns (uint256 yesShares, uint256 noShares) {
        Market storage m = markets[_marketId];
        return (m.yesShares[_user], m.noShares[_user]);
    }

    function getAllMarkets() external view returns (MarketDisplay[] memory) {
        MarketDisplay[] memory allMarkets = new MarketDisplay[](marketCount);
        for (uint256 i = 0; i < marketCount; i++) {
            Market storage m = markets[i];
            allMarkets[i] = MarketDisplay({
                id: i,
                question: m.question,
                category: m.category,
                imageUrl: m.imageUrl,
                resolutionTime: m.resolutionTime,
                yesPrice: m.yesPrice,
                noPrice: m.noPrice,
                totalYesShares: m.totalYesShares,
                totalNoShares: m.totalNoShares,
                totalVolume: m.totalVolume,
                status: m.status,
                outcome: m.outcome,
                creator: m.creator
            });
        }
        return allMarkets;
    }

    function getActiveMarkets() external view returns (MarketDisplay[] memory) {
        uint256 activeCount = 0;
        for (uint256 i = 0; i < marketCount; i++) {
            if (markets[i].status == MarketStatus.Open) {
                activeCount++;
            }
        }

        MarketDisplay[] memory activeMarkets = new MarketDisplay[](activeCount);
        uint256 index = 0;
        for (uint256 i = 0; i < marketCount; i++) {
            if (markets[i].status == MarketStatus.Open) {
                Market storage m = markets[i];
                activeMarkets[index] = MarketDisplay({
                    id: i,
                    question: m.question,
                    category: m.category,
                    imageUrl: m.imageUrl,
                    resolutionTime: m.resolutionTime,
                    yesPrice: m.yesPrice,
                    noPrice: m.noPrice,
                    totalYesShares: m.totalYesShares,
                    totalNoShares: m.totalNoShares,
                    totalVolume: m.totalVolume,
                    status: m.status,
                    outcome: m.outcome,
                    creator: m.creator
                });
                index++;
            }
        }
        return activeMarkets;
    }

    function setPlatformFee(uint256 _newFee) external onlyOwner {
        require(_newFee <= 100, "Fee cannot exceed 10%");
        platformFee = _newFee;
    }

    receive() external payable {
        userBalances[msg.sender] += msg.value;
        emit Deposit(msg.sender, msg.value);
    }
}
