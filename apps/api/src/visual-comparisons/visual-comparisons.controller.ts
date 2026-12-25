import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiConflictResponse, ApiCookieAuth, ApiNotFoundResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { ComparisonAcknowledgementDto, VisualComparisonListQueryDto } from "./dto/visual-comparison.dto";
import { VisualComparisonsService } from "./visual-comparisons.service";

@ApiTags("visual comparisons")
@ApiCookieAuth("site-session")
@Controller("visual-comparisons")
export class VisualComparisonsController {
  constructor(private readonly comparisons: VisualComparisonsService) {}

  @Get()
  @ApiOperation({ summary: "Search and paginate visual comparisons accessible to the current user" })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: VisualComparisonListQueryDto) { return this.comparisons.list(user, query); }

  @Get(":comparisonId")
  @ApiOperation({ summary: "Read one visual comparison and authorized short-lived private screenshot URLs" })
  @ApiNotFoundResponse({ description: "The comparison is not accessible in the current user's workspace." })
  get(@CurrentUser() user: AuthenticatedUser, @Param("comparisonId", new ParseUUIDPipe({ version: "5" })) comparisonId: string) { return this.comparisons.get(user, comparisonId); }

  @Post(":comparisonId/acknowledge")
  @ApiOperation({ summary: "Acknowledge a detected visual change" })
  @ApiConflictResponse({ description: "This comparison has already been reviewed." })
  acknowledge(@CurrentUser() user: AuthenticatedUser, @Param("comparisonId", new ParseUUIDPipe({ version: "5" })) comparisonId: string, @Body() body: ComparisonAcknowledgementDto) {
    return this.comparisons.acknowledge(user, comparisonId, body.note);
  }
}
