import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { PrismaService } from "@sitesentinel/database";
import type { AuthenticatedRequest } from "../auth/auth.types";

@Injectable()
export class WorkspaceMembershipGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const routeValue = request.params.workspaceId;
    const workspaceId = typeof routeValue === "string" ? routeValue : undefined;
    if (!request.authUser || !workspaceId) throw new ForbiddenException("You do not have access to this workspace.");
    const membership = await this.prisma.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: request.authUser.id } },
      select: { workspaceId: true },
    });
    if (!membership) throw new ForbiddenException("You do not have access to this workspace.");
    return true;
  }
}
