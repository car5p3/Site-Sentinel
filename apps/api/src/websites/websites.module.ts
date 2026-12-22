import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { OutboundUrlSecurityService } from "../security/outbound-url-security.service";
import { StorageModule } from "../storage/storage.module";
import { ViewportsController, WebsitesController } from "./websites.controller";
import { WebsitesService } from "./websites.service";

@Module({
  imports: [PrismaModule, StorageModule],
  controllers: [WebsitesController, ViewportsController],
  providers: [WebsitesService, OutboundUrlSecurityService],
})
export class WebsitesModule {}
