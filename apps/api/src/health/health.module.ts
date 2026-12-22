import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { RedisModule } from "../redis/redis.module";
import { StorageModule } from "../storage/storage.module";
import { HealthController } from "./health.controller";

@Module({ imports: [PrismaModule, RedisModule, StorageModule], controllers: [HealthController] })
export class HealthModule {}
