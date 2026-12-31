import React, { useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Link, Navigate } from 'react-router-dom';
import { ethers } from 'ethers';
import { 
  TrendingUp, 
  Wallet, 
  Plus, 
  User, 
  LogOut, 
  Menu, 
  X,
  Search,
  Home,
  BarChart3,
  Phone
} from 'lucide-react';
import toast, { Toaster } from 'react-hot-toast';
import axios from 'axios';

// Store for global state
import { create } from 'zustand';

const useStore = create((set, get) => ({
  user: null,
  token: localStorage.getItem('token'),
  walletAddress: null,
  balance: 0,
  isConnected: false,
  
  setUser: (user) => set({ user }),
  setToken: (token) => {
    if (token) {
      localStorage.setItem('token', token);
    } else {
      localStorage.removeItem('token');
    }
    set({ token });
  },
  setWalletAddress: (address) => set({ walletAddress: address }),
  setBalance: (balance) => set({ balance }),
  setIsConnected: (connected) => set({ isConnected: connected }),
  
  logout: () => {
    localStorage.removeItem('token');
    set({ user: null, token: null, walletAddress: null, isConnected: false });
  },
  
  fetchUser: async () => {
    const token = get().token;
    if (!token) return;
    
    try {
      const response = await axios.get('/api/auth/profile', {
        headers: { Authorization: `Bearer ${token}` }
      });
      set({ user: response.data.user, balance: response.data.user.balance });
    } catch (error) {
      console.error('Failed to fetch user:', error);
      if (error.response?.status === 401) {
        get().logout();
      }
    }
  }
}));

// API base URL
axios.defaults.baseURL = process.env.REACT_APP_API_URL || 'http://localhost:5000';

// Components
const Navbar = ({ mobileMenuOpen, setMobileMenuOpen }) => {
  const { user, logout, balance, walletAddress } = useStore();
  
  return (
    <nav className="sticky top-0 z-50 glass">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo */}
          <Link to="/" className="flex items-center space-x-2">
            <div className="w-8 h-8 bg-gradient-to-br from-primary-500 to-success-500 rounded-lg flex items-center justify-center">
              <TrendingUp className="w-5 h-5 text-white" />
            </div>
            <span className="text-xl font-bold gradient-text">Polymarket KE</span>
          </Link>
          
          {/* Desktop Navigation */}
          <div className="hidden md:flex items-center space-x-6">
            <Link to="/" className="text-gray-300 hover:text-white transition-colors">
              Markets
            </Link>
            <Link to="/portfolio" className="text-gray-300 hover:text-white transition-colors">
              Portfolio
            </Link>
            <Link to="/create" className="text-gray-300 hover:text-white transition-colors">
              Create
            </Link>
          </div>
          
          {/* Right Section */}
          <div className="hidden md:flex items-center space-x-4">
            {user ? (
              <>
                <div className="flex items-center space-x-2 bg-dark-900 rounded-lg px-3 py-2">
                  <Wallet className="w-4 h-4 text-success-400" />
                  <span className="text-sm font-medium">KES {balance.toLocaleString()}</span>
                </div>
                <div className="relative group">
                  <button className="flex items-center space-x-2 hover:bg-dark-900 rounded-lg px-3 py-2 transition-colors">
                    <div className="w-8 h-8 bg-primary-600 rounded-full flex items-center justify-center">
                      <User className="w-4 h-4" />
                    </div>
                    <span className="text-sm font-medium">
                      {walletAddress?.slice(0, 6)}...{walletAddress?.slice(-4)}
                    </span>
                  </button>
                  
                  {/* Dropdown */}
                  <div className="absolute right-0 mt-2 w-48 bg-dark-800 rounded-lg shadow-xl border border-gray-700 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all">
                    <Link to="/profile" className="block px-4 py-2 text-sm text-gray-300 hover:bg-dark-900 hover:text-white">
                      Profile
                    </Link>
                    <Link to="/deposit" className="block px-4 py-2 text-sm text-gray-300 hover:bg-dark-900 hover:text-white">
                      Deposit
                    </Link>
                    <button 
                      onClick={logout}
                      className="w-full text-left px-4 py-2 text-sm text-danger-400 hover:bg-dark-900"
                    >
                      <LogOut className="w-4 h-4 inline mr-2" />
                      Logout
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <Link to="/login" className="btn-primary">
                Connect Wallet
              </Link>
            )}
          </div>
          
          {/* Mobile menu button */}
          <button 
            className="md:hidden p-2"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          >
            {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>
      </div>
      
      {/* Mobile Menu */}
      {mobileMenuOpen && (
        <div className="md:hidden bg-dark-800 border-t border-gray-700">
          <div className="px-4 py-3 space-y-2">
            <Link to="/" className="block py-2 text-gray-300" onClick={() => setMobileMenuOpen(false)}>
              Markets
            </Link>
            <Link to="/portfolio" className="block py-2 text-gray-300" onClick={() => setMobileMenuOpen(false)}>
              Portfolio
            </Link>
            <Link to="/create" className="block py-2 text-gray-300" onClick={() => setMobileMenuOpen(false)}>
              Create Market
            </Link>
            {!user && (
              <Link to="/login" className="block py-2 text-primary-400" onClick={() => setMobileMenuOpen(false)}>
                Connect Wallet
              </Link>
            )}
          </div>
        </div>
      )}
    </nav>
  );
};

