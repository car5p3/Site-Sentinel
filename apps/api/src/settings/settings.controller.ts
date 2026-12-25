import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, Res } from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { sessionCookieName } from "../auth/auth.constants";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Public } from "../auth/decorators/public.decorator";
import type { AuthenticatedRequest, AuthenticatedUser } from "../auth/auth.types";
import { DeleteAccountDto, ChangePasswordDto, UpdatePreferencesDto, UpdateProfileDto, VerifyEmailChangeDto } from "./settings.dto";
import { SettingsService } from "./settings.service";

@ApiTags("user settings")
@ApiCookieAuth("site-session")
@Controller("settings")
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @ApiOperation({ summary: "Read the signed-in user's profile, preferences, sessions, and account usage" })
  get(@CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) {
    return this.settings.get(user, request.authSessionId!);
  }

  @Get("preferences")
  @ApiOperation({ summary: "Read appearance and new-website defaults" })
  preferences(@CurrentUser() user: AuthenticatedUser) { return this.settings.preferences(user); }

  @Patch("profile")
  @ApiOperation({ summary: "Update a display name or request a verified email change" })
  @ApiResponse({ status: 403, description: "Current password reauthentication failed or is required." })
  updateProfile(@CurrentUser() user: AuthenticatedUser, @Body() body: UpdateProfileDto, @Req() request: AuthenticatedRequest) { return this.settings.updateProfile(user, body, request.ip || request.socket.remoteAddress || "unknown"); }

  @Post("email/verify")
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: "Consume a single-use email-change verification token" })
  verifyEmail(@Body() body: VerifyEmailChangeDto, @Req() request: AuthenticatedRequest) { return this.settings.verifyEmailChange(body.token, request.ip || request.socket.remoteAddress || "unknown"); }

  @Patch("password")
  @ApiOperation({ summary: "Change the account password after current-password verification" })
  changePassword(@CurrentUser() user: AuthenticatedUser, @Body() body: ChangePasswordDto, @Req() request: AuthenticatedRequest) { return this.settings.changePassword(user, request.authSessionId!, body); }

  @Get("sessions")
  @ApiOperation({ summary: "List active sessions belonging to the signed-in user" })
  async sessions(@CurrentUser() user: AuthenticatedUser, @Req() request: AuthenticatedRequest) { return { sessions: await this.settings.activeSessions(user.id, request.authSessionId!) }; }

  @Delete("sessions/:sessionId")
  @ApiOperation({ summary: "Revoke one session belonging to the signed-in user" })
  async revokeSession(@CurrentUser() user: AuthenticatedUser, @Param("sessionId", new ParseUUIDPipe({ version: "4" })) targetSessionId: string, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    const result = await this.settings.revokeSession(user, request.authSessionId!, targetSessionId);
    if (result.currentSession) this.clearSessionCookie(response);
    return result;
  }

  @Patch("preferences")
  @ApiOperation({ summary: "Save appearance, notification, and defaults for websites created from now on" })
  updatePreferences(@CurrentUser() user: AuthenticatedUser, @Body() body: UpdatePreferencesDto) { return this.settings.updatePreferences(user, body); }

  @Delete("account")
  @HttpCode(200)
  @ApiOperation({ summary: "Delete the signed-in account after reauthentication and explicit confirmation" })
  @ApiResponse({ status: 409, description: "The account is the final active administrator or owns a workspace that needs ownership transfer." })
  async deleteAccount(@CurrentUser() user: AuthenticatedUser, @Body() body: DeleteAccountDto, @Res({ passthrough: true }) response: Response) {
    const result = await this.settings.deleteAccount(user, body);
    this.clearSessionCookie(response);
    return result;
  }

  private clearSessionCookie(response: Response): void {
    const secure = process.env.NODE_ENV === "production";
    response.clearCookie(sessionCookieName(secure), { httpOnly: true, secure, sameSite: "lax", path: "/" });
  }
}
