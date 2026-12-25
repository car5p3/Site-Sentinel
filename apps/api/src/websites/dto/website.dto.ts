import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";

export const VISUAL_INTERVALS = [15, 30, 60, 180, 360, 720, 1440] as const;
export const HTTP_INTERVALS = [1, 5, 10, 15, 30, 60] as const;
export const DOMAIN_INTERVALS = [60, 180, 360, 720, 1440] as const;

export class MonitorConfigurationDto {
  @ApiPropertyOptional({ default: true, description: "Enable visual comparison monitoring for this page." })
  @IsOptional() @IsBoolean()
  visualEnabled?: boolean;

  @ApiPropertyOptional({ enum: VISUAL_INTERVALS, default: 60, description: "Visual interval in minutes." })
  @IsOptional() @Type(() => Number) @IsIn(VISUAL_INTERVALS)
  visualIntervalMinutes?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional() @IsBoolean()
  uptimeEnabled?: boolean;

  @ApiPropertyOptional({ enum: HTTP_INTERVALS, default: 5, description: "Uptime interval in minutes." })
  @IsOptional() @Type(() => Number) @IsIn(HTTP_INTERVALS)
  uptimeIntervalMinutes?: number;

  @ApiPropertyOptional({ minimum: 250, maximum: 120000, default: 10000, description: "Timeout in milliseconds for each HTTP uptime check." })
  @IsOptional() @Type(() => Number) @IsInt() @Min(250) @Max(120000)
  uptimeTimeoutMs?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 10, default: 5, description: "Maximum same-scope HTTP redirects to follow." })
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10)
  maxRedirects?: number;

  @ApiPropertyOptional({ minimum: 1024, maximum: 10485760, default: 1048576, description: "Maximum response bytes retained in memory for keyword evaluation. Bodies are never persisted." })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1024) @Max(10485760)
  maxResponseBytes?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional() @IsBoolean()
  keywordEnabled?: boolean;

  @ApiPropertyOptional({ enum: HTTP_INTERVALS, default: 5, description: "Keyword interval in minutes." })
  @IsOptional() @Type(() => Number) @IsIn(HTTP_INTERVALS)
  keywordIntervalMinutes?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional() @IsBoolean()
  fullPage?: boolean;

  @ApiPropertyOptional({ enum: ["load", "domcontentloaded", "networkidle", "commit"], default: "networkidle" })
  @IsOptional() @IsIn(["load", "domcontentloaded", "networkidle", "commit"])
  waitUntil?: string;

  @ApiPropertyOptional({ minimum: 1000, maximum: 120000, default: 30000 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1000) @Max(120000)
  timeoutMs?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 1, default: 0.1, description: "Pixelmatch per-pixel color difference threshold." })
  @IsOptional() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) @Max(1)
  pixelThreshold?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 100, default: 0.5, description: "Changed-pixel percentage that raises a visual alert." })
  @IsOptional() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(0) @Max(100)
  visualAlertPercent?: number;

  @ApiPropertyOptional({ maxLength: 1024, nullable: true, description: "CSS selector to wait for after navigation." })
  @IsOptional() @IsString() @MaxLength(1024)
  readinessSelector?: string | null;

  @ApiPropertyOptional({ type: [String], maxItems: 20 })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ArrayUnique() @IsString({ each: true }) @MaxLength(200, { each: true })
  expectedKeywords?: string[];

  @ApiPropertyOptional({ default: false, description: "Match expected keywords with exact letter casing." })
  @IsOptional() @IsBoolean()
  keywordCaseSensitive?: boolean;

  @ApiPropertyOptional({ enum: ["ALL", "ANY"], default: "ALL", description: "Require every expected keyword or at least one keyword." })
  @IsOptional() @IsIn(["ALL", "ANY"])
  keywordMatchMode?: "ALL" | "ANY";

  @ApiPropertyOptional({ type: [String], format: "uuid", minItems: 1, maxItems: 8 })
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(8) @ArrayUnique() @IsUUID("4", { each: true })
  viewportIds?: string[];

  @ApiPropertyOptional({ type: [String], maxItems: 20, description: "CSS selectors to exclude from future visual comparisons." })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ArrayUnique() @IsString({ each: true }) @MinLength(1, { each: true }) @MaxLength(1024, { each: true })
  ignoreSelectors?: string[];

  @ApiPropertyOptional({ type: [String], maxItems: 10, description: "Explicitly authorized same-page consent-banner selectors to hide for captures." })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ArrayUnique() @IsString({ each: true }) @MinLength(1, { each: true }) @MaxLength(1024, { each: true })
  consentBannerSelectors?: string[];

  @ApiPropertyOptional({ type: [Number], default: [200], minItems: 1, maxItems: 10 })
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @ArrayUnique() @Type(() => Number) @IsInt({ each: true }) @Min(100, { each: true }) @Max(599, { each: true })
  expectedStatusCodes?: number[];

  @ApiPropertyOptional({ default: true })
  @IsOptional() @IsBoolean()
  notifyVisualChanges?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional() @IsBoolean()
  notifyUptimeIncidents?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional() @IsBoolean()
  notifyKeywordFailures?: boolean;
}

