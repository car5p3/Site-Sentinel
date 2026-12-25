import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsDateString, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";

export class DomainExpirationListQueryDto {
  @ApiPropertyOptional({ format: "uuid", description: "Restrict results to one accessible website." })
  @IsOptional() @IsUUID("4") websiteId?: string;

  @ApiPropertyOptional({ maxLength: 160 })
  @IsOptional() @IsString() @MaxLength(160)
  search?: string;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  pageSize?: number;
}

export class ManualDomainExpiryDto {
  @ApiProperty({ format: "date", description: "Manually verified registry expiration date. Date only means the end of that UTC date; timestamp values retain their exact time." })
  @IsDateString() @MaxLength(40)
  expiresAt!: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional() @IsString() @MaxLength(1000)
  note?: string;
}
