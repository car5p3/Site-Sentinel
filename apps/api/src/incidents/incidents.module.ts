import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { StorageModule } from "../storage/storage.module";
import { IncidentsController } from "./incidents.controller";
import { IncidentsService } from "./incidents.service";

@Module({ imports: [PrismaModule, StorageModule], controllers: [IncidentsController], providers: [IncidentsService] })
export class IncidentsModule {}