const MarketCard = ({ market }) => {
  const yesProbability = Math.round(market.yesPrice * 100);
  const noProbability = Math.round(market.noPrice * 100);
  
  const getTimeLeft = () => {
    const now = new Date();
    const resolution = new Date(market.resolutionTime);
    const diff = resolution - now;
    
    if (diff <= 0) return 'Ended';
    
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    
    if (days > 0) return `${days}d ${hours}h left`;
    return `${hours}h left`;
  };
  
  return (
    <Link to={`/market/${market._id}`} className="card hover:border-primary-500/50 transition-all group">
      <div className="p-4">
        {/* Category & Time */}
        <div className="flex items-center justify-between mb-3">
          <span className="badge-neutral">{market.category}</span>
          <span className="text-xs text-gray-500">{getTimeLeft()}</span>
        </div>
        
        {/* Image */}
        {market.imageUrl && (
          <div className="aspect-video rounded-lg overflow-hidden mb-4 bg-dark-900">
            <img 
              src={market.imageUrl} 
              alt={market.question}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform"
            />
          </div>
        )}
        
        {/* Question */}
        <h3 className="font-semibold text-lg mb-4 line-clamp-2">{market.question}</h3>
        
        {/* Prices */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-400">Yes</span>
            <span className="text-sm font-medium text-success-400">{yesProbability}¢</span>
          </div>
          <div className="w-full bg-dark-900 rounded-full h-2">
            <div 
              className="bg-success-500 h-2 rounded-full transition-all"
              style={{ width: `${yesProbability}%` }}
            />
          </div>
          
          <div className="flex items-center justify-between">
            <span className="text-sm text-gray-400">No</span>
            <span className="text-sm font-medium text-danger-400">{noProbability}¢</span>
          </div>
          <div className="w-full bg-dark-900 rounded-full h-2">
            <div 
              className="bg-danger-500 h-2 rounded-full transition-all"
              style={{ width: `${noProbability}%` }}
            />
          </div>
        </div>
        
        {/* Volume */}
        <div className="mt-4 pt-4 border-t border-gray-700/50 flex items-center justify-between text-sm text-gray-500">
          <span>Vol: KES {market.totalVolume?.toLocaleString() || 0}</span>
          <span>{market.traders?.length || 0} traders</span>
        </div>
      </div>
    </Link>
  );
};

const MarketsList = () => {
  const [markets, setMarkets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [categories, setCategories] = useState([]);
  
  useEffect(() => {
    fetchMarkets();
    fetchCategories();
  }, [category]);
  
  const fetchMarkets = async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (category !== 'all') params.append('category', category);
      if (searchQuery) params.append('search', searchQuery);
      
      const response = await axios.get(`/api/markets?${params}`);
      setMarkets(response.data.markets);
    } catch (error) {
      toast.error('Failed to load markets');
    } finally {
      setLoading(false);
    }
  };
  
  const fetchCategories = async () => {
    try {
      const response = await axios.get('/api/markets/categories');
      setCategories(response.data.categories);
    } catch (error) {
      console.error('Failed to fetch categories');
    }
  };
  
  const handleSearch = (e) => {
    e.preventDefault();
    fetchMarkets();
  };
  
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">Prediction Markets</h1>
        <p className="text-gray-400">Trade on the outcome of future events</p>
      </div>
      
      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-4 mb-8">
        {/* Search */}
        <form onSubmit={handleSearch} className="flex-1">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
            <input
              type="text"
              placeholder="Search markets..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="input pl-10"
            />
          </div>
        </form>
        
        {/* Category Filter */}
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="input w-full sm:w-48"
        >
          <option value="all">All Categories</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>{cat}</option>
          ))}
        </select>
      </div>
      
      {/* Markets Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="card h-80 animate-pulse">
              <div className="p-4 space-y-4">
                <div className="h-4 bg-gray-700 rounded w-1/3" />
                <div className="aspect-video bg-gray-700 rounded-lg" />
                <div className="h-6 bg-gray-700 rounded" />
                <div className="space-y-2">
                  <div className="h-2 bg-gray-700 rounded" />
                  <div className="h-2 bg-gray-700 rounded w-2/3" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : markets.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {markets.map((market) => (
            <MarketCard key={market._id} market={market} />
          ))}
        </div>
      ) : (
        <div className="text-center py-16">
          <BarChart3 className="w-16 h-16 text-gray-600 mx-auto mb-4" />
          <h3 className="text-xl font-semibold text-gray-400">No markets found</h3>
          <p className="text-gray-500 mt-2">Try adjusting your search or filters</p>
        </div>
      )}
    </div>
  );
};

const Login = () => {
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [isRegistering, setIsRegistering] = useState(false);
  const [walletAddress, setWalletAddress] = useState('');
  
  const { setUser, setToken, setWalletAddress: setStoreWallet } = useStore();
  const navigate = Navigate;
  
  const connectWallet = async () => {
    if (!window.ethereum) {
      toast.error('Please install MetaMask');
      return;
    }
    
    try {
      const provider = new ethers.providers.Web3Provider(window.ethereum);
      await provider.send('eth_requestAccounts', []);
      const signer = provider.getSigner();
      const address = await signer.getAddress();
      setWalletAddress(address);
      setStoreWallet(address);
      toast.success('Wallet connected!');
    } catch (error) {
      toast.error('Failed to connect wallet');
    }
  };
  
  const handleSubmit = async (e) => {
    e.preventDefault();
    
    if (!walletAddress) {
      toast.error('Please connect your wallet first');
      return;
    }
    
    setLoading(true);
    
    try {
      const endpoint = isRegistering ? '/api/auth/register' : '/api/auth/login';
      const payload = isRegistering 
        ? { phoneNumber, password, walletAddress }
        : { phoneNumber, password };
      
      const response = await axios.post(endpoint, payload);
      
      setToken(response.data.token);
      setUser(response.data.user);
      toast.success(isRegistering ? 'Registration successful!' : 'Welcome back!');
      window.location.href = '/';
    } catch (error) {
      toast.error(error.response?.data?.error || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };
  
  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="max-w-md w-full">
        <div className="text-center mb-8">
          <div className="w-16 h-16 bg-gradient-to-br from-primary-500 to-success-500 rounded-xl flex items-center justify-center mx-auto mb-4">
            <TrendingUp className="w-8 h-8 text-white" />
          </div>
          <h1 className="text-2xl font-bold">
            {isRegistering ? 'Create Account' : 'Welcome Back'}
          </h1>
          <p className="text-gray-400 mt-2">
            {isRegistering 
              ? 'Start trading on prediction markets' 
              : 'Sign in to continue trading'}
          </p>
        </div>
        
        <div className="card p-6">
          {/* Wallet Connection */}
          {!walletAddress ? (
            <button
              onClick={connectWallet}
              className="w-full btn-secondary flex items-center justify-center space-x-2 mb-6"
            >
              <Wallet className="w-5 h-5" />
              <span>Connect MetaMask</span>
            </button>
          ) : (
            <div className="flex items-center justify-between bg-dark-900 rounded-lg p-3 mb-6">
              <div className="flex items-center space-x-2">
                <div className="w-2 h-2 bg-success-500 rounded-full animate-pulse" />
                <span className="text-sm text-gray-400">Connected:</span>
                <span className="text-sm font-medium">
                  {walletAddress.slice(0, 6)}...{walletAddress.slice(-4)}
                </span>
              </div>
              <button 
                onClick={() => setWalletAddress('')}
                className="text-xs text-gray-500 hover:text-white"
              >
                Change
              </button>
            </div>
          )}
          
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="label">Phone Number</label>
              <div className="relative">
                <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
                <input
                  type="tel"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="254XXXXXXXXX"
                  className="input pl-10"
                  required
                />
              </div>
            </div>
            
            <div>
              <label className="label">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="input"
                required
              />
            </div>
            
            <button
              type="submit"
              disabled={loading || !walletAddress}
              className="w-full btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? 'Please wait...' : (isRegistering ? 'Create Account' : 'Sign In')}
            </button>
          </form>
          
          <div className="mt-6 text-center">
            <button
              onClick={() => setIsRegistering(!isRegistering)}
              className="text-sm text-primary-400 hover:text-primary-300"
            >
              {isRegistering 
                ? 'Already have an account? Sign in' 
                : "Don't have an account? Create one"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const CreateMarket = () => {
  const { user, token } = useStore();
  const [formData, setFormData] = useState({
    question: '',
    category: '',
    description: '',
    imageUrl: '',
    resolutionTime: '',
    resolutionSource: ''
  });
  const [loading, setLoading] = useState(false);
  
  if (!user) {
    return <Navigate to="/login" />;
  }
  
  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    
    try {
      await axios.post('/api/markets', formData, {
        headers: { Authorization: `Bearer ${token}` }
      });
      toast.success('Market created successfully!');
      window.location.href = '/';
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to create market');
    } finally {
      setLoading(false);
    }
  };
  
  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">Create Market</h1>
        <p className="text-gray-400">Create a new prediction market</p>
      </div>
      
      <div className="card p-6">
        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <label className="label">Question *</label>
            <input
              type="text"
              value={formData.question}
              onChange={(e) => setFormData({...formData, question: e.target.value})}
              placeholder="Will Bitcoin reach $100k by end of 2024?"
              className="input"
              required
            />
          </div>
          
          <div>
            <label className="label">Category *</label>
            <input
              type="text"
              value={formData.category}
              onChange={(e) => setFormData({...formData, category: e.target.value})}
              placeholder="Crypto, Sports, Politics..."
              className="input"
              required
            />
          </div>
          
          <div>
            <label className="label">Description</label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({...formData, description: e.target.value})}
              placeholder="Provide additional context..."
              className="input h-24 resize-none"
            />
          </div>
          
          <div>
            <label className="label">Image URL</label>
            <input
              type="url"
              value={formData.imageUrl}
              onChange={(e) => setFormData({...formData, imageUrl: e.target.value})}
              placeholder="https://example.com/image.jpg"
              className="input"
            />
          </div>
          
          <div>
            <label className="label">Resolution Time *</label>
            <input
              type="datetime-local"
              value={formData.resolutionTime}
              onChange={(e) => setFormData({...formData, resolutionTime: e.target.value})}
              className="input"
              required
            />
          </div>
          
          <div>
            <label className="label">Resolution Source</label>
            <input
              type="text"
              value={formData.resolutionSource}
              onChange={(e) => setFormData({...formData, resolutionSource: e.target.value})}
              placeholder="URL or description of how outcome will be determined"
              className="input"
            />
          </div>
          
          <button
            type="submit"
            disabled={loading}
            className="w-full btn-primary flex items-center justify-center space-x-2"
          >
            <Plus className="w-5 h-5" />
            <span>{loading ? 'Creating...' : 'Create Market'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};

