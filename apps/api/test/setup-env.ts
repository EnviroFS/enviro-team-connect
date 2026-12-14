// Settings for automated tests. Uses a separate database so real data is never touched.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://enviro:enviro@localhost:5432/enviro_test?schema=public';
process.env.WEB_ORIGIN = 'http://localhost:3000';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789';
process.env.JWT_MFA_SECRET = 'test-mfa-secret-0123456789abc';
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.COOKIE_SECURE = 'false';
process.env.UPLOAD_DIR = require('node:path').join(require('node:os').tmpdir(), `enviro-test-uploads-${process.pid}`);
process.env.DISABLE_RATE_LIMIT = 'true';
// A pretend Xero server runs on this port during the Xero tests.
process.env.XERO_CLIENT_ID = 'test-client';
process.env.XERO_CLIENT_SECRET = 'test-secret';
process.env.XERO_LOGIN_URL = 'http://127.0.0.1:4599/authorize';
process.env.XERO_IDENTITY_URL = 'http://127.0.0.1:4599';
process.env.XERO_API_URL = 'http://127.0.0.1:4599';
// A pretend Claude server runs on this port during the assistant tests. The real key is never used in tests.
process.env.ANTHROPIC_API_KEY = '';
process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:4598';
process.env.MAIL_TRANSPORT = 'test';
process.env.SMTP_HOST = 'smtp.test.invalid';
process.env.MAIL_FROM = 'Enviro Facility Services <reports@test.invalid>';
