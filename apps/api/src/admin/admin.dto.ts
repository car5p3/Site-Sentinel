import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from "class-validator";
import { UserRole } from "@sitesentinel/database";

export class AdminListQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 1_000_000, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000) page = 1;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 25 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 25;
  @ApiPropertyOptional({ maxLength: 160, description: "Case-insensitive search across the current record type." })
  @IsOptional() @IsString() @MaxLength(160) search?: string;
}

export class AdminAuditQueryDto extends AdminListQueryDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional() @IsString() @MaxLength(120) action?: string;
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional() @IsString() @MaxLength(120) targetType?: string;
}

export class AdminUserStatusDto {
  @ApiProperty({ description: "True suspends the account and revokes all active sessions; false reactivates it." })
  @IsBoolean() suspended!: boolean;
}
export class AdminUserRoleDto {
  @ApiProperty({ enum: UserRole })
  @IsEnum(UserRole) role!: UserRole;
}

export class AdminUserLimitsDto {
  @ApiProperty({ minimum: 1, maximum: 10_000, default: 20 })
  @Type(() => Number) @IsInt() @Min(1) @Max(10_000) maxWebsites!: number;
  @ApiProperty({ minimum: 1, maximum: 1_000, default: 50 })
  @Type(() => Number) @IsInt() @Min(1) @Max(1_000) maxPagesPerWebsite!: number;
  @ApiProperty({ minimum: 1, maximum: 100_000, default: 100 })
  @Type(() => Number) @IsInt() @Min(1) @Max(100_000) maxActiveSchedules!: number;
}

export class AdminWebsiteStatusDto {
  @ApiProperty({ description: "True pauses monitoring. False resumes a paused, previously authorized website." })
  @IsBoolean() suspended!: boolean;
}

export class AdminWebsiteLimitsDto {
  @ApiProperty({ pattern: "^\\d{1,16}$", description: "Storage quota in bytes. The accepted range is 10 MiB through 512 GiB." })
  @IsString() @Matches(/^\d{1,16}$/) storageQuotaBytes!: string;
}
