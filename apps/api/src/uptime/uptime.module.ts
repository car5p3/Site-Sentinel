import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { OutboundUrlSecurityService } from "../security/outbound-url-security.service";
import { UptimeController } from "./uptime.controller";
import { UptimeQueueService } from "./uptime-queue.service";
import { UptimeService } from "./uptime.service";
import { SecurityModule } from "../security/security.module";

@Module({
  imports: [PrismaModule, SecurityModule],
  controllers: [UptimeController],
  providers: [UptimeService, UptimeQueueService, OutboundUrlSecurityService],
})
export class UptimeModule {}
