import { Type } from "class-transformer";
import { IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";
import { BaselineStatus } from "@sitesentinel/database";

export class BaselineListQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
  @IsOptional() @IsEnum(BaselineStatus) status?: BaselineStatus;
  @IsOptional() @IsString() @MaxLength(160) search?: string;
  @IsOptional() @IsUUID("4") websiteId?: string;
  @IsOptional() @IsUUID("4") pageId?: string;
  @IsOptional() @IsUUID("4") viewportId?: string;
  @IsOptional() @IsIn(["createdAt", "version", "status"]) sortBy: "createdAt" | "version" | "status" = "createdAt";
  @IsOptional() @IsIn(["asc", "desc"]) sortOrder: "asc" | "desc" = "desc";
}

export class BaselineReviewNoteDto {
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class BaselineRejectionDto {
  @IsString() @MaxLength(1000) note!: string;
}
