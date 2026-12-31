import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from '../src/app.module';

// This is the single most important test file in Phase 1. Every later
// phase that adds a new tenant-owned resource (invoices, permits,
// reconciliations...) should add an equivalent "Tenant A cannot access
// Tenant B" test before that feature is considered done.
describe('Tenant isolation (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard) // rate limits are for real traffic, not tests
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.setGlobalPrefix('api/v1', { exclude: ['health'] }); // same as main.ts
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  async function createTenantWithOwner(label: string) {
    const email = `${label}-${Date.now()}@example.com`;
    const password = 'SuperSecret123!';
    const signup = await request(app.getHttpServer()).post('/api/v1/auth/signup').send({
      tenantName: `${label} Co ${Date.now()}`,
      email,
      password,
      fullName: `${label} Owner`,
    });

    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      tenantSlug: signup.body.tenantSlug,
      email,
      password,
    });

    return { accessToken: login.body.accessToken as string, tenantSlug: signup.body.tenantSlug as string };
  }

  it('tenant A cannot list tenant B users, and vice versa', async () => {
    const tenantA = await createTenantWithOwner('tenant-a');
    const tenantB = await createTenantWithOwner('tenant-b');

    const asA = await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    const asB = await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${tenantB.accessToken}`);

    expect(asA.status).toBe(200);
    expect(asB.status).toBe(200);

    const aEmails = asA.body.map((u: { email: string }) => u.email);
    const bEmails = asB.body.map((u: { email: string }) => u.email);

    // Neither list should contain the other tenant's owner email.
    expect(aEmails.some((e: string) => bEmails.includes(e))).toBe(false);
  });

  it('tenant A cannot fetch a specific user belonging to tenant B by guessing the ID (IDOR)', async () => {
    const tenantA = await createTenantWithOwner('idor-a');
    const tenantB = await createTenantWithOwner('idor-b');

    const bUsers = await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${tenantB.accessToken}`);
    const bUserId = bUsers.body[0].id;

    const attempt = await request(app.getHttpServer())
      .get(`/api/v1/users/${bUserId}`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`);

    // Must be 404, not 200 with tenant B's data, and not a 500.
    expect(attempt.status).toBe(404);
  });

  it("tenant A's token cannot read tenant A's own tenant record if mistakenly pointed at tenant B's id", async () => {
    const tenantA = await createTenantWithOwner('meid-a');

    // /tenants/me never takes an ID param — it always derives tenant
    // from the JWT. This test documents and locks in that design so a
    // future refactor doesn't accidentally add an :id param here.
    const res = await request(app.getHttpServer())
      .get('/api/v1/tenants/me')
      .set('Authorization', `Bearer ${tenantA.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.slug).toBe(tenantA.tenantSlug);
  });
});
