import { expect, test } from "@playwright/test";

test("protected workspace pages redirect signed-out visitors to login", async ({ page }) => {
  await page.goto("/websites");
  await expect(page).toHaveURL(/\/login(?:\?.*)?$/);
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

test("all protected routes enforce the signed-in boundary", async ({ page }) => {
  const protectedRoutes = [
    "/",
    "/websites",
    "/websites/new",
    "/websites/demo-id",
    "/websites/demo-id/settings",
    "/visual-changes",
    "/comparisons/demo-id",
    "/baselines",
    "/uptime",
    "/domain-ssl",
    "/incidents",
    "/incidents/demo-id",
    "/notifications",
    "/history",
    "/settings",
    "/admin",
  ];

  for (const route of protectedRoutes) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/login(?:\?.*)?$/);
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  }
});

test("registration exposes the requested account fields and terms acknowledgement", async ({ page }) => {
  await page.goto("/register");
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByLabel("Full name")).toBeVisible();
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(page.getByLabel("Confirm password")).toBeVisible();
  await expect(page.getByRole("checkbox")).toBeVisible();
});
