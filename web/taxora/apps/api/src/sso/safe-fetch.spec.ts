import { assertPublicUrl, assertUrlShape, isPrivateAddress, UnsafeUrlError } from './safe-fetch';

describe('isPrivateAddress', () => {
  it.each(['10.0.0.5', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'])(
    '%s is private', (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(['8.8.8.8', '41.90.64.1', '172.32.0.1', '2606:4700:4700::1111'])('%s is public', (ip) => expect(isPrivateAddress(ip)).toBe(false));
});

describe('assertUrlShape', () => {
  it('accepts https', () => expect(assertUrlShape('https://login.example.com/tenant/v2.0').host).toBe('login.example.com'));
  it('refuses plain http to public hosts, other schemes and embedded credentials', () => {
    expect(() => assertUrlShape('http://login.example.com')).toThrow(UnsafeUrlError);
    expect(() => assertUrlShape('file:///etc/passwd')).toThrow(UnsafeUrlError);
    expect(() => assertUrlShape('https://user:pass@login.example.com')).toThrow(UnsafeUrlError);
    expect(() => assertUrlShape('not a url')).toThrow(UnsafeUrlError);
  });
  it('allows http://localhost only outside production', () => {
    const env = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'test';
      expect(assertUrlShape('http://localhost:9000').port).toBe('9000');
      process.env.NODE_ENV = 'production';
      expect(() => assertUrlShape('http://localhost:9000')).toThrow(UnsafeUrlError);
    } finally { process.env.NODE_ENV = env; }
  });
});

describe('assertPublicUrl', () => {
  it('refuses literal private and metadata addresses', async () => {
    await expect(assertPublicUrl('https://169.254.169.254/latest/meta-data')).rejects.toThrow(/public internet/);
    await expect(assertPublicUrl('https://10.1.2.3/')).rejects.toThrow(/public internet/);
  });
  it('treats localhost as private in production', async () => {
    const env = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      await expect(assertPublicUrl('https://127.0.0.1/')).rejects.toThrow(UnsafeUrlError);
    } finally { process.env.NODE_ENV = env; }
  });
});
