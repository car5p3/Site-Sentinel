import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";
import { Type } from "class-transformer";
import { ApiPropertyOptional } from "@nestjs/swagger";

const jobTypes = ["VISUAL", "UPTIME", "DOMAIN", "CERTIFICATE"] as const;
const jobStates = ["PENDING", "RUNNING", "COMPLETED", "FAILED", "RETRYING", "SKIPPED", "MISSED", "CANCELLED", "QUEUED", "ACTIVE"] as const;

export class MonitoringJobsQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 1_000_000, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000) page = 1;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
  @ApiPropertyOptional({ maxLength: 160 })
  @IsOptional() @IsString() @MaxLength(160) search?: string;
  @ApiPropertyOptional({ format: "uuid", description: "Restrict jobs to one accessible website." })
  @IsOptional() @IsUUID("4") websiteId?: string;
  @ApiPropertyOptional({ enum: jobTypes })
  @IsOptional() @IsIn(jobTypes) type?: typeof jobTypes[number];
  @ApiPropertyOptional({ enum: jobStates })
  @IsOptional() @IsIn(jobStates) status?: typeof jobStates[number];
}
