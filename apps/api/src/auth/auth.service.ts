import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { UserRole, type User, type UserRole as UserRoleType } from "@sitesentinel/database";
import type { Request } from "express";
import { MailService } from "../mail/mail.service";
import { PrismaService } from "@sitesentinel/database";
import { PASSWORD_RESET_LIFETIME_MS, SESSION_IDLE_LIFETIME_MS, SESSION_LIFETIME_MS } from "./auth.constants";
import { AuthRateLimitService } from "./auth-rate-limit.service";
import {
  createOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  initialWorkspaceSlug,
  isStrongPassword,
  normalizeEmail,
  passwordRequirementsMessage,
  verifyPassword,
} from "./auth.security";
import type { RegisterDto } from "./dto/register.dto";
import type { LoginDto } from "./dto/login.dto";
import type { ForgotPasswordDto } from "./dto/forgot-password.dto";
import type { ResetPasswordDto } from "./dto/reset-password.dto";
import type { AuthenticatedUser, ValidatedSession } from "./auth.types";

interface CreatedSession {
  token: string;
  expiresAt: Date;
}

export interface AuthenticatedResult {
  user: AuthenticatedUser;
  session: CreatedSession;
}

@Injectable()
export class AuthService {
  private readonly webOrigin: string;
  private readonly sessionSecret: string;
  private readonly dummyPasswordHash: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rateLimit: AuthRateLimitService,
    private readonly mail: MailService,
    config: ConfigService,
  ) {
    this.webOrigin = new URL(config.getOrThrow<string>("WEB_ORIGIN")).origin;
    this.sessionSecret = config.getOrThrow<string>("SESSION_SECRET");
    this.dummyPasswordHash = hashPassword(createOpaqueToken());
  }

  async register(dto: RegisterDto, request: Request): Promise<AuthenticatedResult> {
    if (dto.password !== dto.confirmPassword) throw new BadRequestException("Passwords do not match.");
    if (!dto.termsAccepted) throw new BadRequestException("You must accept the terms to create an account.");
    if (!isStrongPassword(dto.password)) throw new BadRequestException(passwordRequirementsMessage());

    const email = normalizeEmail(dto.email);
    const now = new Date();
    const passwordHash = await hashPassword(dto.password);
    const token = createOpaqueToken();
    const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);

    try {
      const result = await this.prisma.$transaction(async (transaction) => {
        const createdUser = await transaction.user.create({
          data: {
            email,
            displayName: dto.displayName.trim(),
            passwordHash,
            role: UserRole.USER,
            termsAcceptedAt: now,
          },
        });
        const workspace = await transaction.workspace.create({
          data: {
            name: `${createdUser.displayName}'s workspace`.slice(0, 160),
            slug: initialWorkspaceSlug(),
          },
        });
        await transaction.workspaceMembership.create({
          data: { userId: createdUser.id, workspaceId: workspace.id, role: "OWNER" },
        });
        await transaction.session.create({
          data: {
            userId: createdUser.id,
            tokenHash: hashOpaqueToken(token, this.sessionSecret),
            expiresAt,
            lastSeenAt: now,
            ipAddress: this.requestIp(request),
            userAgent: this.userAgent(request),
          },
        });
        await transaction.auditLog.create({ data: { actorId: createdUser.id, action: "AUTH_REGISTERED", targetType: "User", targetId: createdUser.id, ipAddress: this.requestIp(request), userAgent: this.userAgent(request) ?? null } });
        return { user: createdUser, workspaceId: workspace.id };
      });

      return { user: this.publicUser(result.user), session: { token, expiresAt } };
    } catch (error) {
      if (this.isUniqueConstraintError(error)) throw new ConflictException("An account with this email already exists.");
      throw error;
    }
  }

  async login(dto: LoginDto, request: Request): Promise<AuthenticatedResult> {
    const email = normalizeEmail(dto.email);
    await this.rateLimit.assertLoginAllowed(this.requestIp(request), email);
    const user = await this.prisma.user.findUnique({ where: { email } });
    const passwordHash = user?.passwordHash ?? (await this.dummyPasswordHash);
    let validPassword = false;
    try {
      validPassword = await verifyPassword(passwordHash, dto.password);
    } catch {
      validPassword = false;
    }

    if (!user || !user.passwordHash || user.disabledAt || !validPassword) {
      await this.prisma.auditLog.create({ data: {
        action: "AUTH_LOGIN_FAILED",
        targetType: "Authentication",
        targetId: user?.id ?? null,
        ipAddress: this.requestIp(request),
        userAgent: this.userAgent(request) ?? null,
      } });
      throw new UnauthorizedException("Email or password is incorrect.");
    }

    await this.rateLimit.clearAccountLoginAttempts(email);
    const token = createOpaqueToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);
    await this.prisma.$transaction(async (tx) => {
      await tx.session.create({
        data: {
          userId: user.id,
          tokenHash: hashOpaqueToken(token, this.sessionSecret),
          expiresAt,
          lastSeenAt: now,
          ipAddress: this.requestIp(request),
          userAgent: this.userAgent(request),
        },
      });
      await tx.auditLog.create({ data: { actorId: user.id, action: "AUTH_LOGIN_SUCCEEDED", targetType: "User", targetId: user.id, ipAddress: this.requestIp(request), userAgent: this.userAgent(request) ?? null } });
    });
    return { user: this.publicUser(user), session: { token, expiresAt } };
  }

  async validateSession(token: string): Promise<ValidatedSession | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashOpaqueToken(token, this.sessionSecret) },
      include: { user: true },
    });
    const now = new Date();
    if (!session || session.revokedAt || session.expiresAt <= now || session.user.disabledAt) return null;

    if (!session.lastSeenAt || now.getTime() - session.lastSeenAt.getTime() > SESSION_IDLE_LIFETIME_MS) {
      await this.prisma.session.updateMany({ where: { id: session.id, revokedAt: null }, data: { revokedAt: now } });
      await this.prisma.auditLog.create({ data: { actorId: session.userId, action: "AUTH_SESSION_IDLE_EXPIRED", targetType: "Session", targetId: session.id } });
      return null;
    }

    if (!session.lastSeenAt || now.getTime() - session.lastSeenAt.getTime() > 5 * 60 * 1000) {
      await this.prisma.session.updateMany({
        where: { id: session.id, revokedAt: null, expiresAt: { gt: now } },
        data: { lastSeenAt: now },
      });
    }
    return { sessionId: session.id, user: this.publicUser(session.user) };
  }

  async logout(userId: string, sessionId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.session.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: userId, action: "AUTH_LOGOUT", targetType: "Session", targetId: sessionId, details: { revoked: updated.count === 1 } } });
    });
  }

  async logoutAll(userId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { actorId: userId, action: "AUTH_LOGOUT_ALL", targetType: "User", targetId: userId, details: { revokedSessions: updated.count } } });
    });
  }

  async requestPasswordReset(dto: ForgotPasswordDto, request: Request): Promise<void> {
    const email = normalizeEmail(dto.email);
    await this.rateLimit.assertPasswordResetAllowed(this.requestIp(request), email);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.disabledAt || !user.passwordHash) return;

    const token = createOpaqueToken();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordResetTokenHash: hashOpaqueToken(token, this.sessionSecret),
        passwordResetExpiresAt: new Date(Date.now() + PASSWORD_RESET_LIFETIME_MS),
      },
    });

    try {
      await this.mail.sendPasswordReset(user.email, user.displayName, token);
    } catch (error) {
      this.mail.logResetDeliveryFailure(error);
    }
  }

  async resetPassword(dto: ResetPasswordDto, request: Request): Promise<void> {
    if (dto.newPassword !== dto.confirmPassword) throw new BadRequestException("Passwords do not match.");
    if (!isStrongPassword(dto.newPassword)) throw new BadRequestException(passwordRequirementsMessage());
    const tokenHash = hashOpaqueToken(dto.token, this.sessionSecret);
    await this.rateLimit.assertTokenResetAllowed(this.requestIp(request), tokenHash);

    const newPasswordHash = await hashPassword(dto.newPassword);
    const now = new Date();
    await this.prisma.$transaction(async (transaction) => {
      const user = await transaction.user.findUnique({
        where: { passwordResetTokenHash: tokenHash },
        select: { id: true },
      });
      if (!user) throw new BadRequestException("This password reset link is invalid or expired.");
      const changed = await transaction.user.updateMany({
        where: {
          id: user.id,
          passwordResetTokenHash: tokenHash,
          passwordResetExpiresAt: { gt: now },
          disabledAt: null,
        },
        data: {
          passwordHash: newPasswordHash,
          passwordResetTokenHash: null,
          passwordResetExpiresAt: null,
        },
      });
      if (changed.count !== 1) throw new BadRequestException("This password reset link is invalid or expired.");
      await transaction.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await transaction.auditLog.create({ data: { actorId: user.id, action: "AUTH_PASSWORD_RESET_SUCCEEDED", targetType: "User", targetId: user.id } });
    });
  }

  publicUser(user: Pick<User, "id" | "email" | "displayName" | "role" | "createdAt">): AuthenticatedUser {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role as UserRoleType,
      createdAt: user.createdAt.toISOString(),
    };
  }

  getWebOrigin(): string {
    return this.webOrigin;
  }

  private requestIp(request: Request): string {
    return request.ip || request.socket.remoteAddress || "unknown";
  }

  private userAgent(request: Request): string | undefined {
    const value = request.get("user-agent");
    return value ? value.slice(0, 512) : undefined;
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
  }
}
