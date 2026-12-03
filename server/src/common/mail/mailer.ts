import nodemailer from 'nodemailer';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Provider-agnostic email adapter. Business code depends only on this interface. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** Captures messages in memory. Used by the test suite. */
export class MemoryMailer implements Mailer {
  readonly outbox: MailMessage[] = [];
  async send(message: MailMessage) {
    this.outbox.push(message);
  }
}

/** Development fallback that logs the message instead of sending it. */
class ConsoleMailer implements Mailer {
  async send(message: MailMessage) {
    logger.info({ to: message.to, subject: message.subject, body: message.text }, 'Email (console transport)');
  }
}

class SmtpMailer implements Mailer {
  private readonly transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } } : {}),
  });

  async send(message: MailMessage) {
    await this.transport.sendMail({ from: env.MAIL_FROM, ...message });
  }
}

function createMailer(): Mailer {
  switch (env.MAIL_TRANSPORT) {
    case 'smtp':
      return new SmtpMailer();
    case 'memory':
      return new MemoryMailer();
    default:
      return new ConsoleMailer();
  }
}

export const mailer: Mailer = createMailer();
