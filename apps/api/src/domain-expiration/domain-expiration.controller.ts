import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBadRequestResponse, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { DomainExpirationListQueryDto, ManualDomainExpiryDto } from "./domain-expiration.dto";
import { DomainExpirationService } from "./domain-expiration.service";

@ApiTags("domain-expiration")
@ApiCookieAuth("site-session")
@Controller()
export class DomainExpirationController {
  constructor(private readonly domains: DomainExpirationService) {}

  @Get("domain-expiration")
  @ApiOperation({ summary: "List domain registration expiration and manual verification information for the current user's workspaces" })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: DomainExpirationListQueryDto) { return this.domains.list(user, query); }

  @Get("websites/:websiteId/domain-checks")
  @ApiOperation({ summary: "Read authorized domain lookup and manual verification history" })
  @ApiNotFoundResponse({ description: "The website is not accessible to the current user." })
  history(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string) { return this.domains.history(user, websiteId); }

  @Get("domain-check-jobs/:jobId")
  @ApiOperation({ summary: "Read the status and result of a domain refresh queued by the current user" })
  jobStatus(@CurrentUser() user: AuthenticatedUser, @Param("jobId", new ParseUUIDPipe({ version: "4" })) jobId: string) { return this.domains.jobStatus(user, jobId); }

  @Post("websites/:websiteId/domain-checks")
  @HttpCode(202)
  @ApiOperation({ summary: "Queue a rate-limited RDAP and trusted WHOIS domain expiry refresh" })
  @ApiAcceptedResponse({ description: "The domain refresh was queued." })
  @ApiConflictResponse({ description: "Domain monitoring is disabled or a refresh is already running." })
  @ApiForbiddenResponse({ description: "The user is read-only or website authorization is missing." })
  @ApiServiceUnavailableResponse({ description: "The domain monitoring queue is unavailable." })
  run(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string) { return this.domains.run(user, websiteId); }

  @Put("websites/:websiteId/domain-expiration")
  @HttpCode(200)
  @ApiOperation({ summary: "Save a manually verified domain expiration date and prepare deduplicated reminder events" })
  @ApiBadRequestResponse({ description: "The date is invalid or the registered host is not a registrable public domain." })
  @ApiForbiddenResponse({ description: "The user is read-only or website authorization is missing." })
  @ApiNotFoundResponse({ description: "The website is not accessible to the current user." })
  setManualExpiry(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string, @Body() dto: ManualDomainExpiryDto) { return this.domains.setManualExpiry(user, websiteId, dto); }
}
