const express = require('express');
const { body, validationResult } = require('express-validator');
const Market = require('../models/Market');
const User = require('../models/User');
const { authenticate } = require('./auth');
const router = express.Router();

// @route   GET /api/markets
// @desc    Get all markets with optional filtering
// @access  Public
router.get('/', async (req, res) => {
  try {
    const { 
      status = 'open', 
      category, 
      search, 
      sort = 'createdAt',
      order = 'desc',
      page = 1,
      limit = 20
    } = req.query;

    const query = {};
    
    // Filter by status
    if (status && status !== 'all') {
      query.status = status;
    }

    // Filter by category
    if (category) {
      query.category = category;
    }

    // Search by question
    if (search) {
      query.question = { $regex: search, $options: 'i' };
    }

    // Build sort object
    const sortObj = {};
    sortObj[sort] = order === 'asc' ? 1 : -1;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const markets = await Market.find(query)
      .populate('creator', 'name walletAddress')
      .sort(sortObj)
      .skip(skip)
      .limit(parseInt(limit));

    const total = await Market.countDocuments(query);

    res.json({
      markets,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Markets fetch error:', error);
    res.status(500).json({ error: 'Server error fetching markets' });
  }
});

// @route   GET /api/markets/categories
// @desc    Get all market categories
// @access  Public
router.get('/categories', async (req, res) => {
  try {
    const categories = await Market.distinct('category');
    res.json({ categories });
  } catch (error) {
    console.error('Categories fetch error:', error);
    res.status(500).json({ error: 'Server error fetching categories' });
  }
});

// @route   GET /api/markets/trending
// @desc    Get trending markets
// @access  Public
router.get('/trending', async (req, res) => {
  try {
    const { limit = 5 } = req.query;
    const markets = await Market.getTrendingMarkets(parseInt(limit));
    res.json({ markets });
  } catch (error) {
    console.error('Trending markets error:', error);
    res.status(500).json({ error: 'Server error fetching trending markets' });
  }
});

// @route   GET /api/markets/featured
// @desc    Get featured markets
// @access  Public
router.get('/featured', async (req, res) => {
  try {
    const markets = await Market.find({ featured: true, status: 'open' })
      .populate('creator', 'name')
      .sort({ createdAt: -1 })
      .limit(10);
    res.json({ markets });
  } catch (error) {
    console.error('Featured markets error:', error);
    res.status(500).json({ error: 'Server error fetching featured markets' });
  }
});

// @route   GET /api/markets/:id
// @desc    Get single market by ID
// @access  Public
router.get('/:id', async (req, res) => {
  try {
    const market = await Market.findById(req.params.id)
      .populate('creator', 'name walletAddress')
      .populate('trades.user', 'name')
      .populate('comments.user', 'name');

    if (!market) {
      return res.status(404).json({ error: 'Market not found' });
    }

    res.json({ market });
  } catch (error) {
    console.error('Market fetch error:', error);
    res.status(500).json({ error: 'Server error fetching market' });
  }
});

// @route   POST /api/markets
// @desc    Create a new market
// @access  Private
router.post('/', authenticate, [
  body('question').notEmpty().trim().withMessage('Question is required'),
  body('category').notEmpty().trim().withMessage('Category is required'),
  body('resolutionTime').isISO8601().withMessage('Valid resolution time required'),
  body('imageUrl').optional().isURL(),
  body('description').optional().trim()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { 
      question, 
      category, 
      imageUrl, 
      description, 
      resolutionTime,
      resolutionSource,
      tags
    } = req.body;

    // Check resolution time is in the future
    if (new Date(resolutionTime) <= new Date()) {
      return res.status(400).json({ error: 'Resolution time must be in the future' });
    }

    // Create market
    const market = new Market({
      question,
      category,
      imageUrl: imageUrl || '',
      description: description || '',
      resolutionTime: new Date(resolutionTime),
      resolutionSource: resolutionSource || '',
      creator: req.user._id,
      creatorAddress: req.user.walletAddress,
      tags: tags || []
    });

    await market.save();

    // Add to user's created markets
    req.user.marketsCreated.push(market._id);
    await req.user.save();

    res.status(201).json({
      message: 'Market created successfully',
      market
    });
  } catch (error) {
    console.error('Market creation error:', error);
    res.status(500).json({ error: 'Server error creating market' });
  }
});

// @route   POST /api/markets/:id/trade
// @desc    Execute a trade on a market
// @access  Private
router.post('/:id/trade', authenticate, [
  body('outcome').isIn(['yes', 'no']).withMessage('Outcome must be yes or no'),
  body('shares').isInt({ min: 1 }).withMessage('Shares must be at least 1'),
  body('transactionHash').optional()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { outcome, shares, transactionHash } = req.body;
    const market = await Market.findById(req.params.id);

    if (!market) {
      return res.status(404).json({ error: 'Market not found' });
    }

    if (market.status !== 'open') {
      return res.status(400).json({ error: 'Market is not open for trading' });
    }

    if (new Date() >= market.resolutionTime) {
      return res.status(400).json({ error: 'Market has expired' });
    }

    // Calculate cost
    const price = outcome === 'yes' ? market.yesPrice : market.noPrice;
    const totalCost = shares * price;

    // Check user balance
    if (req.user.balance < totalCost) {
      return res.status(400).json({ 
        error: 'Insufficient balance',
        required: totalCost,
        available: req.user.balance
      });
    }

    // Deduct from user balance
    req.user.balance -= totalCost;
    req.user.totalTraded += totalCost;

    // Add position to user
    const existingPosition = req.user.positions.find(
      p => p.marketId.toString() === market._id.toString()
    );

    if (existingPosition) {
      if (existingPosition.outcome === outcome) {
        // Average the price
        const totalShares = existingPosition.shares + shares;
        existingPosition.averagePrice = 
          ((existingPosition.shares * existingPosition.averagePrice) + (shares * price)) / totalShares;
        existingPosition.shares = totalShares;
      } else {
        // New position in opposite direction
        req.user.positions.push({
          marketId: market._id,
          outcome,
          shares,
          averagePrice: price
        });
      }
    } else {
      req.user.positions.push({
        marketId: market._id,
        outcome,
        shares,
        averagePrice: price
      });
    }

    await req.user.save();

    // Update market
    await market.addTrade({
      user: req.user._id,
      outcome,
      shares,
      price,
      totalCost,
      transactionHash
    });

    await market.updatePrices(outcome, shares);

    res.json({
      message: 'Trade executed successfully',
      trade: {
        outcome,
        shares,
        price,
        totalCost,
        transactionHash
      },
      newBalance: req.user.balance
    });
  } catch (error) {
    console.error('Trade execution error:', error);
    res.status(500).json({ error: 'Server error executing trade' });
  }
});

