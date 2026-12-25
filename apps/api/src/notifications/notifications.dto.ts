import { DeliveryStatus, NotificationEventType, NotificationProvider } from "@sitesentinel/database";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from "class-validator";

export class CreateNotificationChannelDto {
  @ApiProperty({ format: "uuid" }) @IsUUID("4") workspaceId!: string;
  @ApiProperty({ maxLength: 160 }) @IsString() @MinLength(1) @MaxLength(160) name!: string;
  @ApiProperty({ enum: NotificationProvider }) @IsEnum(NotificationProvider) provider!: NotificationProvider;
  @ApiProperty({ type: "object", additionalProperties: true }) @IsObject() config!: Record<string, unknown>;
  @ApiProperty({ type: [String], enum: NotificationEventType, minItems: 1 }) @IsArray() @ArrayUnique() @ArrayMaxSize(20) @IsEnum(NotificationEventType, { each: true }) eventTypes!: NotificationEventType[];
  @ApiProperty({ type: [String], format: "uuid" }) @IsArray() @ArrayUnique() @ArrayMaxSize(100) @IsUUID("4", { each: true }) websiteIds!: string[];
  @ApiPropertyOptional({ minimum: 0, maximum: 86400, default: 300 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(86400) cooldownSeconds?: number;
}

export class UpdateNotificationChannelDto {
  @ApiPropertyOptional({ maxLength: 160 }) @IsOptional() @IsString() @MinLength(1) @MaxLength(160) name?: string;
  @ApiPropertyOptional({ type: "object", additionalProperties: true }) @IsOptional() @IsObject() config?: Record<string, unknown>;
  @ApiPropertyOptional({ enum: NotificationEventType, isArray: true }) @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(20) @IsEnum(NotificationEventType, { each: true }) eventTypes?: NotificationEventType[];
  @ApiPropertyOptional({ type: [String], format: "uuid" }) @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(100) @IsUUID("4", { each: true }) websiteIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional({ minimum: 0, maximum: 86400 }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(86400) cooldownSeconds?: number;
}

export class NotificationDeliveryQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize = 20;
  @ApiPropertyOptional({ enum: DeliveryStatus }) @IsOptional() @IsEnum(DeliveryStatus) status?: DeliveryStatus;
  @ApiPropertyOptional({ format: "uuid" }) @IsOptional() @IsUUID("4") websiteId?: string;
}
