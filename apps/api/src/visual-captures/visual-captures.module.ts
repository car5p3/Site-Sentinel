import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { OutboundUrlSecurityService } from "../security/outbound-url-security.service";
import { VisualCaptureQueueService } from "./visual-capture-queue.service";
import { VisualCapturesController } from "./visual-captures.controller";
import { VisualCapturesService } from "./visual-captures.service";
import { SecurityModule } from "../security/security.module";

@Module({
  imports: [PrismaModule, SecurityModule],
  controllers: [VisualCapturesController],
  providers: [VisualCapturesService, VisualCaptureQueueService, OutboundUrlSecurityService],
})
export class VisualCapturesModule {}
