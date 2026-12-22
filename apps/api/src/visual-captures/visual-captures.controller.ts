import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBadRequestResponse, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { RunVisualCheckDto } from "./dto/run-visual-check.dto";
import { VisualCapturesService } from "./visual-captures.service";

@ApiTags("visual captures")
@ApiCookieAuth("site-session")
@Controller("websites/:websiteId/pages/:pageId/visual-checks")
export class VisualCapturesController {
  constructor(private readonly captures: VisualCapturesService) {}

  @Post()
  @HttpCode(202)
  @ApiOperation({ summary: "Queue an authorized manual Playwright screenshot capture" })
  @ApiAcceptedResponse({ description: "The capture was queued and its monitoring job identifier was returned." })
  @ApiBadRequestResponse({ description: "The page URL, authorization scope or viewport selection is invalid." })
  @ApiConflictResponse({ description: "The page is paused, unconfigured or already has a queued capture." })
  @ApiForbiddenResponse({ description: "A workspace viewer cannot run captures or website authorization is missing." })
  @ApiNotFoundResponse({ description: "The page is not accessible in the current user's workspace." })
  @ApiServiceUnavailableResponse({ description: "The reliable capture queue is unavailable." })
  run(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Param("pageId", new ParseUUIDPipe({ version: "4" })) pageId: string,
    @Body() input: RunVisualCheckDto,
  ) {
    return this.captures.run(user, websiteId, pageId, input);
  }

  @Get()
  @ApiOperation({ summary: "List recent visual capture jobs and safe screenshot metadata for an authorized page" })
  history(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Param("pageId", new ParseUUIDPipe({ version: "4" })) pageId: string,
  ) {
    return this.captures.history(user, websiteId, pageId);
  }
}
