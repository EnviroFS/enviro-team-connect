import { BadGatewayException, BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { decryptSecret, encryptSecret } from '../common/crypto';
import { loadConfig } from '../config';
import { PrismaService } from '../prisma/prisma.service';

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope?: string;
}

interface XeroTenant {
  id: string;
  tenantId: string;
  tenantType: string;
  tenantName: string;
}

/** Xero sends dates like "/Date(1547164800000+0000)/". */
export function parseXeroDate(v: unknown): Date | null {
  if (typeof v !== 'string' || !v) return null;
  const m = /\/Date\((-?\d+)([+-]\d{4})?\)\//.exec(v);
  if (m) return new Date(Number(m[1]));
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Talks to Xero: the "Connect to Xero" sign-in, keeping the access key fresh, and API calls.
 * Keys are stored encrypted and never leave the server.
 */
@Injectable()
export class XeroClient {
  private readonly logger = new Logger(XeroClient.name);
  private refreshing: Promise<string> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  get configured(): boolean {
    const c = loadConfig();
    return Boolean(c.XERO_CLIENT_ID && c.XERO_CLIENT_SECRET);
  }

  redirectUri(): string {
    return `${loadConfig().WEB_ORIGIN}/api/xero/callback`;
  }

  private assertConfigured() {
    if (!this.configured) {
      throw new ServiceUnavailableException('Xero is not set up yet. Add the Xero app keys to the server settings first.');
    }
  }

  private basicAuth(): string {
    const c = loadConfig();
    return 'Basic ' + Buffer.from(`${c.XERO_CLIENT_ID}:${c.XERO_CLIENT_SECRET}`).toString('base64');
  }

  /** Step 1: build the Xero sign-in link. PKCE and a one-time state stop forged returns. */
  async startConnect(userId: string): Promise<string> {
    this.assertConfigured();
    const c = loadConfig();
    const state = randomBytes(24).toString('base64url');
    const codeVerifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(codeVerifier).digest('base64url');
    await this.prisma.xeroOAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await this.prisma.xeroOAuthState.create({
      data: { state, userId, codeVerifier, expiresAt: new Date(Date.now() + 10 * 60_000) },
    });
    const url = new URL(c.XERO_LOGIN_URL);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: c.XERO_CLIENT_ID,
      redirect_uri: this.redirectUri(),
      scope: c.XERO_SCOPES,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    }).toString();
    return url.toString();
  }

  /** Step 2: Xero sends the person back with a code, which we swap for keys. */
  async finishConnect(code: string, state: string): Promise<{ tenantName: string }> {
    this.assertConfigured();
    const saved = await this.prisma.xeroOAuthState.findUnique({ where: { state } });
    if (saved) await this.prisma.xeroOAuthState.delete({ where: { state } });
    if (!saved || saved.expiresAt < new Date()) throw new BadRequestException('That Xero sign-in has expired. Please try again.');

    const tokens = await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri(),
      code_verifier: saved.codeVerifier,
    });
    const tenants = await this.request<XeroTenant[]>(`${loadConfig().XERO_API_URL}/connections`, tokens.access_token);
    const org = tenants.find((t) => t.tenantType === 'ORGANISATION');
    if (!org) throw new BadRequestException('No Xero organisation was chosen. Please try again and pick Enviro Facility Services.');

    const key = loadConfig().encryptionKey;
    await this.prisma.$transaction([
      this.prisma.xeroConnection.deleteMany({ where: { tenantId: { not: org.tenantId } } }),
      this.prisma.xeroConnection.upsert({
        where: { tenantId: org.tenantId },
        create: {
          tenantId: org.tenantId,
          tenantName: org.tenantName,
          accessTokenEnc: encryptSecret(tokens.access_token, key),
          refreshTokenEnc: encryptSecret(tokens.refresh_token, key),
          expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
          scopes: tokens.scope ?? loadConfig().XERO_SCOPES,
          connectedById: saved.userId,
        },
        update: {
          tenantName: org.tenantName,
          accessTokenEnc: encryptSecret(tokens.access_token, key),
          refreshTokenEnc: encryptSecret(tokens.refresh_token, key),
          expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
          scopes: tokens.scope ?? loadConfig().XERO_SCOPES,
          connectedById: saved.userId,
        },
      }),
    ]);
    await this.audit.record({ actorId: saved.userId, action: 'xero.connected', entityType: 'XeroConnection', metadata: { tenantName: org.tenantName } });
    return { tenantName: org.tenantName };
  }

  async disconnect(userId: string): Promise<void> {
    const conn = await this.prisma.xeroConnection.findFirst();
    if (!conn) return;
    try {
      const refreshToken = decryptSecret(conn.refreshTokenEnc, loadConfig().encryptionKey);
      await fetch(`${loadConfig().XERO_IDENTITY_URL}/connect/revocation`, {
        method: 'POST',
        headers: { Authorization: this.basicAuth(), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: refreshToken }),
      });
    } catch (e) {
      this.logger.warn(`Xero revocation failed: ${(e as Error).message}`);
    }
    await this.prisma.xeroConnection.deleteMany();
    await this.audit.record({ actorId: userId, action: 'xero.disconnected', entityType: 'XeroConnection', metadata: { tenantName: conn.tenantName } });
  }

  private async tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
    let res: Response;
    try {
      res = await fetch(`${loadConfig().XERO_IDENTITY_URL}/connect/token`, {
        method: 'POST',
        headers: { Authorization: this.basicAuth(), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params),
      });
    } catch {
      throw new BadGatewayException("Couldn't reach Xero. Please try again in a minute.");
    }
    if (!res.ok) {
      this.logger.warn(`Xero token request failed: ${res.status} ${await res.text()}`);
      throw new BadGatewayException('Xero refused the connection. Please connect to Xero again.');
    }
    return (await res.json()) as TokenResponse;
  }

  /** Returns a working access key, refreshing it if it is about to expire. */
  private async accessToken(): Promise<{ token: string; tenantId: string }> {
    const conn = await this.prisma.xeroConnection.findFirst();
    if (!conn) throw new BadRequestException('Xero is not connected yet');
    if (conn.expiresAt.getTime() - Date.now() > 120_000) {
      return { token: decryptSecret(conn.accessTokenEnc, loadConfig().encryptionKey), tenantId: conn.tenantId };
    }
    this.refreshing ??= (async () => {
      try {
        const key = loadConfig().encryptionKey;
        const tokens = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: decryptSecret(conn.refreshTokenEnc, key) });
        await this.prisma.xeroConnection.update({
          where: { id: conn.id },
          data: {
            accessTokenEnc: encryptSecret(tokens.access_token, key),
            refreshTokenEnc: encryptSecret(tokens.refresh_token, key),
            expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
          },
        });
        return tokens.access_token;
      } finally {
        this.refreshing = null;
      }
    })();
    return { token: await this.refreshing, tenantId: conn.tenantId };
  }

  private async request<T>(url: string, token: string, tenantId?: string): Promise<T> {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(tenantId ? { 'xero-tenant-id': tenantId } : {}) },
      });
    } catch {
      throw new BadGatewayException("Couldn't reach Xero. Please try again in a minute.");
    }
    if (res.status === 429) throw new ServiceUnavailableException('Xero is busy. Please wait a minute and try again.');
    if (res.status === 401 || res.status === 403) {
      throw new BadGatewayException("Xero didn't allow that. Check the app has Payroll access, or connect to Xero again.");
    }
    if (!res.ok) {
      this.logger.warn(`Xero request failed: ${url} ${res.status}`);
      throw new BadGatewayException(`Xero returned an error (${res.status}). Please try again.`);
    }
    return (await res.json()) as T;
  }

  /** Every employee in Xero Payroll AU, 100 per page. */
  async payrollEmployees(): Promise<Record<string, unknown>[]> {
    const { token, tenantId } = await this.accessToken();
    const all: Record<string, unknown>[] = [];
    for (let page = 1; page <= 50; page++) {
      const data = await this.request<{ Employees?: Record<string, unknown>[] }>(
        `${loadConfig().XERO_API_URL}/payroll.xro/1.0/Employees?page=${page}`,
        token,
        tenantId,
      );
      const batch = data.Employees ?? [];
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return all;
  }

  /** A read from Xero Payroll AU, e.g. "PayItems". */
  async payrollGet<T>(path: string): Promise<T> {
    const { token, tenantId } = await this.accessToken();
    return this.request<T>(`${loadConfig().XERO_API_URL}/payroll.xro/1.0/${path}`, token, tenantId);
  }

  /**
   * A write to Xero Payroll AU. Returns Xero's answer rather than throwing on a refusal,
   * so one person's problem doesn't stop everyone else's hours being sent.
   */
  async payrollPost(path: string, body: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
    const { token, tenantId } = await this.accessToken();
    let res: Response;
    try {
      res = await fetch(`${loadConfig().XERO_API_URL}/payroll.xro/1.0/${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', 'xero-tenant-id': tenantId },
        body: JSON.stringify(body),
      });
    } catch {
      throw new BadGatewayException("Couldn't reach Xero. Please try again in a minute.");
    }
    if (res.status === 429) throw new ServiceUnavailableException('Xero is busy. Please wait a minute and try again.');
    if (res.status === 401 || res.status === 403) {
      throw new BadGatewayException("Xero didn't allow that. Check the app has Payroll timesheet access, or connect to Xero again.");
    }
    const text = await res.text();
    let data: Record<string, unknown> | null = null;
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  }
}
