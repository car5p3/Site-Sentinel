import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { StorageModule } from "../storage/storage.module";
import { VisualComparisonsController } from "./visual-comparisons.controller";
import { VisualComparisonsService } from "./visual-comparisons.service";

@Module({ imports: [PrismaModule, StorageModule], controllers: [VisualComparisonsController], providers: [VisualComparisonsService] })
export class VisualComparisonsModule {}
