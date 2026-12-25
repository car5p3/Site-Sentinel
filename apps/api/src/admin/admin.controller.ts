import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { ApiCookieAuth, ApiForbiddenResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { UserRole } from "@sitesentinel/database";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Roles } from "../auth/decorators/roles.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { RolesGuard } from "../auth/roles.guard";
import { MonitoringJobsService } from "../monitoring-jobs/monitoring-jobs.service";
import { NotificationsService } from "../notifications/notifications.service";
import { AdminAuditQueryDto, AdminListQueryDto, AdminUserLimitsDto, AdminUserRoleDto, AdminUserStatusDto, AdminWebsiteLimitsDto, AdminWebsiteStatusDto } from "./admin.dto";
import { AdminService } from "./admin.service";

@ApiTags("administration")
@ApiCookieAuth("site-session")
@ApiForbiddenResponse({ description: "The authenticated user is not an administrator." })
@Roles(UserRole.ADMIN)
@UseGuards(RolesGuard)
@Controller("admin")
export class AdminController {
  constructor(private readonly admin: AdminService, private readonly monitoringJobs: MonitoringJobsService, private readonly notifications: NotificationsService) {}

  @Get("dashboard")
  @ApiOperation({ summary: "Get administrative platform, queue, storage and dependency summaries" })
  dashboard() { return this.admin.dashboard(); }

  @Get("users")
  @ApiOperation({ summary: "Search and paginate users with account statistics and configured monitoring limits" })
  users(@Query() query: AdminListQueryDto) { return this.admin.users(query); }

  @Patch("users/:userId/status")
  @ApiOperation({ summary: "Suspend or reactivate a user; suspension revokes active sessions" })
  setUserStatus(@CurrentUser() actor: AuthenticatedUser, @Param("userId", new ParseUUIDPipe({ version: "4" })) userId: string, @Body() body: AdminUserStatusDto) {
    return this.admin.setUserStatus(actor, userId, body.suspended);
  }

  @Patch("users/:userId/role")
  @ApiOperation({ summary: "Change a user role while protecting the final active administrator" })
  setUserRole(@CurrentUser() actor: AuthenticatedUser, @Param("userId", new ParseUUIDPipe({ version: "4" })) userId: string, @Body() body: AdminUserRoleDto) {
    return this.admin.setUserRole(actor, userId, body.role);
  }

  @Patch("users/:userId/limits")
  @ApiOperation({ summary: "Configure enforced website, page and active monitoring schedule limits for a user" })
  setUserLimits(@CurrentUser() actor: AuthenticatedUser, @Param("userId", new ParseUUIDPipe({ version: "4" })) userId: string, @Body() body: AdminUserLimitsDto) {
    return this.admin.setUserLimits(actor, userId, body);
  }

  @Post("users/:userId/revoke-sessions")
  @ApiOperation({ summary: "Revoke all active sessions belonging to a user" })
  revokeSessions(@CurrentUser() actor: AuthenticatedUser, @Param("userId", new ParseUUIDPipe({ version: "4" })) userId: string) {
    return this.admin.revokeSessions(actor, userId);
  }

  @Get("websites")
  @ApiOperation({ summary: "Search registered website metadata and monitoring resource usage" })
  websites(@Query() query: AdminListQueryDto) { return this.admin.websites(query); }

  @Patch("websites/:websiteId/status")
  @ApiOperation({ summary: "Suspend or resume monitoring for a registered website" })
  setWebsiteStatus(@CurrentUser() actor: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string, @Body() body: AdminWebsiteStatusDto) {
    return this.admin.setWebsiteStatus(actor, websiteId, body.suspended);
  }

  @Patch("websites/:websiteId/limits")
  @ApiOperation({ summary: "Configure a registered website screenshot storage limit" })
  setWebsiteLimits(@CurrentUser() actor: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string, @Body() body: AdminWebsiteLimitsDto) {
    return this.admin.setWebsiteLimits(actor, websiteId, body.storageQuotaBytes);
  }

  @Get("jobs/failed")
  @ApiOperation({ summary: "Review paginated failed monitoring jobs eligible for safe manual retry" })
  failedJobs(@Query() query: AdminListQueryDto) { return this.admin.failedJobs(query); }

  @Post("jobs/:jobId/retry")
  @ApiOperation({ summary: "Retry an eligible failed monitoring job through the validated monitoring service" })
  retryJob(@CurrentUser() actor: AuthenticatedUser, @Param("jobId", new ParseUUIDPipe({ version: "4" })) jobId: string) {
    return this.admin.retryJob(actor, jobId, this.monitoringJobs);
  }

  @Get("notification-deliveries/failed")
  @ApiOperation({ summary: "Review paginated failed notification deliveries without returning provider secrets or message bodies" })
  failedNotificationDeliveries(@Query() query: AdminListQueryDto) { return this.admin.failedNotificationDeliveries(query); }

  @Post("notification-deliveries/:deliveryId/retry")
  @ApiOperation({ summary: "Retry a failed notification after validating the current channel configuration" })
  retryNotificationDelivery(@CurrentUser() actor: AuthenticatedUser, @Param("deliveryId", new ParseUUIDPipe({ version: "4" })) deliveryId: string) {
    return this.admin.retryNotificationDelivery(actor, deliveryId, this.notifications);
  }

  @Get("audit-logs")
  @ApiOperation({ summary: "Search and paginate redacted administrative and monitoring audit records" })
  auditLogs(@Query() query: AdminAuditQueryDto) { return this.admin.auditLogs(query); }
}
