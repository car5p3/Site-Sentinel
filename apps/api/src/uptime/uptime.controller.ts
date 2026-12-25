import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBadRequestResponse, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { UptimeService } from "./uptime.service";
import { UptimeListQueryDto } from "./dto/uptime.dto";

@ApiTags("uptime")
@ApiCookieAuth("site-session")
@Controller()
export class UptimeController {
  constructor(private readonly uptime: UptimeService) {}

  @Get("uptime")
  @ApiOperation({ summary: "List authorized website pages and their latest HTTP availability check" })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: UptimeListQueryDto) {
    return this.uptime.list(user, query);
  }

  @Get("websites/:websiteId/pages/:pageId/uptime")
  @ApiOperation({ summary: "Read HTTP check history, outages and uptime statistics for an authorized page" })
  @ApiNotFoundResponse({ description: "The page is not accessible in the current user's workspace." })
  pageStats(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Param("pageId", new ParseUUIDPipe({ version: "4" })) pageId: string,
  ) {
    return this.uptime.pageStats(user, websiteId, pageId);
  }

  @Post("websites/:websiteId/pages/:pageId/uptime-checks")
  @HttpCode(202)
  @ApiOperation({ summary: "Queue a manual lightweight HTTP uptime and keyword check" })
  @ApiAcceptedResponse({ description: "The check was queued and its monitoring job identifier was returned." })
  @ApiBadRequestResponse({ description: "The registered URL failed outbound or authorized-scope validation." })
  @ApiConflictResponse({ description: "The page is paused, unconfigured or already has a queued check." })
  @ApiForbiddenResponse({ description: "A viewer cannot run checks or website authorization is missing." })
  @ApiNotFoundResponse({ description: "The page is not accessible in the current user's workspace." })
  @ApiServiceUnavailableResponse({ description: "The uptime queue is unavailable." })
  run(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Param("pageId", new ParseUUIDPipe({ version: "4" })) pageId: string,
  ) {
    return this.uptime.run(user, websiteId, pageId);
  }
}
