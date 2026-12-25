import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { AuthModule } from "../auth/auth.module";
import { MailModule } from "../mail/mail.module";
import { StorageModule } from "../storage/storage.module";
import { SettingsController } from "./settings.controller";
import { SettingsService } from "./settings.service";

@Module({ imports: [PrismaModule, AuthModule, MailModule, StorageModule], controllers: [SettingsController], providers: [SettingsService] })
export class SettingsModule {}
