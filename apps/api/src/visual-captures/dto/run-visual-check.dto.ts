import { ApiPropertyOptional } from "@nestjs/swagger";
import { ArrayMaxSize, ArrayUnique, IsArray, IsOptional, IsUUID } from "class-validator";

export class RunVisualCheckDto {
  @ApiPropertyOptional({ type: [String], format: "uuid", maxItems: 8, description: "A subset of this page's saved viewport configuration. Omit to capture every configured viewport." })
  @IsOptional() @IsArray() @ArrayMaxSize(8) @ArrayUnique() @IsUUID("4", { each: true })
  viewportIds?: string[];
}
