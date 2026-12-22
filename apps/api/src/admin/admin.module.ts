import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { RolesGuard } from "../auth/roles.guard";
import { AdminController } from "./admin.controller";

@Module({ imports: [PrismaModule], controllers: [AdminController], providers: [RolesGuard] })
export class AdminModule {}
