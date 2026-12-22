import { Transform } from "class-transformer";
import { Equals, IsEmail, IsString, Matches, MaxLength, MinLength } from "class-validator";

export class RegisterDto {
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  displayName!: string;

  @Transform(({ value }) => (typeof value === "string" ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @IsString()
  @MinLength(12, { message: "Use 12 to 128 characters with uppercase and lowercase letters, a number, and a symbol." })
  @MaxLength(128, { message: "Password must be no longer than 128 characters." })
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/, {
    message: "Use uppercase and lowercase letters, a number, and a symbol.",
  })
  password!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  confirmPassword!: string;

  @Equals(true, { message: "You must accept the terms to create an account." })
  termsAccepted!: boolean;
}
