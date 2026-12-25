import { Controller, Get, Param, ParseUUIDPipe, Query } from "@nestjs/common";
import { ApiCookieAuth, ApiNotFoundResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { AnalyticsRangeQueryDto, WebsiteOverviewQueryDto } from "./analytics.dto";
import { AnalyticsService } from "./analytics.service";

@ApiTags("analytics")
@ApiCookieAuth("site-session")
@Controller("analytics")
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get("dashboard")
  @ApiOperation({ summary: "Read database-backed workspace summary, monitoring charts and recent activity" })
  dashboard(@CurrentUser() user: AuthenticatedUser, @Query() query: AnalyticsRangeQueryDto) {
    return this.analytics.dashboard(user, query.range);
  }

  @Get("websites")
  @ApiOperation({ summary: "Search, filter, sort and paginate website monitoring overview rows" })
  websites(@CurrentUser() user: AuthenticatedUser, @Query() query: WebsiteOverviewQueryDto) {
    return this.analytics.websites(user, query);
  }

  @Get("websites/:websiteId")
  @ApiOperation({ summary: "Read monitoring analytics for one website in an accessible workspace" })
  @ApiNotFoundResponse({ description: "The website is not accessible in the current user's workspace." })
  website(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string, @Query() query: AnalyticsRangeQueryDto) {
    return this.analytics.website(user, websiteId, query.range);
  }
}
