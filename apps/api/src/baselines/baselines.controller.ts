import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiBadRequestResponse, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { BaselineListQueryDto, BaselineRejectionDto, BaselineReviewNoteDto } from "./dto/baseline.dto";
import { BaselinesService } from "./baselines.service";

@ApiTags("baselines")
@ApiCookieAuth("site-session")
@Controller("baselines")
export class BaselinesController {
  constructor(private readonly baselines: BaselinesService) {}

  @Get()
  @ApiOperation({ summary: "List versioned baselines across the current user's workspaces" })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: BaselineListQueryDto) { return this.baselines.list(user, query); }

  @Get(":baselineId/history")
  @ApiOperation({ summary: "List compatible baseline history for a page and viewport" })
  history(@CurrentUser() user: AuthenticatedUser, @Param("baselineId", new ParseUUIDPipe({ version: "4" })) baselineId: string) { return this.baselines.history(user, baselineId); }

  @Post(":baselineId/approve")
  @ApiOperation({ summary: "Approve a compatible pending screenshot as the active baseline" })
  @ApiConflictResponse({ description: "The candidate was reviewed already, capture settings changed or another approval won the race." })
  @ApiForbiddenResponse({ description: "The current user has read-only workspace access." })
  @ApiNotFoundResponse({ description: "The baseline candidate is not accessible." })
  approve(@CurrentUser() user: AuthenticatedUser, @Param("baselineId", new ParseUUIDPipe({ version: "4" })) baselineId: string, @Body() body: BaselineReviewNoteDto) {
    return this.baselines.approve(user, baselineId, body.note);
  }

  @Post(":baselineId/reject")
  @ApiOperation({ summary: "Reject a pending screenshot baseline candidate with a review note" })
  @ApiBadRequestResponse({ description: "A rejection note is required." })
  reject(@CurrentUser() user: AuthenticatedUser, @Param("baselineId", new ParseUUIDPipe({ version: "4" })) baselineId: string, @Body() body: BaselineRejectionDto) {
    return this.baselines.reject(user, baselineId, body.note);
  }

  @Post(":baselineId/restore")
  @ApiOperation({ summary: "Restore an archived baseline by creating a new active version" })
  @ApiConflictResponse({ description: "The historical screenshot is incompatible with the current capture configuration." })
  restore(@CurrentUser() user: AuthenticatedUser, @Param("baselineId", new ParseUUIDPipe({ version: "4" })) baselineId: string, @Body() body: BaselineReviewNoteDto) {
    return this.baselines.restore(user, baselineId, body.note);
  }
}