export class CreateWebsitePageDto {
  @ApiProperty({ minLength: 1, maxLength: 160 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString() @MinLength(1) @MaxLength(160)
  name!: string;

  @ApiProperty({ format: "uri", maxLength: 2048, description: "A manually entered HTTP(S) URL within the website scope." })
  @IsString() @MinLength(1) @MaxLength(2048)
  url!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional() @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ type: () => MonitorConfigurationDto })
  @IsOptional() @ValidateNested() @Type(() => MonitorConfigurationDto)
  configuration?: MonitorConfigurationDto;
}

export class CreateWebsiteDto {
  @ApiPropertyOptional({ format: "uuid", description: "Workspace to use. Defaults to the first writable membership." })
  @IsOptional() @IsUUID("4")
  workspaceId?: string;

  @ApiProperty({ minLength: 1, maxLength: 160 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString() @MinLength(1) @MaxLength(160)
  name!: string;

  @ApiProperty({ format: "uri", maxLength: 2048, description: "Public HTTP(S) root URL. Only standard HTTP and HTTPS ports are accepted." })
  @IsString() @MinLength(1) @MaxLength(2048)
  rootUrl!: string;

  @ApiPropertyOptional({ maxLength: 10000 })
  @IsOptional() @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) @IsString() @MaxLength(10000)
  description?: string;

  @ApiProperty({ enum: [true], description: "Must be true to record ownership or written authorization acknowledgement." })
  @Equals(true, { message: "Confirm that you own this website or have written authorization to monitor it." })
  authorizationAcknowledged!: boolean;

  @ApiPropertyOptional({ maxLength: 512, description: "Optional written authorization or ticket reference." })
  @IsOptional() @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) @IsString() @MaxLength(512)
  authorizationReference?: string;

  @ApiPropertyOptional({ maxLength: 64, default: "UTC", description: "IANA timezone used for monitoring preferences." })
  @IsOptional() @IsString() @MaxLength(64)
  monitoringTimezone?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional() @IsBoolean()
  domainMonitoringEnabled?: boolean;

  @ApiPropertyOptional({ enum: DOMAIN_INTERVALS, default: 1440 })
  @IsOptional() @Type(() => Number) @IsIn(DOMAIN_INTERVALS)
  domainIntervalMinutes?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional() @IsBoolean()
  certificateMonitoringEnabled?: boolean;

  @ApiPropertyOptional({ enum: DOMAIN_INTERVALS, default: 1440 })
  @IsOptional() @Type(() => Number) @IsIn(DOMAIN_INTERVALS)
  certificateIntervalMinutes?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional() @IsBoolean()
  notifyDomainExpiry?: boolean;

  @ApiPropertyOptional({ type: [Number], default: [60, 30, 14, 7, 1], minItems: 1, maxItems: 12 })
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) @ArrayUnique() @Type(() => Number) @IsInt({ each: true }) @Min(1, { each: true }) @Max(365, { each: true })
  domainReminderDays?: number[];

  @ApiPropertyOptional({ default: true })
  @IsOptional() @IsBoolean()
  notifyCertificateExpiry?: boolean;

  @ApiPropertyOptional({ type: () => [CreateWebsitePageDto], maxItems: 50, description: "Only explicitly supplied pages are registered; no crawling occurs." })
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => CreateWebsitePageDto)
  pages?: CreateWebsitePageDto[];
}

export class UpdateWebsiteDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 160 })
  @IsOptional() @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) @IsString() @MinLength(1) @MaxLength(160)
  name?: string;

  @ApiPropertyOptional({ format: "uri", maxLength: 2048 })
  @IsOptional() @IsString() @MinLength(1) @MaxLength(2048)
  rootUrl?: string;

  @ApiPropertyOptional({ maxLength: 10000, nullable: true })
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) @IsString() @MaxLength(10000)
  description?: string | null;

  @ApiPropertyOptional({ enum: [true], description: "Required and true when changing the root URL." })
  @IsOptional() @IsBoolean()
  authorizationAcknowledged?: boolean;

  @ApiPropertyOptional({ maxLength: 512 })
  @IsOptional() @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) @IsString() @MaxLength(512)
  authorizationReference?: string;

  @ApiPropertyOptional({ description: "Pause or resume the website configuration." })
  @IsOptional() @IsBoolean()
  monitoringEnabled?: boolean;
}