const Portfolio = () => {
  const { user, token } = useStore();
  const [positions, setPositions] = useState([]);
  const [loading, setLoading] = useState(true);
  
  useEffect(() => {
    if (user) {
      fetchPositions();
    }
  }, [user]);
  
  const fetchPositions = async () => {
    try {
      // This would fetch user's positions from the API
      // For now, we'll use the data from the user object
      setPositions(user.positions || []);
    } catch (error) {
      toast.error('Failed to load positions');
    } finally {
      setLoading(false);
    }
  };
  
  if (!user) {
    return <Navigate to="/login" />;
  }
  
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">Portfolio</h1>
        <p className="text-gray-400">Track your positions and performance</p>
      </div>
      
      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
        <div className="card p-6">
          <p className="text-sm text-gray-400 mb-1">Total Balance</p>
          <p className="text-2xl font-bold">KES {user.balance?.toLocaleString() || 0}</p>
        </div>
        <div className="card p-6">
          <p className="text-sm text-gray-400 mb-1">Total Traded</p>
          <p className="text-2xl font-bold">KES {user.totalTraded?.toLocaleString() || 0}</p>
        </div>
        <div className="card p-6">
          <p className="text-sm text-gray-400 mb-1">Active Positions</p>
          <p className="text-2xl font-bold">{positions.length}</p>
        </div>
      </div>
      
      {/* Positions */}
      <div className="card">
        <div className="p-4 border-b border-gray-700/50">
          <h2 className="text-lg font-semibold">Your Positions</h2>
        </div>
        
        {loading ? (
          <div className="p-8 text-center">
            <div className="animate-spin w-8 h-8 border-2 border-primary-500 border-t-transparent rounded-full mx-auto" />
          </div>
        ) : positions.length > 0 ? (
          <div className="divide-y divide-gray-700/50">
            {positions.map((position, index) => (
              <div key={index} className="p-4 flex items-center justify-between">
                <div>
                  <p className="font-medium">{position.marketId?.question || 'Unknown Market'}</p>
                  <p className="text-sm text-gray-400">
                    {position.shares} shares @ {position.averagePrice?.toFixed(2)} KES
                  </p>
                </div>
                <span className={`badge-${position.outcome === 'yes' ? 'success' : 'danger'}`}>
                  {position.outcome?.toUpperCase()}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="p-8 text-center">
            <BarChart3 className="w-12 h-12 text-gray-600 mx-auto mb-4" />
            <p className="text-gray-400">No active positions</p>
            <Link to="/" className="text-primary-400 hover:text-primary-300 mt-2 inline-block">
              Browse Markets
            </Link>
          </div>
        )}
      </div>
    </div>
  );
};

const Deposit = () => {
  const { user, token } = useStore();
  const [amount, setAmount] = useState('');
  const [loading, setLoading] = useState(false);
  
  if (!user) {
    return <Navigate to="/login" />;
  }
  
  const handleDeposit = async (e) => {
    e.preventDefault();
    setLoading(true);
    
    try {
      const response = await axios.post('/api/mpesa/deposit', {
        amount: parseInt(amount)
      }, {
        headers: { Authorization: `Bearer ${token}` }
      });
      
      toast.success('Check your phone for M-Pesa prompt!');
      setAmount('');
    } catch (error) {
      toast.error(error.response?.data?.error || 'Failed to initiate deposit');
    } finally {
      setLoading(false);
    }
  };
  
  return (
    <div className="max-w-md mx-auto px-4 py-8">
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">Deposit</h1>
        <p className="text-gray-400">Add funds via M-Pesa</p>
      </div>
      
      <div className="card p-6">
        <div className="mb-6 p-4 bg-dark-900 rounded-lg">
          <p className="text-sm text-gray-400">Current Balance</p>
          <p className="text-2xl font-bold">KES {user.balance?.toLocaleString() || 0}</p>
        </div>
        
        <form onSubmit={handleDeposit} className="space-y-4">
          <div>
            <label className="label">Amount (KES)</label>
            <input
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Minimum 10 KES"
              min="10"
              max="150000"
              className="input"
              required
            />
          </div>
          
          <button
            type="submit"
            disabled={loading}
            className="w-full btn-success flex items-center justify-center space-x-2"
          >
            <Phone className="w-5 h-5" />
            <span>{loading ? 'Processing...' : 'Pay with M-Pesa'}</span>
          </button>
        </form>
        
        <div className="mt-6 text-sm text-gray-500">
          <p>You'll receive an M-Pesa STK push on {user.phoneNumber}</p>
        </div>
      </div>
    </div>
  );
};

// Main App Component
function App() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { fetchUser, token } = useStore();
  
  useEffect(() => {
    if (token) {
      fetchUser();
    }
  }, [token]);
  
  return (
    <Router>
      <div className="min-h-screen bg-dark-950">
        <Toaster 
          position="top-right"
          toastOptions={{
            style: {
              background: '#1f2937',
              color: '#fff',
              border: '1px solid #374151'
            }
          }}
        />
        <Navbar mobileMenuOpen={mobileMenuOpen} setMobileMenuOpen={setMobileMenuOpen} />
        
        <main className="pb-8">
          <Routes>
            <Route path="/" element={<MarketsList />} />
            <Route path="/login" element={<Login />} />
            <Route path="/portfolio" element={<Portfolio />} />
            <Route path="/create" element={<CreateMarket />} />
            <Route path="/deposit" element={<Deposit />} />
            <Route path="/market/:id" element={<div className="p-8 text-center">Market Detail (Coming Soon)</div>} />
            <Route path="/profile" element={<div className="p-8 text-center">Profile (Coming Soon)</div>} />
          </Routes>
        </main>
      </div>
    </Router>
  );
}

export default App;
