import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { MonitoringJobsController } from "./monitoring-jobs.controller";
import { MonitoringJobsService } from "./monitoring-jobs.service";

@Module({ imports: [PrismaModule], controllers: [MonitoringJobsController], providers: [MonitoringJobsService], exports: [MonitoringJobsService] })
export class MonitoringJobsModule {}
