const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  phoneNumber: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    index: true
  },
  walletAddress: {
    type: String,
    required: true,
    unique: true,
    lowercase: true
  },
  name: {
    type: String,
    trim: true,
    default: ''
  },
  email: {
    type: String,
    trim: true,
    lowercase: true,
    sparse: true
  },
  password: {
    type: String,
    required: true
  },
  balance: {
    type: Number,
    default: 0,
    min: 0
  },
  totalTraded: {
    type: Number,
    default: 0
  },
  marketsCreated: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Market'
  }],
  positions: [{
    marketId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Market'
    },
    outcome: {
      type: String,
      enum: ['yes', 'no']
    },
    shares: Number,
    averagePrice: Number,
    timestamp: {
      type: Date,
      default: Date.now
    }
  }],
  isVerified: {
    type: Boolean,
    default: false
  },
  isAdmin: {
    type: Boolean,
    default: false
  },
  lastLogin: {
    type: Date
  },
  mpesaTransactions: [{
    transactionId: String,
    amount: Number,
    type: {
      type: String,
      enum: ['deposit', 'withdrawal']
    },
    status: {
      type: String,
      enum: ['pending', 'completed', 'failed'],
      default: 'pending'
    },
    timestamp: {
      type: Date,
      default: Date.now
    }
  }]
}, {
  timestamps: true
});

// Index for faster queries
userSchema.index({ createdAt: -1 });
userSchema.index({ walletAddress: 1 });

// Hash password before saving
userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  
  try {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error);
  }
});

// Compare password method
userSchema.methods.comparePassword = async function(candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

// Update last login
userSchema.methods.updateLastLogin = function() {
  this.lastLogin = new Date();
  return this.save();
};

// Add M-Pesa transaction
userSchema.methods.addMpesaTransaction = function(transactionData) {
  this.mpesaTransactions.push(transactionData);
  if (transactionData.type === 'deposit' && transactionData.status === 'completed') {
    this.balance += transactionData.amount;
  }
  return this.save();
};

// Get user's active positions
userSchema.methods.getActivePositions = function() {
  return this.positions.filter(pos => pos.shares > 0);
};

// Calculate total P&L
userSchema.methods.calculatePnL = function() {
  return this.positions.reduce((total, pos) => {
    return total + (pos.shares * pos.averagePrice);
  }, 0);
};

module.exports = mongoose.model('User', userSchema);
