import { SetMetadata } from "@nestjs/common";
import type { UserRole } from "@sitesentinel/database";
import { REQUIRED_ROLES_KEY } from "../auth.constants";

export const Roles = (...roles: UserRole[]) => SetMetadata(REQUIRED_ROLES_KEY, roles);
