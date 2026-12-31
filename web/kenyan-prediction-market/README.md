# 🇰🇪 Kenyan Polymarket

A decentralized prediction market platform built for Kenya with M-Pesa integration. Trade on the outcome of future events using KES (Kenyan Shillings) through M-Pesa or cryptocurrency via MetaMask.

![Polymarket KE](https://img.shields.io/badge/Polymarket-KE-blue)
![Solidity](https://img.shields.io/badge/Solidity-0.8.17-green)
![React](https://img.shields.io/badge/React-18-blue)
![License](https://img.shields.io/badge/License-MIT-yellow)

## 🌟 Features

- **🔮 Prediction Markets**: Create and trade on markets about future events
- **💰 M-Pesa Integration**: Deposit and withdraw funds using M-Pesa
- **🔗 Blockchain Powered**: Smart contracts on Polygon/Celo for transparency
- **👛 MetaMask Support**: Connect your Web3 wallet for seamless trading
- **📊 Real-time Prices**: Dynamic pricing based on market sentiment
- **🏆 Win Rewards**: Claim winnings when markets resolve

## 📁 Project Structure

```
kenyan-polymarket/
├── smart-contracts/          # Hardhat + Solidity
│   ├── contracts/
│   │   └── KenyanPredictionMarket.sol
│   ├── scripts/
│   │   └── deploy.js
│   ├── test/
│   ├── hardhat.config.js
│   └── package.json
├── backend/                   # Node.js + Express + MongoDB
│   ├── models/
│   │   ├── User.js
│   │   └── Market.js
│   ├── routes/
│   │   ├── auth.js
│   │   ├── markets.js
│   │   └── mpesa.js
│   ├── server.js
│   └── package.json
└── frontend/                  # React + Tailwind CSS
    ├── src/
    │   ├── App.js
    │   ├── index.js
    │   └── index.css
    ├── public/
    ├── tailwind.config.js
    └── package.json
```

## 🚀 Quick Start

### Prerequisites

- Node.js 16+ and npm
- MongoDB (local or Atlas)
- MetaMask wallet
- M-Pesa Daraja API credentials (for production)

### 1. Smart Contracts

```bash
cd smart-contracts

# Install dependencies
npm install

# Copy environment file
cp .env.example .env

# Edit .env with your credentials
# PRIVATE_KEY=your_wallet_private_key
# POLYGON_MUMBAI_RPC=https://rpc-mumbai.maticvigil.com

# Compile contracts
npm run compile

# Run tests
npm run test

# Deploy to Mumbai testnet
npm run deploy

# Or deploy to Celo Alfajores
npm run deploy:celo
```

### 2. Backend API

```bash
cd backend

# Install dependencies
npm install

# Copy environment file
cp .env.example .env

# Edit .env with your credentials
# MONGODB_URI=mongodb://localhost:27017/kenyan_polymarket
# JWT_SECRET=your_secret_key
# MPESA_CONSUMER_KEY=your_mpesa_key
# MPESA_CONSUMER_SECRET=your_mpesa_secret

# Start development server
npm run dev

# Or start production server
npm start
```

### 3. Frontend

```bash
cd frontend

# Install dependencies
npm install

# Copy environment file
cp .env.example .env

# Edit .env
# REACT_APP_API_URL=http://localhost:5000
# REACT_APP_CONTRACT_ADDRESS=your_deployed_contract

# Start development server
npm start

# Build for production
npm run build
```

## 📱 Usage

### For Traders

1. **Connect Wallet**: Install MetaMask and connect your wallet
2. **Register/Login**: Sign up with your phone number (format: 254XXXXXXXXX)
3. **Deposit Funds**: Use M-Pesa to deposit KES into your account
4. **Browse Markets**: Explore active prediction markets
5. **Place Trades**: Buy YES or NO shares based on your prediction
6. **Claim Winnings**: When markets resolve, claim your winnings

### For Market Creators

1. **Create Market**: Click "Create" and fill in market details
2. **Set Resolution Time**: Choose when the market will resolve
3. **Add Description**: Provide context and resolution criteria
4. **Share**: Promote your market to attract traders

## 🔧 Configuration

### M-Pesa Setup (Daraja API)

1. Register at [Safaricom Developer Portal](https://developer.safaricom.co.ke/)
2. Create a new app and get Consumer Key & Secret
3. For sandbox testing, use the provided test credentials
4. For production, request approval for B2C/B2C APIs

### Blockchain Networks

**Polygon Mumbai (Testnet)**
- RPC: https://rpc-mumbai.maticvigil.com
- Chain ID: 80001
- Faucet: https://faucet.polygon.technology/

**Celo Alfajores (Testnet)**
- RPC: https://alfajores-forno.celo-testnet.org
- Chain ID: 44787
- Faucet: https://faucet.celo.org/

## 🧪 Testing

### Smart Contract Tests

```bash
cd smart-contracts
npm run test

# Run with coverage
npm run coverage
```

### API Tests

```bash
cd backend
npm test
```

## 🔐 Security Considerations

- **Never commit `.env` files** - always use `.env.example` as template
- **Use testnet wallets** for development
- **Store private keys securely** - use hardware wallets for production
- **Validate all inputs** on both client and server
- **Rate limit API endpoints** to prevent abuse
- **Use HTTPS** in production

## 📊 Smart Contract Architecture

```solidity
// Core Functions
- createMarket(question, category, imageUrl, resolutionTime)
- buyShares(marketId, outcome, shares)
- resolveMarket(marketId, outcome) // Admin only
- claimWinnings(marketId)
- deposit() payable
- withdraw(amount)

// View Functions
- getMarket(marketId)
- getUserShares(marketId, user)
- getAllMarkets()
- getActiveMarkets()
```

## 🛣️ Roadmap

- [ ] Mobile app (React Native)
- [ ] Multi-language support (Swahili)
- [ ] Advanced charting and analytics
- [ ] Social features (comments, following)
- [ ] Mobile money integrations (Airtel Money)
- [ ] Cross-chain support
- [ ] Governance token
- [ ] Mobile notifications

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- [OpenZeppelin](https://openzeppelin.com/) for secure smart contract libraries
- [Hardhat](https://hardhat.org/) for Ethereum development environment
- [Safaricom](https://developer.safaricom.co.ke/) for M-Pesa Daraja API
- [Polymarket](https://polymarket.com/) for inspiration

## 📞 Support

For support, email support@kenyanpolymarket.com or join our Telegram group.

---

**Disclaimer**: This is a demonstration project. Trading involves risk. Only trade with funds you can afford to lose.

Built with ❤️ in Kenya 🇰🇪
