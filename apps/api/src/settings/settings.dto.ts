import { AppearanceTheme, NotificationEventType } from "@sitesentinel/database";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, Equals, IsArray, IsBoolean, IsEmail, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from "class-validator";

const visualIntervals = [15, 30, 60, 180, 360, 720, 1440] as const;
const uptimeIntervals = [1, 5, 10, 15, 30, 60] as const;
const waitUntilValues = ["load", "domcontentloaded", "networkidle", "commit"] as const;

export class UpdateProfileDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 160 })
  @IsOptional() @Transform(({ value }) => typeof value === "string" ? value.trim() : value) @IsString() @MinLength(2) @MaxLength(160)
  displayName?: string;

  @ApiPropertyOptional({ maxLength: 320, description: "A verification message is sent to this address before it replaces the current email." })
  @IsOptional() @Transform(({ value }) => typeof value === "string" ? value.trim().toLowerCase() : value) @IsEmail() @MaxLength(320)
  email?: string;

  @ApiPropertyOptional({ writeOnly: true, maxLength: 128, description: "Required when requesting an email change." })
  @IsOptional() @IsString() @MinLength(1) @MaxLength(128)
  currentPassword?: string;
}

export class VerifyEmailChangeDto {
  @ApiProperty({ minLength: 32, maxLength: 128 })
  @IsString() @MinLength(32) @MaxLength(128) @Matches(/^[A-Za-z0-9_-]+$/)
  token!: string;
}

export class ChangePasswordDto {
  @ApiProperty({ writeOnly: true, maxLength: 128 })
  @IsString() @MinLength(1) @MaxLength(128)
  currentPassword!: string;

  @ApiProperty({ writeOnly: true, minLength: 12, maxLength: 128 })
  @IsString() @MinLength(12) @MaxLength(128) @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/, { message: "Use uppercase and lowercase letters, a number, and a symbol." })
  newPassword!: string;

  @ApiProperty({ writeOnly: true, maxLength: 128 })
  @IsString() @MinLength(1) @MaxLength(128)
  confirmNewPassword!: string;
}

export class UpdatePreferencesDto {
  @ApiPropertyOptional({ enum: visualIntervals }) @IsOptional() @Type(() => Number) @IsIn(visualIntervals)
  visualIntervalMinutes?: number;

  @ApiPropertyOptional({ enum: uptimeIntervals }) @IsOptional() @Type(() => Number) @IsIn(uptimeIntervals)
  uptimeIntervalMinutes?: number;

  @ApiPropertyOptional({ type: [String], minItems: 1, maxItems: 8 }) @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(8) @ArrayUnique() @IsString({ each: true }) @MaxLength(80, { each: true })
  defaultViewportKeys?: string[];

  @ApiPropertyOptional({ minimum: 0, maximum: 100 }) @IsOptional() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) @Max(100)
  visualAlertPercent?: number;

  @ApiPropertyOptional({ maxLength: 64, example: "Asia/Karachi" }) @IsOptional() @IsString() @MinLength(1) @MaxLength(64)
  monitoringTimezone?: string;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  screenshotFullPage?: boolean;

  @ApiPropertyOptional({ enum: waitUntilValues }) @IsOptional() @IsIn(waitUntilValues)
  screenshotWaitUntil?: string;

  @ApiPropertyOptional({ minimum: 1000, maximum: 120000 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1000) @Max(120000)
  screenshotTimeoutMs?: number;

  @ApiPropertyOptional({ type: [String], format: "uuid", maxItems: 100 }) @IsOptional() @IsArray() @ArrayMaxSize(100) @ArrayUnique() @IsUUID("4", { each: true })
  defaultNotificationChannelIds?: string[];

  @ApiPropertyOptional({ type: [String], enum: NotificationEventType }) @IsOptional() @IsArray() @ArrayMaxSize(10) @ArrayUnique() @IsEnum(NotificationEventType, { each: true })
  notificationEventPreferences?: NotificationEventType[];

  @ApiPropertyOptional({ minimum: 0, maximum: 86400 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(86400)
  notificationCooldownSeconds?: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  notifyRecovery?: boolean;

  @ApiPropertyOptional({ type: [Number], minItems: 1, maxItems: 12 }) @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) @ArrayUnique() @Type(() => Number) @IsInt({ each: true }) @Min(1, { each: true }) @Max(365, { each: true })
  domainExpiryReminderDays?: number[];

  @ApiPropertyOptional({ type: [Number], minItems: 1, maxItems: 12 }) @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) @ArrayUnique() @Type(() => Number) @IsInt({ each: true }) @Min(1, { each: true }) @Max(365, { each: true })
  certificateExpiryReminderDays?: number[];

  @ApiPropertyOptional({ enum: AppearanceTheme }) @IsOptional() @IsEnum(AppearanceTheme)
  theme?: AppearanceTheme;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  sidebarCollapsed?: boolean;
}

export class DeleteAccountDto {
  @ApiProperty({ writeOnly: true, maxLength: 128 }) @IsString() @MinLength(1) @MaxLength(128)
  currentPassword!: string;

  @ApiProperty({ enum: ["DELETE MY ACCOUNT"] }) @Equals("DELETE MY ACCOUNT", { message: "Type DELETE MY ACCOUNT to confirm account deletion." })
  confirmation!: string;
}
