import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaModule } from "@sitesentinel/database";
import { PrivateS3ObjectStorage } from "@sitesentinel/storage";
import { ScreenshotsController, WebsiteStorageController } from "./storage.controller";
import { PRIVATE_OBJECT_STORAGE } from "./storage.constants";
import { ScreenshotStorageService } from "./storage.service";
import { StorageRetentionService } from "./storage-retention.service";

@Module({
  imports: [PrismaModule],
  controllers: [ScreenshotsController, WebsiteStorageController],
  providers: [
    { provide: PRIVATE_OBJECT_STORAGE, inject: [ConfigService], useFactory: (config: ConfigService) => new PrivateS3ObjectStorage({
      S3_ENDPOINT: config.get<string>("S3_ENDPOINT"),
      S3_PRESIGNED_ENDPOINT: config.get<string>("S3_PRESIGNED_ENDPOINT"),
      S3_REGION: config.get<string>("S3_REGION"),
      S3_BUCKET: config.get<string>("S3_BUCKET"),
      S3_ACCESS_KEY_ID: config.get<string>("S3_ACCESS_KEY_ID"),
      S3_SECRET_ACCESS_KEY: config.get<string>("S3_SECRET_ACCESS_KEY"),
      S3_FORCE_PATH_STYLE: config.get<string>("S3_FORCE_PATH_STYLE"),
    }) },
    ScreenshotStorageService,
    StorageRetentionService,
  ],
  exports: [PRIVATE_OBJECT_STORAGE, ScreenshotStorageService, StorageRetentionService],
})
export class StorageModule {}
