import { Module } from "@nestjs/common";
import { PrismaModule } from "@sitesentinel/database";
import { WorkspacesController } from "./workspaces.controller";
import { WorkspaceMembershipGuard } from "./workspace-membership.guard";

@Module({ imports: [PrismaModule], controllers: [WorkspacesController], providers: [WorkspaceMembershipGuard] })
export class WorkspacesModule {}