// @route   POST /api/markets/:id/resolve
// @desc    Resolve a market (admin only)
// @access  Private (Admin)
router.post('/:id/resolve', authenticate, [
  body('outcome').isIn(['yes', 'no']).withMessage('Outcome must be yes or no')
], async (req, res) => {
  try {
    // Check if user is admin
    if (!req.user.isAdmin) {
      return res.status(403).json({ error: 'Admin access required' });
    }

    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { outcome } = req.body;
    const market = await Market.findById(req.params.id);

    if (!market) {
      return res.status(404).json({ error: 'Market not found' });
    }

    if (market.status === 'resolved') {
      return res.status(400).json({ error: 'Market already resolved' });
    }

    if (new Date() < market.resolutionTime) {
      return res.status(400).json({ error: 'Resolution time not reached' });
    }

    await market.resolve(outcome, req.user._id);

    res.json({
      message: 'Market resolved successfully',
      market: {
        id: market._id,
        outcome: market.outcome,
        status: market.status,
        resolvedAt: market.resolvedAt
      }
    });
  } catch (error) {
    console.error('Market resolution error:', error);
    res.status(500).json({ error: 'Server error resolving market' });
  }
});

// @route   POST /api/markets/:id/comment
// @desc    Add a comment to a market
// @access  Private
router.post('/:id/comment', authenticate, [
  body('text').notEmpty().trim().isLength({ min: 1, max: 500 })
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { text } = req.body;
    const market = await Market.findById(req.params.id);

    if (!market) {
      return res.status(404).json({ error: 'Market not found' });
    }

    market.comments.push({
      user: req.user._id,
      text
    });

    await market.save();

    res.status(201).json({
      message: 'Comment added successfully',
      comment: {
        user: {
          id: req.user._id,
          name: req.user.name
        },
        text,
        timestamp: new Date()
      }
    });
  } catch (error) {
    console.error('Comment error:', error);
    res.status(500).json({ error: 'Server error adding comment' });
  }
});

// @route   GET /api/markets/:id/positions
// @desc    Get user's position in a market
// @access  Private
router.get('/:id/position', authenticate, async (req, res) => {
  try {
    const market = await Market.findById(req.params.id);
    
    if (!market) {
      return res.status(404).json({ error: 'Market not found' });
    }

    const traderInfo = market.traders.find(
      t => t.user.toString() === req.user._id.toString()
    );

    const userPosition = req.user.positions.find(
      p => p.marketId.toString() === market._id.toString()
    );

    res.json({
      position: {
        yesShares: traderInfo?.yesShares || 0,
        noShares: traderInfo?.noShares || 0,
        totalInvested: traderInfo?.totalInvested || 0,
        currentOutcome: userPosition?.outcome || null,
        averagePrice: userPosition?.averagePrice || 0
      }
    });
  } catch (error) {
    console.error('Position fetch error:', error);
    res.status(500).json({ error: 'Server error fetching position' });
  }
});

module.exports = router;
