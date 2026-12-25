import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { isIP } from "node:net";
import nodemailer, { type SendMailOptions } from "nodemailer";
import { validatePublicHttpUrl, type ValidatedUrlTarget } from "@sitesentinel/monitoring";

export interface SmtpDestination {
  address: string;
  servername?: string;
}

type PublicTargetValidator = (url: string) => Promise<ValidatedUrlTarget>;

export async function resolveSmtpDestination(
  rawHost: string,
  port: number,
  production: boolean,
  validate: PublicTargetValidator = validatePublicHttpUrl,
): Promise<SmtpDestination> {
  if (!rawHost || rawHost !== rawHost.trim() || rawHost.length > 253 || /[\s/@?#\\]/.test(rawHost)) {
    throw new Error("The SMTP destination is invalid.");
  }
  const host = rawHost.toLowerCase().replace(/\.$/, "");
  const family = isIP(host);
  const localMailpit = !production && port === 1025 && ["localhost", "127.0.0.1", "::1"].includes(host);
  if (localMailpit) return { address: host === "localhost" ? "127.0.0.1" : host };
  if (![25, 465, 587].includes(port)) throw new Error("The SMTP port is not allowed.");

  const target = await validate(family === 6 ? `https://[${host}]/` : `https://${host}/`);
  const address = target.addresses[0]?.address;
  if (!address) throw new Error("The SMTP destination did not resolve to a public address.");
  return { address, ...(family === 0 ? { servername: target.hostname } : {}) };
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly from: { name: string; address: string };
  private readonly webOrigin: string;
  private readonly smtpHost: string;
  private readonly smtpPort: number;
  private readonly smtpSecure: boolean;
  private readonly production: boolean;
  private readonly smtpUser: string;
  private readonly smtpPassword: string;

  constructor(config: ConfigService) {
    this.smtpHost = config.getOrThrow<string>("SMTP_HOST");
    this.smtpPort = config.getOrThrow<number>("SMTP_PORT");
    this.smtpSecure = config.get<boolean>("SMTP_SECURE", false);
    this.production = config.get<string>("NODE_ENV") === "production";
    this.smtpUser = config.get<string>("SMTP_USER", "");
    this.smtpPassword = config.get<string>("SMTP_PASSWORD", "");
    this.from = {
      name: config.get<string>("SMTP_FROM_NAME", "SiteSentinel"),
      address: config.getOrThrow<string>("SMTP_FROM_EMAIL"),
    };
    this.webOrigin = new URL(config.getOrThrow<string>("WEB_ORIGIN")).origin;
  }

  async sendPasswordReset(email: string, displayName: string, token: string): Promise<void> {
    const resetUrl = new URL("/reset-password", this.webOrigin);
    resetUrl.searchParams.set("token", token);
    await this.sendMail({
      from: this.from,
      to: email,
      subject: "Reset your SiteSentinel password",
      text: [
        `Hello ${displayName},`,
        "",
        "We received a request to reset your SiteSentinel password.",
        `Use this single-use link within one hour: ${resetUrl.toString()}`,
        "",
        "If you did not request this, you can ignore this email.",
      ].join("\n"),
    });
  }

  async sendEmailChangeVerification(email: string, displayName: string, token: string): Promise<void> {
    const verifyUrl = new URL("/verify-email", this.webOrigin);
    verifyUrl.searchParams.set("token", token);
    const safeName = escapeHtml(displayName);
    const safeUrl = escapeHtml(verifyUrl.toString());
    await this.sendMail({
      from: this.from,
      to: email,
      subject: "Verify your new SiteSentinel email address",
      text: [
        `Hello ${displayName},`,
        "",
        "A request was made to change the email address on your SiteSentinel account.",
        `Confirm this address within 30 minutes: ${verifyUrl.toString()}`,
        "",
        "If you did not request this change, you can ignore this message. Your current account email remains unchanged.",
      ].join("\n"),
      html: `<main style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:32px auto;color:#152333"><h1 style="font-size:22px">Verify your new email address</h1><p>Hello ${safeName},</p><p>A request was made to change the email address on your SiteSentinel account.</p><p><a href="${safeUrl}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#087e78;color:#fff;text-decoration:none">Confirm email address</a></p><p style="font-size:13px;color:#667587">This single-use link expires in 30 minutes. Your current email remains unchanged until you confirm.</p><p style="font-size:13px;color:#667587">If you did not request this change, you can ignore this message.</p></main>`,
    });
  }

  private async sendMail(message: SendMailOptions): Promise<void> {
    const destination = await resolveSmtpDestination(this.smtpHost, this.smtpPort, this.production);
    const transporter = nodemailer.createTransport({
      host: destination.address,
      port: this.smtpPort,
      secure: this.smtpSecure,
      requireTLS: this.production && !this.smtpSecure,
      ...(this.smtpUser && this.smtpPassword ? { auth: { user: this.smtpUser, pass: this.smtpPassword } } : {}),
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10000,
      tls: { rejectUnauthorized: true, ...(destination.servername ? { servername: destination.servername } : {}) },
    });
    try {
      await transporter.sendMail(message);
    } finally {
      transporter.close();
    }
  }

  logResetDeliveryFailure(error: unknown): void {
    this.logger.error(`Password reset email delivery failed: ${error instanceof Error ? error.name : "unknown error"}`);
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
}
