import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";

export const ANALYTICS_RANGES = ["24h", "7d", "30d", "90d"] as const;
export type AnalyticsRange = typeof ANALYTICS_RANGES[number];
export const WEBSITE_OVERVIEW_SORTS = ["name", "status", "uptime", "responseTime", "visualChange", "domainExpiry", "sslExpiry", "lastCheck", "nextCheck"] as const;
export type WebsiteOverviewSort = typeof WEBSITE_OVERVIEW_SORTS[number];
export const WEBSITE_OVERVIEW_FILTERS = ["UP", "DOWN", "UNKNOWN", "PAUSED", "ARCHIVED"] as const;

export class AnalyticsRangeQueryDto {
  @ApiPropertyOptional({ enum: ANALYTICS_RANGES, default: "7d", description: "Fixed range ending at the request time; all date bucketing uses UTC." })
  @IsOptional() @IsIn(ANALYTICS_RANGES) range: AnalyticsRange = "7d";
}

export class WebsiteOverviewQueryDto extends AnalyticsRangeQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 10 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 10;

  @ApiPropertyOptional({ maxLength: 160 })
  @IsOptional() @IsString() @MaxLength(160) search?: string;

  @ApiPropertyOptional({ enum: WEBSITE_OVERVIEW_FILTERS })
  @IsOptional() @IsIn(WEBSITE_OVERVIEW_FILTERS) status?: typeof WEBSITE_OVERVIEW_FILTERS[number];

  @ApiPropertyOptional({ enum: WEBSITE_OVERVIEW_SORTS, default: "name" })
  @IsOptional() @IsIn(WEBSITE_OVERVIEW_SORTS) sortBy: WebsiteOverviewSort = "name";

  @ApiPropertyOptional({ enum: ["asc", "desc"], default: "asc" })
  @IsOptional() @IsIn(["asc", "desc"]) sortOrder: "asc" | "desc" = "asc";
}
