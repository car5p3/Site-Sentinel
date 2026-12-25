import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { BaselinesController } from "./baselines.controller";
import { BaselinesService } from "./baselines.service";

@Module({ imports: [PrismaModule], controllers: [BaselinesController], providers: [BaselinesService], exports: [BaselinesService] })
export class BaselinesModule {}
