import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiCookieAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import {
  CreateMaintenanceWindowDto,
  CreateWebsiteDto,
  CreateWebsitePageDto,
  CustomViewportDto,
  MonitorConfigurationDto,
  UpdateMaintenanceWindowDto,
  UpdateWebsiteDto,
  UpdateWebsiteMonitoringDto,
  UpdateWebsitePageDto,
  WebsiteListQueryDto,
} from "./dto/website.dto";
import { WebsitesService } from "./websites.service";

@ApiTags("websites")
@ApiCookieAuth("site-session")
@ApiForbiddenResponse({ description: "The current user cannot access this workspace resource." })
@ApiNotFoundResponse({ description: "The website or nested resource was not found in the current user's workspaces." })
@Controller("websites")
export class WebsitesController {
  constructor(private readonly websites: WebsitesService) {}

  @Get()
  @ApiOperation({ summary: "List authorized workspace websites with search, status filtering and pagination" })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: WebsiteListQueryDto) {
    return this.websites.list(user, query);
  }

  @Post()
  @ApiOperation({ summary: "Register an authorized website and optionally its explicitly supplied pages" })
  @ApiBadRequestResponse({ description: "The website URL, authorization acknowledgement or page scope is invalid." })
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateWebsiteDto) {
    return this.websites.create(user, body);
  }

  @Get(":websiteId")
  @ApiOperation({ summary: "Get a website, its manually registered pages and persisted monitoring settings" })
  get(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string) {
    return this.websites.get(user, websiteId);
  }

  @Patch(":websiteId")
  @ApiOperation({ summary: "Update website details, re-confirming authorization when its root URL changes" })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Body() body: UpdateWebsiteDto,
  ) {
    return this.websites.update(user, websiteId, body);
  }

  @Delete(":websiteId")
  @ApiOperation({ summary: "Remove a website and its dependent storage objects, page configuration and history" })
  @ApiConflictResponse({ description: "The website has an active object upload that must finish before removal." })
  @ApiServiceUnavailableResponse({ description: "Private storage is unavailable; the website and its metadata were retained for retry." })
  remove(@CurrentUser() user: AuthenticatedUser, @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string) {
    return this.websites.remove(user, websiteId);
  }

  @Patch(":websiteId/monitoring-settings")
  @ApiOperation({ summary: "Persist domain, certificate and timezone preferences without starting checks" })
  updateMonitoring(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Body() body: UpdateWebsiteMonitoringDto,
  ) {
    return this.websites.updateMonitoring(user, websiteId, body);
  }

  @Post(":websiteId/pages")
  @ApiOperation({ summary: "Add one explicitly entered page within the authorized website scope" })
  addPage(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Body() body: CreateWebsitePageDto,
  ) {
    return this.websites.addPage(user, websiteId, body);
  }

  @Patch(":websiteId/pages/:pageId")
  @ApiOperation({ summary: "Update a registered page or pause it" })
  updatePage(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Param("pageId", new ParseUUIDPipe({ version: "4" })) pageId: string,
    @Body() body: UpdateWebsitePageDto,
  ) {
    return this.websites.updatePage(user, websiteId, pageId, body);
  }

  @Delete(":websiteId/pages/:pageId")
  @ApiOperation({ summary: "Remove a page and its dependent private screenshot objects and settings" })
  @ApiConflictResponse({ description: "The page has an active object upload that must finish before removal." })
  @ApiServiceUnavailableResponse({ description: "Private storage is unavailable; the page and its metadata were retained for retry." })
  removePage(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Param("pageId", new ParseUUIDPipe({ version: "4" })) pageId: string,
  ) {
    return this.websites.removePage(user, websiteId, pageId);
  }

  @Put(":websiteId/pages/:pageId/configuration")
  @ApiOperation({ summary: "Persist independent page monitoring, viewport, keyword and notification settings" })
  @ApiBadRequestResponse({ description: "A setting is outside the supported range or a viewport is invalid." })
  savePageConfiguration(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Param("pageId", new ParseUUIDPipe({ version: "4" })) pageId: string,
    @Body() body: MonitorConfigurationDto,
  ) {
    return this.websites.savePageConfiguration(user, websiteId, pageId, body);
  }

  @Post(":websiteId/maintenance-windows")
  @ApiOperation({ summary: "Create a one-time maintenance window in the selected timezone" })
  createMaintenanceWindow(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Body() body: CreateMaintenanceWindowDto,
  ) {
    return this.websites.createMaintenanceWindow(user, websiteId, body);
  }

  @Patch(":websiteId/maintenance-windows/:windowId")
  @ApiOperation({ summary: "Update or disable a website maintenance window" })
  updateMaintenanceWindow(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Param("windowId", new ParseUUIDPipe({ version: "4" })) windowId: string,
    @Body() body: UpdateMaintenanceWindowDto,
  ) {
    return this.websites.updateMaintenanceWindow(user, websiteId, windowId, body);
  }

  @Delete(":websiteId/maintenance-windows/:windowId")
  @ApiOperation({ summary: "Remove a website maintenance window" })
  removeMaintenanceWindow(
    @CurrentUser() user: AuthenticatedUser,
    @Param("websiteId", new ParseUUIDPipe({ version: "4" })) websiteId: string,
    @Param("windowId", new ParseUUIDPipe({ version: "4" })) windowId: string,
  ) {
    return this.websites.removeMaintenanceWindow(user, websiteId, windowId);
  }
}

@ApiTags("viewports")
@ApiCookieAuth("site-session")
@Controller("viewports")
export class ViewportsController {
  constructor(private readonly websites: WebsitesService) {}

  @Get()
  @ApiOperation({ summary: "List the desktop, tablet and mobile built-in viewport presets" })
  list() {
    return this.websites.listViewports();
  }

  @Post("custom")
  @ApiOperation({ summary: "Create or reuse a custom viewport within the configured resource limits" })
  createCustom(@Body() body: CustomViewportDto) {
    return this.websites.createCustomViewport(body);
  }
}
