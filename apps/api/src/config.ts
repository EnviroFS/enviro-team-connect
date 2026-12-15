import { MFA_REQUIRED_ROLES, type Role } from '@enviro/shared';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be a long random string'),
  JWT_MFA_SECRET: z.string().min(16, 'JWT_MFA_SECRET must be a long random string'),
  ENCRYPTION_KEY: z.string().min(1),
  // Xero: from the app you register at developer.xero.com. Leave blank until then.
  XERO_CLIENT_ID: z.string().optional().default(''),
  XERO_CLIENT_SECRET: z.string().optional().default(''),
  XERO_SCOPES: z
    .string()
    .default('openid profile email offline_access payroll.employees.read payroll.settings.read payroll.timesheets'),
  XERO_LOGIN_URL: z.string().url().default('https://login.xero.com/identity/connect/authorize'),
  XERO_IDENTITY_URL: z.string().url().default('https://identity.xero.com'),
  XERO_API_URL: z.string().url().default('https://api.xero.com'),
  /** Where checklist photos and signatures are kept. Swap for Amazon S3 (Sydney) when hosting is set up. */
  UPLOAD_DIR: z.string().min(1).default('./uploads'),
  /** Largest training video accepted, in megabytes. */
  TRAINING_VIDEO_MAX_MB: z.coerce.number().int().positive().max(10_240).default(1024),
  /**
   * Claude (Anthropic) API key for the manager assistant. Optional: the Owner can instead paste a key
   * in Settings > Claude assistant. A key set here wins over the one in the app.
   */
  ANTHROPIC_API_KEY: z.string().optional().default(''),
  /** Only for tests (a pretend Claude server). Leave blank. */
  ANTHROPIC_BASE_URL: z.string().url().optional(),
  /**
   * Sending email (reports to schools). Any SMTP service works, e.g. Microsoft 365 (smtp.office365.com, port 587)
   * or Amazon SES (Sydney). Leave SMTP_HOST blank until it's set up: reports are still shared in the portal.
   */
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  /** true for port 465 (encrypted from the start). Port 587 upgrades to encryption automatically. */
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  /** Who emails come from, e.g. "Enviro Facility Services <reports@envirofs.com.au>". */
  MAIL_FROM: z.string().optional().default(''),
  /** Only for tests: "test" keeps emails in memory instead of sending them. */
  MAIL_TRANSPORT: z.enum(['smtp', 'test']).default('smtp'),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  /**
   * Where uploaded photos, PDFs and videos are kept: "disk" (a folder, UPLOAD_DIR) or "database" (inside PostgreSQL,
   * for hosting that has no lasting disk, such as the free test version).
   */
  FILE_STORAGE: z.enum(['disk', 'database']).default('disk'),
  /**
   * Test version only. Fills an empty database with made-up sample data, lists the sample logins on the sign-in page,
   * skips two-factor login and lets the Owner reset the sample data. Never turn this on for the real system.
   */
  DEMO_MODE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  /** Test version only: the password for every sample login. */
  DEMO_PASSWORD: z.string().optional().default(''),
});

export type AppConfig = z.infer<typeof envSchema> & { encryptionKey: Buffer };

let cached: AppConfig | undefined;

/** Reads and checks settings once. The server refuses to start if anything is missing. */
export function loadConfig(): AppConfig {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid server settings:\n${problems}`);
  }
  const encryptionKey = Buffer.from(parsed.data.ENCRYPTION_KEY, 'base64');
  if (encryptionKey.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be 32 bytes, base64 encoded (openssl rand -base64 32)');
  }
  if (parsed.data.NODE_ENV === 'production') {
    if (!parsed.data.COOKIE_SECURE) throw new Error('COOKIE_SECURE must be true in production');
    if (parsed.data.JWT_ACCESS_SECRET === parsed.data.JWT_MFA_SECRET) {
      throw new Error('JWT_ACCESS_SECRET and JWT_MFA_SECRET must be different');
    }
  }
  if (parsed.data.DEMO_MODE && parsed.data.XERO_CLIENT_ID && parsed.data.NODE_ENV !== 'test') {
    throw new Error('DEMO_MODE is for the test version only and can’t be used with a real Xero connection');
  }
  cached = { ...parsed.data, encryptionKey };
  return cached;
}

/** For tests only. */
export function resetConfigCache(): void {
  cached = undefined;
}

/** Owners, Admins and Supervisors must use two-factor login, except in the test version. */
export function mfaRequiredFor(role: Role): boolean {
  return !loadConfig().DEMO_MODE && MFA_REQUIRED_ROLES.includes(role);
}

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const MFA_TOKEN_TTL_SECONDS = 5 * 60;
export const REFRESH_TOKEN_TTL_DAYS = 30;
export const INVITE_TTL_HOURS = 7 * 24;
export const RESET_TTL_HOURS = 1;
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;
export const REFRESH_COOKIE = 'etc_refresh';
