const express = require('express');
const axios = require('axios');
const crypto = require('crypto');
const { body, validationResult } = require('express-validator');
const { authenticate } = require('./auth');
const router = express.Router();

// M-Pesa Configuration
const MPESA_CONFIG = {
  sandbox: {
    baseUrl: 'https://sandbox.safaricom.co.ke',
    passkey: process.env.MPESA_PASSKEY || 'bfb279f9aa9bdbcf158e97dd71a467cd2e0c893059b10f78e6b72ada1ed2c919',
    shortcode: process.env.MPESA_SHORTCODE || '174379',
    consumerKey: process.env.MPESA_CONSUMER_KEY,
    consumerSecret: process.env.MPESA_CONSUMER_SECRET
  },
  production: {
    baseUrl: 'https://api.safaricom.co.ke',
    passkey: process.env.MPESA_PASSKEY,
    shortcode: process.env.MPESA_SHORTCODE,
    consumerKey: process.env.MPESA_CONSUMER_KEY,
    consumerSecret: process.env.MPESA_CONSUMER_SECRET
  }
};

const ENV = process.env.MPESA_ENVIRONMENT || 'sandbox';
const config = MPESA_CONFIG[ENV];

// Generate M-Pesa access token
const getAccessToken = async () => {
  try {
    const auth = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString('base64');
    
    const response = await axios.get(
      `${config.baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
      {
        headers: {
          Authorization: `Basic ${auth}`
        }
      }
    );

    return response.data.access_token;
  } catch (error) {
    console.error('M-Pesa token error:', error.response?.data || error.message);
    throw new Error('Failed to get M-Pesa access token');
  }
};

// Generate password for STK push
const generatePassword = (timestamp) => {
  const data = `${config.shortcode}${config.passkey}${timestamp}`;
  return Buffer.from(data).toString('base64');
};

// Generate timestamp
const generateTimestamp = () => {
  const date = new Date();
  return date.getFullYear() +
    String(date.getMonth() + 1).padStart(2, '0') +
    String(date.getDate()).padStart(2, '0') +
    String(date.getHours()).padStart(2, '0') +
    String(date.getMinutes()).padStart(2, '0') +
    String(date.getSeconds()).padStart(2, '0');
};

// @route   POST /api/mpesa/deposit
// @desc    Initiate M-Pesa STK push for deposit
// @access  Private
router.post('/deposit', authenticate, [
  body('amount')
    .isInt({ min: 10, max: 150000 })
    .withMessage('Amount must be between 10 and 150,000 KES'),
  body('phoneNumber')
    .optional()
    .matches(/^(254|0)[0-9]{9}$/)
    .withMessage('Invalid phone number format')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { amount, phoneNumber } = req.body;
    
    // Use provided phone number or user's registered number
    let phone = phoneNumber || req.user.phoneNumber;
    
    // Format phone number (remove leading 0 and add 254)
    if (phone.startsWith('0')) {
      phone = '254' + phone.substring(1);
    }

    const accessToken = await getAccessToken();
    const timestamp = generateTimestamp();
    const password = generatePassword(timestamp);
    
    // Generate unique transaction reference
    const accountReference = `POLY${Date.now()}${req.user._id.toString().slice(-4)}`;
    const callbackUrl = `${process.env.BACKEND_URL}/api/mpesa/callback`;

    const stkPushData = {
      BusinessShortCode: config.shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: 'CustomerPayBillOnline',
      Amount: amount,
      PartyA: phone,
      PartyB: config.shortcode,
      PhoneNumber: phone,
      CallBackURL: callbackUrl,
      AccountReference: accountReference,
      TransactionDesc: 'Polymarket Deposit'
    };

    const response = await axios.post(
      `${config.baseUrl}/mpesa/stkpush/v1/processrequest`,
      stkPushData,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        }
      }
    );

    // Save transaction to user record
    await req.user.addMpesaTransaction({
      transactionId: response.data.CheckoutRequestID,
      amount: amount,
      type: 'deposit',
      status: 'pending',
      accountReference
    });

    res.json({
      message: 'STK push initiated successfully',
      checkoutRequestId: response.data.CheckoutRequestID,
      merchantRequestId: response.data.MerchantRequestID,
      customerMessage: response.data.CustomerMessage,
      accountReference
    });
  } catch (error) {
    console.error('M-Pesa deposit error:', error.response?.data || error.message);
    res.status(500).json({
      error: 'Failed to initiate M-Pesa payment',
      details: error.response?.data?.errorMessage || error.message
    });
  }
});

// @route   POST /api/mpesa/callback
// @desc    M-Pesa callback endpoint
// @access  Public (M-Pesa server)
router.post('/callback', async (req, res) => {
  try {
    const callbackData = req.body;
    console.log('M-Pesa Callback received:', JSON.stringify(callbackData, null, 2));

    // Send immediate response to M-Pesa
    res.json({ ResultCode: 0, ResultDesc: 'Success' });

    // Process callback asynchronously
    const resultCode = callbackData.Body?.stkCallback?.ResultCode;
    const checkoutRequestId = callbackData.Body?.stkCallback?.CheckoutRequestID;
    const metadata = callbackData.Body?.stkCallback?.CallbackMetadata?.Item || [];

    if (resultCode === 0) {
      // Payment successful
      const amount = metadata.find(item => item.Name === 'Amount')?.Value;
      const mpesaReceiptNumber = metadata.find(item => item.Name === 'MpesaReceiptNumber')?.Value;
      const phoneNumber = metadata.find(item => item.Name === 'PhoneNumber')?.Value;

      console.log('Payment successful:', {
        checkoutRequestId,
        amount,
        mpesaReceiptNumber,
        phoneNumber
      });

      // Update user's transaction and balance
      const User = require('../models/User');
      const user = await User.findOne({
        'mpesaTransactions.transactionId': checkoutRequestId
      });

      if (user) {
        const transaction = user.mpesaTransactions.find(
          t => t.transactionId === checkoutRequestId
        );
        
        if (transaction && transaction.status === 'pending') {
          transaction.status = 'completed';
          transaction.mpesaReceiptNumber = mpesaReceiptNumber;
          user.balance += amount;
          await user.save();
          
          console.log(`Updated balance for user ${user._id}: ${user.balance}`);
        }
      }
    } else {
      // Payment failed
      const resultDesc = callbackData.Body?.stkCallback?.ResultDesc;
      console.log('Payment failed:', resultDesc);

      // Update transaction status to failed
      const User = require('../models/User');
      await User.updateOne(
        { 'mpesaTransactions.transactionId': checkoutRequestId },
        { $set: { 'mpesaTransactions.$.status': 'failed' } }
      );
    }
  } catch (error) {
    console.error('Callback processing error:', error);
    // Still return success to M-Pesa to prevent retries
    res.json({ ResultCode: 0, ResultDesc: 'Success' });
  }
});

// @route   POST /api/mpesa/withdraw
// @desc    Request withdrawal to M-Pesa
// @access  Private
router.post('/withdraw', authenticate, [
  body('amount')
    .isInt({ min: 100, max: 150000 })
    .withMessage('Amount must be between 100 and 150,000 KES'),
  body('phoneNumber')
    .optional()
    .matches(/^(254|0)[0-9]{9}$/)
    .withMessage('Invalid phone number format')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { amount, phoneNumber } = req.body;

    // Check user balance
    if (req.user.balance < amount) {
      return res.status(400).json({
        error: 'Insufficient balance',
        required: amount,
        available: req.user.balance
      });
    }

    // Format phone number
    let phone = phoneNumber || req.user.phoneNumber;
    if (phone.startsWith('0')) {
      phone = '254' + phone.substring(1);
    }

    // In production, this would integrate with M-Pesa B2C API
    // For now, we'll record the withdrawal request for manual processing
    
    const withdrawalRequest = {
      transactionId: `WDR${Date.now()}`,
      amount: amount,
      type: 'withdrawal',
      status: 'pending',
      phoneNumber: phone,
      requestedAt: new Date()
    };

    req.user.mpesaTransactions.push(withdrawalRequest);
    req.user.balance -= amount; // Deduct immediately, will be refunded if failed
    await req.user.save();

    // TODO: Integrate with M-Pesa B2C API for automatic processing
    // This requires additional approval and setup from Safaricom

    res.json({
      message: 'Withdrawal request submitted successfully',
      withdrawalRequest: {
        transactionId: withdrawalRequest.transactionId,
        amount: amount,
        phoneNumber: phone,
        status: 'pending',
        estimatedProcessingTime: '24-48 hours'
      },
      newBalance: req.user.balance
    });
  } catch (error) {
    console.error('Withdrawal error:', error);
    res.status(500).json({ error: 'Failed to process withdrawal request' });
  }
});

// @route   GET /api/mpesa/transaction-status/:checkoutRequestId
// @desc    Check transaction status
// @access  Private
router.get('/transaction-status/:checkoutRequestId', authenticate, async (req, res) => {
  try {
    const { checkoutRequestId } = req.params;
    
    const transaction = req.user.mpesaTransactions.find(
      t => t.transactionId === checkoutRequestId
    );

    if (!transaction) {
      return res.status(404).json({ error: 'Transaction not found' });
    }

    res.json({
      transaction: {
        id: transaction.transactionId,
        type: transaction.type,
        amount: transaction.amount,
        status: transaction.status,
        timestamp: transaction.timestamp,
        mpesaReceiptNumber: transaction.mpesaReceiptNumber || null
      }
    });
  } catch (error) {
    console.error('Transaction status error:', error);
    res.status(500).json({ error: 'Failed to fetch transaction status' });
  }
});

// @route   GET /api/mpesa/balance
// @desc    Get user's M-Pesa related balance info
// @access  Private
router.get('/balance', authenticate, async (req, res) => {
  try {
    const pendingTransactions = req.user.mpesaTransactions.filter(
      t => t.status === 'pending'
    );

    res.json({
      balance: req.user.balance,
      pendingDeposits: pendingTransactions
        .filter(t => t.type === 'deposit')
        .reduce((sum, t) => sum + t.amount, 0),
      pendingWithdrawals: pendingTransactions
        .filter(t => t.type === 'withdrawal')
        .reduce((sum, t) => sum + t.amount, 0),
      recentTransactions: req.user.mpesaTransactions
        .slice(-10)
        .reverse()
    });
  } catch (error) {
    console.error('Balance fetch error:', error);
    res.status(500).json({ error: 'Failed to fetch balance info' });
  }
});

// @route   POST /api/mpesa/validate
// @desc    Validate transaction (for validation URL)
// @access  Public (M-Pesa server)
router.post('/validate', (req, res) => {
  // Validate transaction data
  console.log('Validation request:', req.body);
  res.json({ ResultCode: 0, ResultDesc: 'Success' });
});

// @route   POST /api/mpesa/confirmation
// @desc    Confirm transaction (for confirmation URL)
// @access  Public (M-Pesa server)
router.post('/confirmation', (req, res) => {
  // Process confirmation
  console.log('Confirmation request:', req.body);
  res.json({ ResultCode: 0, ResultDesc: 'Success' });
});

module.exports = router;
