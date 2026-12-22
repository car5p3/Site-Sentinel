import "reflect-metadata";
import { confirm, input, password } from "@inquirer/prompts";
import { PrismaService, UserRole } from "@sitesentinel/database";
import { config as loadDotEnv } from "dotenv";
import { isEmail } from "class-validator";
import { resolve } from "node:path";
import { hashPassword, initialWorkspaceSlug, isStrongPassword, normalizeEmail, passwordRequirementsMessage } from "../auth/auth.security";

loadDotEnv({ path: resolve(process.cwd(), "../../.env") });

async function createInitialAdmin(): Promise<void> {
  const prisma = new PrismaService();
  try {
    await prisma.$connect();
    const adminCount = await prisma.user.count({ where: { role: UserRole.ADMIN } });
    if (adminCount > 0) throw new Error("An administrator already exists. This command only creates the initial administrator.");

    const displayName = await input({
      message: "Administrator full name",
      validate: (value) => (value.trim().length >= 2 && value.trim().length <= 160 ? true : "Enter a name between 2 and 160 characters."),
    });
    const email = normalizeEmail(
      await input({
        message: "Administrator email",
        validate: (value) => (isEmail(normalizeEmail(value)) ? true : "Enter a valid email address."),
      }),
    );
    const selectedPassword = await password({
      message: "Administrator password",
      mask: "*",
      validate: (value) => (isStrongPassword(value) ? true : passwordRequirementsMessage()),
    });
    const confirmedPassword = await password({ message: "Confirm administrator password", mask: "*" });
    if (selectedPassword !== confirmedPassword) throw new Error("Passwords do not match.");
    const acceptsTerms = await confirm({ message: "Confirm that you accept the SiteSentinel terms", default: false });
    if (!acceptsTerms) throw new Error("Administrator creation cancelled because terms were not accepted.");

    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) throw new Error("That email already belongs to an account. Choose an email that is not registered.");

    const now = new Date();
    const passwordHash = await hashPassword(selectedPassword);
    await prisma.$transaction(async (transaction) => {
      const user = await transaction.user.create({
        data: {
          email,
          displayName: displayName.trim(),
          passwordHash,
          role: UserRole.ADMIN,
          termsAcceptedAt: now,
        },
      });
      const workspace = await transaction.workspace.create({
        data: { name: `${user.displayName}'s workspace`.slice(0, 160), slug: initialWorkspaceSlug() },
      });
      await transaction.workspaceMembership.create({
        data: { workspaceId: workspace.id, userId: user.id, role: "OWNER" },
      });
    });

    console.info(`Created initial administrator account for ${email}. Sign in through the SiteSentinel login page.`);
  } finally {
    await prisma.$disconnect();
  }
}

void createInitialAdmin().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Administrator creation failed.");
  process.exitCode = 1;
});
