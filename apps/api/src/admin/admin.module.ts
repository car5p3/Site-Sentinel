import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { RedisModule } from "../redis/redis.module";
import { MonitoringJobsModule } from "../monitoring-jobs/monitoring-jobs.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { RolesGuard } from "../auth/roles.guard";
import { AdminController } from "./admin.controller";
import { AdminService } from "./admin.service";

@Module({ imports: [PrismaModule, RedisModule, MonitoringJobsModule, NotificationsModule], controllers: [AdminController], providers: [AdminService, RolesGuard] })
export class AdminModule {}
