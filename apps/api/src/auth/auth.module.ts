import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { PrismaModule } from "@sitesentinel/database";
import { MailModule } from "../mail/mail.module";
import { RedisModule } from "../redis/redis.module";
import { AuthController } from "./auth.controller";
import { AuthRateLimitService } from "./auth-rate-limit.service";
import { AuthOriginGuard } from "./auth-origin.guard";
import { AuthService } from "./auth.service";
import { SessionGuard } from "./session.guard";

@Module({
  imports: [PrismaModule, RedisModule, MailModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthRateLimitService,
    { provide: APP_GUARD, useClass: AuthOriginGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
  ],
  exports: [AuthService, AuthRateLimitService],
})
export class AuthModule {}
