const mongoose = require('mongoose');

const marketSchema = new mongoose.Schema({
  contractMarketId: {
    type: Number,
    required: true,
    index: true
  },
  question: {
    type: String,
    required: true,
    trim: true
  },
  category: {
    type: String,
    required: true,
    trim: true,
    index: true
  },
  imageUrl: {
    type: String,
    default: ''
  },
  description: {
    type: String,
    default: ''
  },
  resolutionTime: {
    type: Date,
    required: true
  },
  resolutionSource: {
    type: String,
    default: ''
  },
  yesPrice: {
    type: Number,
    default: 0.5,
    min: 0.01,
    max: 0.99
  },
  noPrice: {
    type: Number,
    default: 0.5,
    min: 0.01,
    max: 0.99
  },
  totalYesShares: {
    type: Number,
    default: 0
  },
  totalNoShares: {
    type: Number,
    default: 0
  },
  totalVolume: {
    type: Number,
    default: 0
  },
  liquidity: {
    type: Number,
    default: 0
  },
  status: {
    type: String,
    enum: ['open', 'closed', 'resolved', 'cancelled'],
    default: 'open',
    index: true
  },
  outcome: {
    type: String,
    enum: ['none', 'yes', 'no'],
    default: 'none'
  },
  creator: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  creatorAddress: {
    type: String,
    required: true
  },
  traders: [{
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    yesShares: {
      type: Number,
      default: 0
    },
    noShares: {
      type: Number,
      default: 0
    },
    totalInvested: {
      type: Number,
      default: 0
    }
  }],
  trades: [{
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    outcome: {
      type: String,
      enum: ['yes', 'no']
    },
    shares: Number,
    price: Number,
    totalCost: Number,
    timestamp: {
      type: Date,
      default: Date.now
    },
    transactionHash: String
  }],
  comments: [{
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    text: String,
    timestamp: {
      type: Date,
      default: Date.now
    }
  }],
  tags: [{
    type: String,
    trim: true
  }],
  featured: {
    type: Boolean,
    default: false
  },
  trending: {
    type: Boolean,
    default: false
  },
  resolvedAt: {
    type: Date
  },
  resolvedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true
});

// Indexes for efficient querying
marketSchema.index({ category: 1, status: 1 });
marketSchema.index({ status: 1, resolutionTime: 1 });
marketSchema.index({ featured: 1, createdAt: -1 });
marketSchema.index({ trending: 1, totalVolume: -1 });
marketSchema.index({ tags: 1 });

// Virtual for calculating probability
marketSchema.virtual('yesProbability').get(function() {
  return Math.round(this.yesPrice * 100);
});

marketSchema.virtual('noProbability').get(function() {
  return Math.round(this.noPrice * 100);
});

// Method to update prices based on new trade
marketSchema.methods.updatePrices = function(outcome, shares) {
  const totalShares = this.totalYesShares + this.totalNoShares + shares;
  
  if (outcome === 'yes') {
    this.totalYesShares += shares;
    this.yesPrice = 0.5 + ((this.totalYesShares / totalShares) * 0.4);
    this.noPrice = 1 - this.yesPrice;
  } else {
    this.totalNoShares += shares;
    this.noPrice = 0.5 + ((this.totalNoShares / totalShares) * 0.4);
    this.yesPrice = 1 - this.noPrice;
  }
  
  return this.save();
};

// Method to add a trade
marketSchema.methods.addTrade = function(tradeData) {
  this.trades.push(tradeData);
  this.totalVolume += tradeData.totalCost;
  
  // Update trader info
  const traderIndex = this.traders.findIndex(
    t => t.user.toString() === tradeData.user.toString()
  );
  
  if (traderIndex >= 0) {
    if (tradeData.outcome === 'yes') {
      this.traders[traderIndex].yesShares += tradeData.shares;
    } else {
      this.traders[traderIndex].noShares += tradeData.shares;
    }
    this.traders[traderIndex].totalInvested += tradeData.totalCost;
  } else {
    this.traders.push({
      user: tradeData.user,
      yesShares: tradeData.outcome === 'yes' ? tradeData.shares : 0,
      noShares: tradeData.outcome === 'no' ? tradeData.shares : 0,
      totalInvested: tradeData.totalCost
    });
  }
  
  return this.save();
};

// Method to resolve market
marketSchema.methods.resolve = function(outcome, resolvedBy) {
  this.status = 'resolved';
  this.outcome = outcome;
  this.resolvedAt = new Date();
  this.resolvedBy = resolvedBy;
  return this.save();
};

// Static method to get active markets
marketSchema.statics.getActiveMarkets = function() {
  return this.find({ 
    status: 'open',
    resolutionTime: { $gt: new Date() }
  }).sort({ createdAt: -1 });
};

// Static method to get trending markets
marketSchema.statics.getTrendingMarkets = function(limit = 5) {
  return this.find({ status: 'open' })
    .sort({ totalVolume: -1 })
    .limit(limit);
};

// Static method to get markets by category
marketSchema.statics.getByCategory = function(category) {
  return this.find({ 
    category: category,
    status: 'open'
  }).sort({ createdAt: -1 });
};

module.exports = mongoose.model('Market', marketSchema);
