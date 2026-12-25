import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiAcceptedResponse, ApiCookieAuth, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/auth.types";
import { CreateNotificationChannelDto, NotificationDeliveryQueryDto, UpdateNotificationChannelDto } from "./notifications.dto";
import { NotificationsService } from "./notifications.service";

@ApiTags("notifications")
@ApiCookieAuth("site-session")
@Controller("notifications")
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: "List notification channels and websites in the signed-in user's workspaces" })
  settings(@CurrentUser() user: AuthenticatedUser) { return this.notifications.settings(user); }

  @Post("channels")
  @ApiCreatedResponse({ description: "An encrypted notification channel was created." })
  @ApiForbiddenResponse({ description: "The current user is a read-only workspace member." })
  create(@CurrentUser() user: AuthenticatedUser, @Body() body: CreateNotificationChannelDto) { return this.notifications.create(user, body); }

  @Patch("channels/:channelId")
  @ApiOperation({ summary: "Update notification channel settings without returning secret values" })
  @ApiNotFoundResponse({ description: "The channel is not in an accessible workspace." })
  update(@CurrentUser() user: AuthenticatedUser, @Param("channelId", new ParseUUIDPipe({ version: "4" })) channelId: string, @Body() body: UpdateNotificationChannelDto) { return this.notifications.update(user, channelId, body); }

  @Delete("channels/:channelId")
  @HttpCode(204)
  @ApiOperation({ summary: "Remove a notification channel" })
  remove(@CurrentUser() user: AuthenticatedUser, @Param("channelId", new ParseUUIDPipe({ version: "4" })) channelId: string) { return this.notifications.remove(user, channelId); }

  @Post("channels/:channelId/test")
  @HttpCode(202)
  @ApiAcceptedResponse({ description: "An explicitly requested test notification was queued." })
  test(@CurrentUser() user: AuthenticatedUser, @Param("channelId", new ParseUUIDPipe({ version: "4" })) channelId: string) { return this.notifications.test(user, channelId); }

  @Get("deliveries")
  @ApiOperation({ summary: "List notification delivery history for accessible workspaces" })
  deliveries(@CurrentUser() user: AuthenticatedUser, @Query() query: NotificationDeliveryQueryDto) { return this.notifications.deliveries(user, query); }

  @Post("deliveries/:deliveryId/retry")
  @HttpCode(202)
  @ApiAcceptedResponse({ description: "A failed delivery was queued for a manual retry." })
  retry(@CurrentUser() user: AuthenticatedUser, @Param("deliveryId", new ParseUUIDPipe({ version: "4" })) deliveryId: string) { return this.notifications.retry(user, deliveryId); }
}
