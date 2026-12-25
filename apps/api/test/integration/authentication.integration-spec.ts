import { randomBytes } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import { PrismaService, UserRole } from "@sitesentinel/database";
import { hashOpaqueToken } from "../../src/auth/auth.security";
import { AppModule } from "../../src/app.module";
import { MailService } from "../../src/mail/mail.service";
import request, { type Response } from "supertest";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { DomainQueueService } from "../../src/domain-expiration/domain-queue.service";

const trustedOrigin = "http://localhost:3000";
const validPassword = "Correct!Horse42";
const mailMock = {
  sendPasswordReset: jest.fn<Promise<void>, [string, string, string]>(),
  logResetDeliveryFailure: jest.fn(),
};

describe("Authentication and authorization (integration)", () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let testClientIp = "198.51.100.1";
  const createdEmails: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService)
      .useValue(mailMock)
      .overrideProvider(DomainQueueService).useValue({ enqueue: jest.fn<Promise<void>, [string]>() })
      .compile();
    app = moduleRef.createNestApplication();
    app.getHttpAdapter().getInstance().set("trust proxy", 1);
    app.setGlobalPrefix("api/v1");
    app.enableCors({ origin: trustedOrigin, credentials: true });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    prisma = moduleRef.get(PrismaService);
    await app.init();
  });

  beforeEach(() => {
    testClientIp = randomBytes(4).join(".");
  });

  afterEach(async () => {
    if (!prisma) return;
    const users = await prisma.user.findMany({ where: { email: { in: createdEmails } }, select: { id: true } });
    const memberships = users.length
      ? await prisma.workspaceMembership.findMany({ where: { userId: { in: users.map(user => user.id) } }, select: { workspaceId: true } })
      : [];
    if (memberships.length) await prisma.workspace.deleteMany({ where: { id: { in: memberships.map(item => item.workspaceId) } } });
    if (createdEmails.length) await prisma.user.deleteMany({ where: { email: { in: createdEmails } } });
    createdEmails.length = 0;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it("registers a normalized USER account, creates its personal workspace and issues a session", async () => {
    const email = uniqueEmail();
    const response = await register(email.toUpperCase());
    expect(response.status).toBe(201);
    expect(response.body.user).toMatchObject({ email, displayName: "Test User", role: "USER" });
    expect(response.headers["set-cookie"]).toBeDefined();
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user).toMatchObject({ termsAcceptedAt: expect.any(Date), role: UserRole.USER });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    const cookie = cookieFrom(response);
    const sessionToken = cookie.split("=")[1]!;
    const session = await prisma.session.findUniqueOrThrow({ where: { tokenHash: tokenHash(sessionToken) } });
    expect(session.tokenHash).not.toBe(sessionToken);
    expect((await getWorkspaces(cookie)).body.workspaces).toHaveLength(1);
  });

  it("rejects duplicate registration and client-assigned administrator roles", async () => {
    const email = uniqueEmail();
    expect((await register(email)).status).toBe(201);
    expect((await register(email.toUpperCase())).status).toBe(409);
    const privileged = await register(uniqueEmail(), { role: "ADMIN" });
    expect(privileged.status).toBe(400);
    const weak = await register(uniqueEmail(), { password: "weakpassword", confirmPassword: "weakpassword" });
    expect(weak.status).toBe(400);
    const unaccepted = await register(uniqueEmail(), { termsAccepted: false });
    expect(unaccepted.status).toBe(400);
  });

  it("rejects invalid credentials and creates a working session on successful login", async () => {
    const email = uniqueEmail();
    await register(email);
    const invalid = await post("/auth/login", { email, password: "Wrong!Password42" });
    expect(invalid.status).toBe(401);
    expect(invalid.body.message).toBe("Email or password is incorrect.");

    const signedIn = await post("/auth/login", { email: ` ${email.toUpperCase()} `, password: validPassword });
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.user.email).toBe(email);
    expect(cookieFrom(signedIn)).toContain("sitesentinel_session=");
  });

  it("revokes the current session on logout", async () => {
    const signedUp = await register(uniqueEmail());
    const cookie = cookieFrom(signedUp);
    expect((await get("/auth/me", cookie)).status).toBe(200);
    expect((await post("/auth/logout", {}, cookie)).status).toBe(200);
    expect((await get("/auth/me", cookie)).status).toBe(401);
  });

  it("revokes every active session when the user signs out from all devices", async () => {
    const signedUp = await register(uniqueEmail());
    const firstCookie = cookieFrom(signedUp);
    const secondSession = await post("/auth/login", { email: signedUp.body.user.email, password: validPassword });
    const secondCookie = cookieFrom(secondSession);
    expect((await post("/auth/logout-all", {}, firstCookie)).status).toBe(200);
    expect((await get("/auth/me", firstCookie)).status).toBe(401);
    expect((await get("/auth/me", secondCookie)).status).toBe(401);
  });

  it("rate limits repeated login attempts for the same account", async () => {
    const email = uniqueEmail();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      statuses.push((await post("/auth/login", { email, password: "Wrong!Password42" })).status);
    }
    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[5]).toBe(429);
  });

  it("rejects expired sessions and unauthenticated API access", async () => {
    const signedUp = await register(uniqueEmail());
    const cookie = cookieFrom(signedUp);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: signedUp.body.user.email } });
    const token = cookie.split("=")[1];
    await prisma.session.update({ where: { tokenHash: tokenHash(token) }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await get("/auth/me", cookie)).status).toBe(401);
    expect((await getWorkspaces()).status).toBe(401);
    expect((await get("/admin/users")).status).toBe(401);
    expect(user.id).toBeTruthy();
  });

  it("revokes sessions after the idle timeout and records the expiry event", async () => {
    const signedUp = await register(uniqueEmail());
    const cookie = cookieFrom(signedUp);
    const token = cookie.split("=")[1]!;
    const session = await prisma.session.findUniqueOrThrow({ where: { tokenHash: tokenHash(token) }, select: { id: true, tokenHash: true } });
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } });
    expect((await get("/auth/me", cookie)).status).toBe(401);
    expect((await prisma.session.findUniqueOrThrow({ where: { id: session.id }, select: { revokedAt: true } })).revokedAt).toBeInstanceOf(Date);
    expect(await prisma.auditLog.findFirst({ where: { targetType: "Session", targetId: session.id, action: "AUTH_SESSION_IDLE_EXPIRED" } })).not.toBeNull();
  });

  it("rejects unsafe cookie-authenticated requests from an untrusted origin", async () => {
    const response = await request(app.getHttpServer())
      .post("/api/v1/auth/login")
      .set("Origin", "https://untrusted.example")
      .send({ email: "nobody@example.test", password: validPassword });
    expect(response.status).toBe(403);
  });

  it("limits administrators to ADMIN users and lets administrators list accounts", async () => {
    const signedUp = await register(uniqueEmail());
    const cookie = cookieFrom(signedUp);
    expect((await get("/admin/users", cookie)).status).toBe(403);
    await prisma.user.update({ where: { id: signedUp.body.user.id }, data: { role: UserRole.ADMIN } });
    const response = await get("/admin/users", cookie);
    expect(response.status).toBe(200);
    expect(response.body.users.some((user: { id: string }) => user.id === signedUp.body.user.id)).toBe(true);
  });

  it("only allows a user to open workspaces they belong to", async () => {
    const first = await register(uniqueEmail());
    const second = await register(uniqueEmail());
    const firstCookie = cookieFrom(first);
    const firstWorkspace = (await getWorkspaces(firstCookie)).body.workspaces[0];
    const secondWorkspace = (await getWorkspaces(cookieFrom(second))).body.workspaces[0];
    expect((await get(`/workspaces/${firstWorkspace.id}`, firstCookie)).status).toBe(200);
    expect((await get(`/workspaces/${secondWorkspace.id}`, firstCookie)).status).toBe(403);
  });

  it("uses a hashed, single-use password reset token and revokes sessions after reset", async () => {
    const signedUp = await register(uniqueEmail());
    const oldCookie = cookieFrom(signedUp);
    mailMock.sendPasswordReset.mockClear();
    await post("/auth/password/forgot", { email: signedUp.body.user.email });
    expect(mailMock.sendPasswordReset).toHaveBeenCalledTimes(1);
    const resetToken = mailMock.sendPasswordReset.mock.calls[0]?.[2];
    expect(resetToken).toBeTruthy();
    const storedUser = await prisma.user.findUniqueOrThrow({ where: { id: signedUp.body.user.id } });
    expect(storedUser.passwordResetTokenHash).toBe(tokenHash(resetToken!));
    expect(storedUser.passwordResetTokenHash).not.toBe(resetToken);

    const reset = await post("/auth/password/reset", {
      token: resetToken,
      newPassword: "New!Password567",
      confirmPassword: "New!Password567",
    });
    expect(reset.status).toBe(200);
    expect((await get("/auth/me", oldCookie)).status).toBe(401);
    expect((await post("/auth/password/reset", {
      token: resetToken,
      newPassword: "Next!Password678",
      confirmPassword: "Next!Password678",
    })).status).toBe(400);
    expect((await post("/auth/login", { email: signedUp.body.user.email, password: "New!Password567" })).status).toBe(200);
  });

  it("rejects an expired password reset token", async () => {
    const signedUp = await register(uniqueEmail());
    await post("/auth/password/forgot", { email: signedUp.body.user.email });
    const resetToken = mailMock.sendPasswordReset.mock.calls.at(-1)?.[2];
    expect(resetToken).toBeTruthy();
    await prisma.user.update({ where: { id: signedUp.body.user.id }, data: { passwordResetExpiresAt: new Date(Date.now() - 1000) } });
    const response = await post("/auth/password/reset", {
      token: resetToken,
      newPassword: "New!Password567",
      confirmPassword: "New!Password567",
    });
    expect(response.status).toBe(400);
    expect(response.body.message).toBe("This password reset link is invalid or expired.");
  });

  function uniqueEmail(): string {
    const email = `phase3-${crypto.randomUUID()}@example.test`;
    createdEmails.push(email);
    return email;
  }

  function tokenHash(token: string): string {
    return hashOpaqueToken(token, process.env.SESSION_SECRET ?? "integration-test-session-secret-only");
  }

  function register(email: string, extra: Record<string, unknown> = {}) {
    return post("/auth/register", {
      displayName: "Test User",
      email,
      password: validPassword,
      confirmPassword: validPassword,
      termsAccepted: true,
      ...extra,
    });
  }

  function post(path: string, body: Record<string, unknown>, cookie?: string): Promise<Response> {
    let call = request(app.getHttpServer()).post(`/api/v1${path}`).set("Origin", trustedOrigin).set("X-Forwarded-For", testClientIp).send(body);
    if (cookie) call = call.set("Cookie", cookie);
    return call;
  }

  function get(path: string, cookie?: string): Promise<Response> {
    let call = request(app.getHttpServer()).get(`/api/v1${path}`);
    if (cookie) call = call.set("Cookie", cookie);
    return call;
  }

  function getWorkspaces(cookie?: string): Promise<Response> {
    return get("/workspaces", cookie);
  }
});

function cookieFrom(response: Response): string {
  const header = response.headers["set-cookie"];
  const cookie = Array.isArray(header) ? header[0] : header;
  if (!cookie) throw new Error("Expected the API to set a session cookie.");
  return cookie.split(";")[0]!;
}
