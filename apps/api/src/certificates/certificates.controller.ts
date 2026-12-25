import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { ApiAcceptedResponse, ApiBadRequestResponse, ApiConflictResponse, ApiCookieAuth, ApiForbiddenResponse, ApiNotFoundResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { CertificateExpirationListQueryDto } from "./certificates.dto";
import { CertificatesService } from "./certificates.service";

@ApiTags("certificates")
@ApiCookieAuth("site-session")
@Controller()
export class CertificatesController {
  constructor(private readonly certificates: CertificatesService) {}

  @Get("certificate-expiration")
  @ApiOperation({ summary: "List the latest authorized TLS certificate status, validity and history for the current user's websites" })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: CertificateExpirationListQueryDto) { return this.certificates.list(user, query); }

  @Get("websites/:websiteId/certificate-checks")
  @ApiOperation({ summary: "Read certificate inspection history for an authorized website" })
  @ApiNotFoundResponse({ description: "The website is not accessible to the current user." })
  history(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string) { return this.certificates.history(user, websiteId); }

  @Get("certificate-check-jobs/:jobId")
  @ApiOperation({ summary: "Read the result and status of a certificate inspection queued by the current user" })
  jobStatus(@CurrentUser() user: AuthenticatedUser, @Param("jobId", new ParseUUIDPipe({ version: "4" })) jobId: string) { return this.certificates.jobStatus(user, jobId); }

  @Post("websites/:websiteId/certificate-checks")
  @HttpCode(202)
  @ApiOperation({ summary: "Queue an authorized, hostname-verified TLS certificate inspection" })
  @ApiAcceptedResponse({ description: "The certificate inspection was queued." })
  @ApiBadRequestResponse({ description: "The registered HTTPS URL failed outbound destination validation." })
  @ApiConflictResponse({ description: "Certificate monitoring is disabled or a check is already running." })
  @ApiForbiddenResponse({ description: "The user is read-only or website authorization is missing." })
  @ApiServiceUnavailableResponse({ description: "The certificate monitoring queue is unavailable." })
  run(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string) { return this.certificates.run(user, websiteId); }
}
