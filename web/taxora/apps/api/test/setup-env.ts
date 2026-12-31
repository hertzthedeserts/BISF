// Loaded by jest-e2e.json before every e2e suite.
process.env.THROTTLE_DISABLED = 'true';  // rate limits are for real traffic, not tests
process.env.ETIMS_WORKER_ENABLED = 'false'; // tests drive the eTIMS queue themselves
process.env.BILLING_WORKER_ENABLED = 'false'; // tests move billing dates themselves
process.env.BILLING_SIMULATED_PAYMENTS = 'true';
// Phase 7 (test-only values)
process.env.PLATFORM_JWT_SECRET = 'e2e-platform-secret-that-is-long-enough-0123456789';
process.env.WEB_ORIGIN = 'http://web.test';
process.env.API_PUBLIC_URL = 'http://api.test';
