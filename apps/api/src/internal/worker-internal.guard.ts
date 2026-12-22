import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { verifyInternalRequestSignature } from "@sitesentinel/monitoring";
import type { Request } from "express";

interface WorkerRequest extends Request { body: Buffer; }

@Injectable()
export class WorkerInternalGuard implements CanActivate {
  private readonly secret: string;
  private readonly usedNonces = new Map<string, number>();

  constructor(config: ConfigService) {
    this.secret = config.getOrThrow<string>("WORKER_INTERNAL_TOKEN");
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<WorkerRequest>();
    const timestamp = request.headers["x-sitesentinel-timestamp"];
    const nonce = request.headers["x-sitesentinel-nonce"];
    const signature = request.headers["x-sitesentinel-signature"];
    const metadata = request.headers["x-sitesentinel-capture-metadata"];
    const body = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const metadataText = typeof metadata === "string" ? metadata : "";
    const signedBody = Buffer.concat([Buffer.from(metadataText, "utf8"), Buffer.from("\n"), body]);
    const now = Date.now();
    if (typeof timestamp !== "string" || !/^\d{13}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 60_000
      || typeof nonce !== "string" || !/^[0-9a-f-]{36}$/i.test(nonce)
      || typeof signature !== "string"
      || !verifyInternalRequestSignature(this.secret, { method: request.method, path: request.path, timestamp, nonce, body: signedBody }, signature)) {
      throw new UnauthorizedException("The internal worker request is not authenticated.");
    }
    const previous = this.usedNonces.get(nonce);
    if (previous && previous > now) throw new UnauthorizedException("The internal worker request was already used.");
    this.usedNonces.set(nonce, now + 60_000);
    if (this.usedNonces.size > 10_000) for (const [key, expiresAt] of this.usedNonces) if (expiresAt <= now) this.usedNonces.delete(key);
    return true;
  }
}
