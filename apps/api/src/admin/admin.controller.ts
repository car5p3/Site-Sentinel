import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiForbiddenResponse, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { UserRole, PrismaService } from "@sitesentinel/database";
import { Roles } from "../auth/decorators/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";

@ApiTags("administration")
@ApiCookieAuth("site-session")
@Roles(UserRole.ADMIN)
@UseGuards(RolesGuard)
@Controller("admin")
export class AdminController {
  constructor(private readonly prisma: PrismaService) {}

  @Get("users")
  @ApiOperation({ summary: "List users for administrators" })
  @ApiQuery({ name: "page", required: false, type: Number, description: "One-based result page." })
  @ApiQuery({ name: "pageSize", required: false, type: Number, description: "Maximum of 100 users per page." })
  @ApiForbiddenResponse({ description: "The authenticated user is not an administrator." })
  async users(@Query("page") pageValue?: string, @Query("pageSize") pageSizeValue?: string) {
    const page = Math.max(1, Number.parseInt(pageValue ?? "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(pageSizeValue ?? "25", 10) || 25));
    const [users, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { id: true, email: true, displayName: true, role: true, createdAt: true, disabledAt: true },
      }),
      this.prisma.user.count(),
    ]);
    return { users, page, pageSize, total };
  }
}
