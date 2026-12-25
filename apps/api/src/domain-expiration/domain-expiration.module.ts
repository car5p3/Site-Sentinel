import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { DomainExpirationController } from "./domain-expiration.controller";
import { DomainQueueService } from "./domain-queue.service";
import { DomainExpirationService } from "./domain-expiration.service";
import { SecurityModule } from "../security/security.module";

@Module({ imports: [PrismaModule, SecurityModule], controllers: [DomainExpirationController], providers: [DomainExpirationService, DomainQueueService] })
export class DomainExpirationModule {}
