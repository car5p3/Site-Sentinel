import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { NotificationsController } from "./notifications.controller";
import { NotificationsQueueService } from "./notifications-queue.service";
import { NotificationsService } from "./notifications.service";
import { SecurityModule } from "../security/security.module";

@Module({ imports: [PrismaModule, SecurityModule], controllers: [NotificationsController], providers: [NotificationsService, NotificationsQueueService], exports: [NotificationsService] })
export class NotificationsModule {}
