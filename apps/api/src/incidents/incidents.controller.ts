import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiAcceptedResponse, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { IncidentActionDto, IncidentListQueryDto } from "./incidents.dto";
import { IncidentsService } from "./incidents.service";

@ApiTags("incidents")
@ApiCookieAuth("site-session")
@Controller("incidents")
export class IncidentsController {
  constructor(private readonly incidents: IncidentsService) {}

  @Get()
  @ApiOperation({ summary: "List incidents in the signed-in user's workspaces" })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: IncidentListQueryDto) { return this.incidents.list(user, query); }

  @Get(":incidentId")
  @ApiOperation({ summary: "Read incident details, evidence and timeline" })
  @ApiNotFoundResponse({ description: "The incident is not in an accessible workspace." })
  get(@CurrentUser() user: AuthenticatedUser, @Param("incidentId", new ParseUUIDPipe({ version: "4" })) incidentId: string) { return this.incidents.get(user, incidentId); }

  @Post(":incidentId/acknowledge")
  @HttpCode(202)
  @ApiAcceptedResponse({ description: "The incident was acknowledged and added to its timeline." })
  @ApiConflictResponse({ description: "The incident is no longer open." })
  @ApiForbiddenResponse({ description: "The current user has read-only workspace access." })
  @ApiNotFoundResponse({ description: "The incident is not in an accessible workspace." })
  acknowledge(@CurrentUser() user: AuthenticatedUser, @Param("incidentId", new ParseUUIDPipe({ version: "4" })) incidentId: string, @Body() body: IncidentActionDto) {
    return this.incidents.acknowledge(user, incidentId, body.note);
  }

  @Post(":incidentId/resolve")
  @HttpCode(202)
  @ApiAcceptedResponse({ description: "The incident was manually resolved and a recovery event was stored in the outbox." })
  @ApiConflictResponse({ description: "The incident has already been resolved." })
  resolve(@CurrentUser() user: AuthenticatedUser, @Param("incidentId", new ParseUUIDPipe({ version: "4" })) incidentId: string, @Body() body: IncidentActionDto) {
    return this.incidents.resolve(user, incidentId, body.note);
  }
}
