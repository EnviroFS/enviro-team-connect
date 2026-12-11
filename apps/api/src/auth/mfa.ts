import { authenticator } from 'otplib';
import * as QRCode from 'qrcode';

authenticator.options = { window: 1, step: 30, digits: 6 };

export const MFA_ISSUER = 'Enviro Team Connect';

export function generateMfaSecret(): string {
  return authenticator.generateSecret(20);
}

export async function buildMfaSetup(email: string, secret: string) {
  const otpauthUrl = authenticator.keyuri(email, MFA_ISSUER, secret);
  const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 });
  return { otpauthUrl, qrDataUrl, secret };
}

/**
 * Checks a 6-digit code. Returns the time step it matched (so it can't be reused), or null.
 */
export function checkMfaCode(secret: string, code: string, now = Date.now()): number | null {
  const delta = authenticator.checkDelta(code, secret);
  if (delta === null) return null;
  return Math.floor(now / 1000 / 30) + delta;
}
