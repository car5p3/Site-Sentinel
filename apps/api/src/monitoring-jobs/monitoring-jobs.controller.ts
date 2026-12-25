import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiAcceptedResponse, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { MonitoringJobsQueryDto } from "./monitoring-jobs.dto";
import { MonitoringJobsService } from "./monitoring-jobs.service";

@ApiTags("monitoring history")
@ApiCookieAuth("site-session")
@Controller("monitoring-jobs")
export class MonitoringJobsController {
  constructor(private readonly jobs: MonitoringJobsService) {}

  @Get()
  @ApiOperation({ summary: "List monitoring job history in the signed-in user's workspaces" })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: MonitoringJobsQueryDto) { return this.jobs.list(user, query); }

  @Post(":jobId/retry")
  @HttpCode(202)
  @ApiOperation({ summary: "Create and queue an authorized retry for a failed monitoring job" })
  @ApiAcceptedResponse({ description: "A new idempotent retry job was queued." })
  @ApiForbiddenResponse({ description: "The user is a read-only workspace member." })
  @ApiNotFoundResponse({ description: "The job is not in an accessible workspace." })
  retry(@CurrentUser() user: AuthenticatedUser, @Param("jobId", new ParseUUIDPipe({ version: "4" })) jobId: string) { return this.jobs.retry(user, jobId); }
}
