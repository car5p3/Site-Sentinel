import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch } from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsString, Matches } from "class-validator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { ScreenshotStorageService } from "./storage.service";

class UpdateStorageQuotaDto {
  @IsString()
  @Matches(/^\d{1,16}$/)
  quotaBytes!: string;
}

@ApiTags("screenshots")
@ApiCookieAuth("site-session")
@Controller("websites/:websiteId/screenshots")
export class ScreenshotsController {
  constructor(private readonly screenshots: ScreenshotStorageService) {}

  @Get(":screenshotId")
  @ApiOperation({ summary: "Get authorized screenshot metadata without exposing its storage key" })
  metadata(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string, @Param("screenshotId", new ParseUUIDPipe({ version: "4" })) screenshotId: string) {
    return this.screenshots.metadata(user, websiteId, screenshotId);
  }

  @Get(":screenshotId/download-url")
  @ApiOperation({ summary: "Issue a short-lived signed URL for an authorized private screenshot" })
  downloadUrl(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string, @Param("screenshotId", new ParseUUIDPipe({ version: "4" })) screenshotId: string) {
    return this.screenshots.downloadUrl(user, websiteId, screenshotId);
  }

  @Delete(":screenshotId")
  @ApiOperation({ summary: "Delete an authorized screenshot that is not retained as a baseline" })
  remove(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string, @Param("screenshotId", new ParseUUIDPipe({ version: "4" })) screenshotId: string) {
    return this.screenshots.deleteScreenshot(user, websiteId, screenshotId);
  }
}

@ApiTags("website storage")
@ApiCookieAuth("site-session")
@Controller("websites")
export class WebsiteStorageController {
  constructor(private readonly screenshots: ScreenshotStorageService) {}

  @Get(":websiteId/storage-usage")
  @ApiOperation({ summary: "Read screenshot storage usage and quota for an authorized website" })
  usage(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string) {
    return this.screenshots.storageUsage(user, websiteId);
  }

  @Patch(":websiteId/storage-quota")
  @ApiOperation({ summary: "Set a website screenshot storage quota for workspace owners and admins" })
  updateQuota(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string, @Body() body: UpdateStorageQuotaDto) {
    return this.screenshots.updateQuota(user, websiteId, body.quotaBytes);
  }
}
