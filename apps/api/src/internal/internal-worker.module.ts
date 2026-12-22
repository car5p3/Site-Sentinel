import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { OutboundUrlSecurityService } from "../security/outbound-url-security.service";
import { StorageModule } from "../storage/storage.module";
import { WorkerCapturesController } from "./worker-captures.controller";
import { WorkerInternalGuard } from "./worker-internal.guard";

@Module({ imports: [PrismaModule, StorageModule], controllers: [WorkerCapturesController], providers: [WorkerInternalGuard, OutboundUrlSecurityService] })
export class InternalWorkerModule {}
