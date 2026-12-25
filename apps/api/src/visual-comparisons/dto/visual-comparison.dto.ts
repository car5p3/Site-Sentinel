import { Type } from "class-transformer";
import { IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";
import { ComparisonResult, VisualComparisonReviewStatus } from "@sitesentinel/database";

export class VisualComparisonListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
  @IsOptional() @IsEnum(ComparisonResult) result?: ComparisonResult;
  @IsOptional() @IsEnum(VisualComparisonReviewStatus) reviewStatus?: VisualComparisonReviewStatus;
  @IsOptional() @IsString() @MaxLength(160) search?: string;
  @IsOptional() @IsIn(["detectedAt", "changePercentage"]) sortBy: "detectedAt" | "changePercentage" = "detectedAt";
  @IsOptional() @IsIn(["asc", "desc"]) sortOrder: "asc" | "desc" = "desc";
}

export class ComparisonAcknowledgementDto {
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
