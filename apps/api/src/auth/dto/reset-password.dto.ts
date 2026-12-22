import { IsString, Matches, MaxLength, MinLength } from "class-validator";

export class ResetPasswordDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/, { message: "This password reset link is invalid or expired." })
  token!: string;

  @IsString()
  @MinLength(12, { message: "Use 12 to 128 characters with uppercase and lowercase letters, a number, and a symbol." })
  @MaxLength(128, { message: "Password must be no longer than 128 characters." })
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/, {
    message: "Use uppercase and lowercase letters, a number, and a symbol.",
  })
  newPassword!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  confirmPassword!: string;
}
