import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import type { EmailStatus } from '@enviro/shared';
import { loadConfig } from '../config';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

/**
 * Sends email through any SMTP service (Microsoft 365, Amazon SES and so on), set in the server settings.
 * Never throws: it reports whether each email went, so the caller can record it and tell the manager.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');
  private transport: Transporter | null = null;
  /** Tests only: emails "sent" while MAIL_TRANSPORT=test. */
  readonly outbox: OutgoingEmail[] = [];

  get configured(): boolean {
    const c = loadConfig();
    return Boolean(c.SMTP_HOST && c.MAIL_FROM);
  }

  private getTransport(): Transporter {
    if (!this.transport) {
      const c = loadConfig();
      this.transport = nodemailer.createTransport({
        host: c.SMTP_HOST,
        port: c.SMTP_PORT,
        secure: c.SMTP_SECURE,
        requireTLS: !c.SMTP_SECURE,
        auth: c.SMTP_USER ? { user: c.SMTP_USER, pass: c.SMTP_PASS } : undefined,
      });
    }
    return this.transport;
  }

  async send(email: OutgoingEmail): Promise<{ status: EmailStatus; error: string | null }> {
    if (!this.configured) return { status: 'NOT_SET_UP', error: null };
    const c = loadConfig();
    try {
      if (c.MAIL_TRANSPORT === 'test') {
        if (email.to.endsWith('@bounce.test')) throw new Error('Mailbox unavailable');
        this.outbox.push(email);
      } else {
        await this.getTransport().sendMail({ from: c.MAIL_FROM, ...email });
      }
      return { status: 'SENT', error: null };
    } catch (e) {
      const error = e instanceof Error ? e.message.slice(0, 500) : 'Unknown error';
      this.logger.warn(`Email to ${email.to} failed: ${error}`);
      return { status: 'FAILED', error };
    }
  }
}
