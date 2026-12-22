import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request } from "express";

@Injectable()
export class AuthOriginGuard implements CanActivate {
  private readonly trustedOrigin: string;

  constructor(config: ConfigService) {
    this.trustedOrigin = new URL(config.getOrThrow<string>("WEB_ORIGIN")).origin;
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase())) return true;

    const origin = request.headers.origin;
    if (!origin || origin === "null") throw new ForbiddenException("A trusted request origin is required.");

    try {
      if (new URL(origin).origin !== this.trustedOrigin) throw new ForbiddenException("Request origin is not allowed.");
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw new ForbiddenException("Request origin is not allowed.");
    }
    return true;
  }
}
