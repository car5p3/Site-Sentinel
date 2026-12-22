import { Controller, Get, Param, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiForbiddenResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { PrismaService } from "@sitesentinel/database";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { WorkspaceMembershipGuard } from "./workspace-membership.guard";

@ApiTags("workspaces")
@ApiCookieAuth("site-session")
@Controller("workspaces")
export class WorkspacesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: "List only workspaces the current user belongs to" })
  async list(@CurrentUser() user: AuthenticatedUser) {
    const memberships = await this.prisma.workspaceMembership.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "asc" },
      select: { role: true, workspace: { select: { id: true, name: true, slug: true } } },
    });
    return { workspaces: memberships.map(({ workspace, role }) => ({ ...workspace, role })) };
  }

  @Get(":workspaceId")
  @UseGuards(WorkspaceMembershipGuard)
  @ApiOperation({ summary: "Get a workspace after checking the current user's membership" })
  @ApiForbiddenResponse({ description: "The authenticated user is not a member of this workspace." })
  async get(@Param("workspaceId") workspaceId: string) {
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { id: true, name: true, slug: true, createdAt: true },
    });
    return { workspace };
  }
}
