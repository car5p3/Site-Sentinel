import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import nodemailer, { type Transporter } from "nodemailer";

@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly from: { name: string; address: string };
  private readonly webOrigin: string;

  constructor(config: ConfigService) {
    const user = config.get<string>("SMTP_USER", "");
    const password = config.get<string>("SMTP_PASSWORD", "");
    const secure = config.get<boolean>("SMTP_SECURE", false);
    const production = config.get<string>("NODE_ENV") === "production";
    this.transporter = nodemailer.createTransport({
      host: config.getOrThrow<string>("SMTP_HOST"),
      port: config.getOrThrow<number>("SMTP_PORT"),
      secure,
      requireTLS: production && !secure,
      ...(user && password ? { auth: { user, pass: password } } : {}),
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10000,
    });
    this.from = {
      name: config.get<string>("SMTP_FROM_NAME", "SiteSentinel"),
      address: config.getOrThrow<string>("SMTP_FROM_EMAIL"),
    };
    this.webOrigin = new URL(config.getOrThrow<string>("WEB_ORIGIN")).origin;
  }

  async sendPasswordReset(email: string, displayName: string, token: string): Promise<void> {
    const resetUrl = new URL("/reset-password", this.webOrigin);
    resetUrl.searchParams.set("token", token);
    await this.transporter.sendMail({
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

  async onModuleDestroy(): Promise<void> {
    this.transporter.close();
  }

  logResetDeliveryFailure(error: unknown): void {
    this.logger.error(`Password reset email delivery failed: ${error instanceof Error ? error.name : "unknown error"}`);
  }
}
