import { randomBytes } from 'crypto';
import { backoffDelayMs, MAX_ATTEMPTS, shouldRetry } from './retry-policy';
import { decryptSecret, encryptSecret } from './secret-box';
import { SimulatorAdapter } from './adapters/simulator.adapter';
import { buildSalesPayload } from './etims-payload';

describe('retry policy', () => {
  it('backs off exponentially from 30s and caps at 1h', () => {
    expect(backoffDelayMs(1)).toBe(30_000);
    expect(backoffDelayMs(2)).toBe(60_000);
    expect(backoffDelayMs(3)).toBe(120_000);
    expect(backoffDelayMs(20)).toBe(3_600_000);
  });

  it('retries transient errors until MAX_ATTEMPTS, never permanent ones', () => {
    expect(shouldRetry(1, true)).toBe(true);
    expect(shouldRetry(MAX_ATTEMPTS - 1, true)).toBe(true);
    expect(shouldRetry(MAX_ATTEMPTS, true)).toBe(false);
    expect(shouldRetry(1, false)).toBe(false);
  });
});

describe('secret box', () => {
  const original = process.env.ETIMS_ENCRYPTION_KEY;
  beforeAll(() => { process.env.ETIMS_ENCRYPTION_KEY = randomBytes(32).toString('base64'); });
  afterAll(() => { process.env.ETIMS_ENCRYPTION_KEY = original; });

  it('round-trips and never stores the plaintext', () => {
    const sealed = encryptSecret('cmc-key-123');
    expect(sealed).not.toContain('cmc-key-123');
    expect(decryptSecret(sealed)).toBe('cmc-key-123');
  });

  it('uses a fresh IV every time', () => {
    expect(encryptSecret('same')).not.toBe(encryptSecret('same'));
  });

  it('detects tampering', () => {
    const [v, iv, tag, ct] = encryptSecret('cmc-key-123').split(':');
    const flipped = Buffer.from(ct, 'base64');
    flipped[0] ^= 1;
    expect(() => decryptSecret([v, iv, tag, flipped.toString('base64')].join(':'))).toThrow();
  });

  it('refuses a key of the wrong length', () => {
    process.env.ETIMS_ENCRYPTION_KEY = Buffer.from('short').toString('base64');
    expect(() => encryptSecret('x')).toThrow(/32 bytes/);
    process.env.ETIMS_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  });
});

describe('SimulatorAdapter', () => {
  const sim = new SimulatorAdapter();

  it('gives a stable, clearly simulated control unit ID per device', async () => {
    const dev = { kraPin: 'P000000001Z', branchId: '00', deviceSerial: 'SER1' };
    const a = await sim.initialize(dev);
    expect(a.sdcId).toMatch(/^SIMCU/);
    expect((await sim.initialize(dev)).sdcId).toBe(a.sdcId);
    expect((await sim.initialize({ ...dev, deviceSerial: 'SER2' })).sdcId).not.toBe(a.sdcId);
  });

  it('returns receipt data shaped like a real control unit response', async () => {
    const payload = buildSalesPayload(
      { type: 'INVOICE', number: 'INV-1', issueDate: new Date(), issuedAt: new Date(), notes: null,
        customer: { name: 'X', kraPin: null },
        lines: [{ description: 'a', quantity: 1, unitPrice: 10, discount: 0, taxCategory: 'STANDARD', taxRate: 16, netAmount: 10, taxAmount: 1.6, grossAmount: 11.6 }] },
      { kraPin: 'P000000001Z', branchId: '00', traderInvoiceNo: 9 },
    );
    const r = await sim.submitSale({ kraPin: 'P000000001Z', branchId: '00', cmcKey: null }, payload);
    expect(r.receiptNo).toBe(9);
    expect(r.receiptSignature).toHaveLength(16);
    expect(r.internalData).toHaveLength(26);
    expect(r.sdcDateTime).toMatch(/^\d{14}$/);
  });
});
