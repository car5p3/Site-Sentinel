import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { CertificatesController } from "./certificates.controller";
import { CertificatesService } from "./certificates.service";
import { CertificateQueueService } from "./certificate-queue.service";
import { OutboundUrlSecurityService } from "../security/outbound-url-security.service";
import { SecurityModule } from "../security/security.module";

@Module({ imports: [PrismaModule, SecurityModule], controllers: [CertificatesController], providers: [CertificatesService, CertificateQueueService, OutboundUrlSecurityService] })
export class CertificatesModule {}
