import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from '../src/app.module';

// Requires a running Postgres reachable via DATABASE_URL and migrations
// applied (`pnpm migrate:deploy`) before running `pnpm test:e2e`.
describe('Auth (e2e)', () => {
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

  const email = `test-${Date.now()}@example.com`;

  it('signs up a new tenant + owner user', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/signup')
      .send({
        tenantName: `Test Co ${Date.now()}`,
        email,
        password: 'SuperSecret123!',
        fullName: 'Test Owner',
      });

    expect(res.status).toBe(201);
    expect(res.body.tenantSlug).toBeDefined();
  });

  it('rejects login with wrong password without leaking which field was wrong', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ tenantSlug: 'nonexistent-tenant', email, password: 'wrong' });

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid credentials');
  });

  it('rejects requests to protected routes with no token', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/users');
    expect(res.status).toBe(401);
  });
});