export class WebsiteListQueryDto {
  @ApiPropertyOptional({ maxLength: 160 })
  @IsOptional() @IsString() @MaxLength(160)
  search?: string;

  @ApiPropertyOptional({ enum: ["ALL", "ACTIVE", "PAUSED", "ARCHIVED"], default: "ALL" })
  @IsOptional() @IsIn(["ALL", "ACTIVE", "PAUSED", "ARCHIVED"])
  status?: "ALL" | "ACTIVE" | "PAUSED" | "ARCHIVED";

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  pageSize?: number;
}

export class UpdateWebsiteMonitoringDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional() @IsBoolean()
  domainMonitoringEnabled?: boolean;

  @ApiPropertyOptional({ enum: DOMAIN_INTERVALS, default: 1440 })
  @IsOptional() @Type(() => Number) @IsIn(DOMAIN_INTERVALS)
  domainIntervalMinutes?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional() @IsBoolean()
  certificateMonitoringEnabled?: boolean;

  @ApiPropertyOptional({ enum: DOMAIN_INTERVALS, default: 1440 })
  @IsOptional() @Type(() => Number) @IsIn(DOMAIN_INTERVALS)
  certificateIntervalMinutes?: number;

  @ApiPropertyOptional({ maxLength: 64, description: "IANA timezone name." })
  @IsOptional() @IsString() @MaxLength(64)
  monitoringTimezone?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional() @IsBoolean()
  notifyDomainExpiry?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional() @IsBoolean()
  notifyCertificateExpiry?: boolean;

  @ApiPropertyOptional({ type: [Number], default: [60, 30, 14, 7, 1], minItems: 1, maxItems: 12, description: "Days before expiry that create deduplicated notification events. Each value must be between 1 and 365." })
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) @ArrayUnique() @Type(() => Number) @IsInt({ each: true }) @Min(1, { each: true }) @Max(365, { each: true })
  domainReminderDays?: number[];
}

export class UpdateWebsitePageDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 160 })
  @IsOptional() @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) @IsString() @MinLength(1) @MaxLength(160)
  name?: string;

  @ApiPropertyOptional({ format: "uri", maxLength: 2048 })
  @IsOptional() @IsString() @MinLength(1) @MaxLength(2048)
  url?: string;

  @ApiPropertyOptional()
  @IsOptional() @IsBoolean()
  enabled?: boolean;
}

export class CustomViewportDto {
  @ApiProperty({ minLength: 1, maxLength: 120 })
  @IsString() @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) @MinLength(1) @MaxLength(120)
  name!: string;

  @ApiProperty({ minimum: 320, maximum: 2560 })
  @Type(() => Number) @IsInt() @Min(320) @Max(2560)
  width!: number;

  @ApiProperty({ minimum: 480, maximum: 4000 })
  @Type(() => Number) @IsInt() @Min(480) @Max(4000)
  height!: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 3, default: 1 })
  @IsOptional() @Type(() => Number) @IsNumber({ allowNaN: false, allowInfinity: false }) @Min(1) @Max(3)
  deviceScaleFactor?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional() @IsBoolean()
  isMobile?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional() @IsBoolean()
  hasTouch?: boolean;
}

export class CreateMaintenanceWindowDto {
  @ApiProperty({ minLength: 1, maxLength: 160 })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) @IsString() @MinLength(1) @MaxLength(160)
  name!: string;

  @ApiProperty({ format: "date-time" })
  @IsDateString()
  startsAt!: string;

  @ApiProperty({ format: "date-time" })
  @IsDateString()
  endsAt!: string;

  @ApiProperty({ maxLength: 64, description: "IANA timezone name." })
  @IsString() @MinLength(1) @MaxLength(64)
  timezone!: string;
}

export class UpdateMaintenanceWindowDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 160 })
  @IsOptional() @Transform(({ value }) => (typeof value === "string" ? value.trim() : value)) @IsString() @MinLength(1) @MaxLength(160)
  name?: string;

  @ApiPropertyOptional({ format: "date-time" })
  @IsOptional() @IsDateString()
  startsAt?: string;

  @ApiPropertyOptional({ format: "date-time" })
  @IsOptional() @IsDateString()
  endsAt?: string;

  @ApiPropertyOptional({ maxLength: 64, description: "IANA timezone name." })
  @IsOptional() @IsString() @MinLength(1) @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional()
  @IsOptional() @IsBoolean()
  enabled?: boolean;
}
