import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { AnalyticsController } from "./analytics.controller";
import { AnalyticsService } from "./analytics.service";

@Module({ imports: [PrismaModule], controllers: [AnalyticsController], providers: [AnalyticsService] })
export class AnalyticsModule {}
