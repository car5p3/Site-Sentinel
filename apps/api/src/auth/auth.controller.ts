import { Body, Controller, Get, HttpCode, Post, Req, Res } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiCookieAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { AuthService } from "./auth.service";
import { sessionCookieName } from "./auth.constants";
import { CurrentUser } from "./decorators/current-user.decorator";
import { Public } from "./decorators/public.decorator";
import type { AuthenticatedRequest, AuthenticatedUser } from "./auth.types";
import { RegisterDto } from "./dto/register.dto";
import { LoginDto } from "./dto/login.dto";
import { ForgotPasswordDto } from "./dto/forgot-password.dto";
import { ResetPasswordDto } from "./dto/reset-password.dto";

@ApiTags("authentication")
@Controller("auth")
export class AuthController {
  private readonly secureCookie: boolean;
  private readonly cookieName: string;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService,
  ) {
    this.secureCookie = config.get<string>("NODE_ENV") === "production";
    this.cookieName = sessionCookieName(this.secureCookie);
  }

  @Public()
  @Post("register")
  @ApiOperation({ summary: "Register a user and create a server-side session" })
  @ApiResponse({ status: 201, description: "Account created and session cookie issued." })
  @ApiResponse({ status: 409, description: "The email address is already registered." })
  async register(@Body() body: RegisterDto, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.register(body, request);
    this.setSessionCookie(response, result.session.token, result.session.expiresAt);
    return { user: result.user };
  }

  @Public()
  @Post("login")
  @HttpCode(200)
  @ApiOperation({ summary: "Verify credentials and create a server-side session" })
  @ApiResponse({ status: 200, description: "Signed in and session cookie issued." })
  @ApiResponse({ status: 401, description: "Email or password is incorrect." })
  @ApiResponse({ status: 429, description: "Too many sign-in attempts." })
  async login(@Body() body: LoginDto, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    const result = await this.auth.login(body, request);
    this.setSessionCookie(response, result.session.token, result.session.expiresAt);
    return { user: result.user };
  }

  @Get("me")
  @ApiCookieAuth("site-session")
  @ApiOperation({ summary: "Get the current authenticated user" })
  currentUser(@CurrentUser() user: AuthenticatedUser) {
    return { user };
  }

  @Post("logout")
  @HttpCode(200)
  @ApiCookieAuth("site-session")
  @ApiOperation({ summary: "Revoke the current session" })
  async logout(@Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(request.authUser!.id, request.authSessionId!);
    this.clearSessionCookie(response);
    return { status: "ok" };
  }

  @Post("logout-all")
  @HttpCode(200)
  @ApiCookieAuth("site-session")
  @ApiOperation({ summary: "Revoke every active session for the current user" })
  async logoutAll(@CurrentUser() user: AuthenticatedUser, @Res({ passthrough: true }) response: Response) {
    await this.auth.logoutAll(user.id);
    this.clearSessionCookie(response);
    return { status: "ok" };
  }

  @Public()
  @Post("password/forgot")
  @HttpCode(202)
  @ApiOperation({ summary: "Request a single-use password reset email" })
  @ApiResponse({ status: 202, description: "If an eligible account exists, a reset email has been sent." })
  async forgotPassword(@Body() body: ForgotPasswordDto, @Req() request: AuthenticatedRequest) {
    await this.auth.requestPasswordReset(body, request);
    return { message: "If an account exists for that email, password reset instructions have been sent." };
  }

  @Public()
  @Post("password/reset")
  @HttpCode(200)
  @ApiOperation({ summary: "Set a new password using a single-use reset token" })
  @ApiResponse({ status: 200, description: "Password updated and existing sessions revoked." })
  async resetPassword(@Body() body: ResetPasswordDto, @Req() request: AuthenticatedRequest) {
    await this.auth.resetPassword(body, request);
    return { message: "Password updated. Sign in with your new password." };
  }

  private setSessionCookie(response: Response, token: string, expiresAt: Date): void {
    response.cookie(this.cookieName, token, {
      httpOnly: true,
      secure: this.secureCookie,
      sameSite: "lax",
      path: "/",
      expires: expiresAt,
    });
  }

  private clearSessionCookie(response: Response): void {
    response.clearCookie(this.cookieName, {
      httpOnly: true,
      secure: this.secureCookie,
      sameSite: "lax",
      path: "/",
    });
  }
}
