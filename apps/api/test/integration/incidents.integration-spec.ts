import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import { MailService } from "../../src/mail/mail.service";
import { AppModule } from "../../src/app.module";
import { PrismaService } from "@sitesentinel/database";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import request, { type Response } from "supertest";

const validPassword = "Correct!Horse42";
const trustedOrigin = "http://localhost:3000";
const mailMock = { sendPasswordReset: jest.fn<Promise<void>, [string, string, string]>(), logResetDeliveryFailure: jest.fn() };

describe("incident API (integration)", () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  const userEmails: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(MailService).useValue(mailMock).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api/v1");
    app.enableCors({ origin: trustedOrigin, credentials: true });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
    prisma = moduleRef.get(PrismaService);
    await app.init();
  });

  afterEach(async () => {
    if (!userEmails.length) return;
    const users = await prisma.user.findMany({ where: { email: { in: userEmails } }, select: { id: true } });
    if (users.length) {
      const memberships = await prisma.workspaceMembership.findMany({ where: { userId: { in: users.map((user) => user.id) } }, select: { workspaceId: true } });
      if (memberships.length) await prisma.workspace.deleteMany({ where: { id: { in: memberships.map(({ workspaceId }) => workspaceId) } } });
      await prisma.user.deleteMany({ where: { id: { in: users.map(({ id }) => id) } } });
    }
    userEmails.length = 0;
  });

  afterAll(async () => { await app?.close(); });

  it("lists, scopes, acknowledges and resolves incidents through authenticated endpoints", async () => {
    const owner = await register();
    const outsider = await register();
    const ownerCookie = cookieFrom(owner);
    const outsiderCookie = cookieFrom(outsider);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: owner.body.user.email }, select: { id: true } });
    const membership = await prisma.workspaceMembership.findFirstOrThrow({ where: { userId: user.id, role: "OWNER" }, select: { workspaceId: true } });
    const website = await prisma.website.create({ data: { workspaceId: membership.workspaceId, name: "Incident integration site", rootUrl: "https://incident.integration.example/", normalizedHost: "incident.integration.example" } });
    const incident = await prisma.incident.create({ data: {
      workspaceId: membership.workspaceId,
      websiteId: website.id,
      type: "WEBSITE_DOWN",
      severity: "CRITICAL",
      status: "OPEN",
      dedupeKey: `integration-incident:${randomUUID()}`,
      title: "Website availability check failed",
      details: "Three confirmed HTTP checks failed.",
      detectedAt: new Date(),
    } });

    expect((await get("/incidents")).status).toBe(401);
    const list = await get(`/incidents?severity=CRITICAL&status=OPEN&websiteId=${website.id}`, ownerCookie);
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ total: 1, incidents: [expect.objectContaining({ id: incident.id, type: "WEBSITE_DOWN", occurrenceCount: 1 })] });
    const detail = await get(`/incidents/${incident.id}`, ownerCookie);
    expect(detail.status).toBe(200);
    expect(detail.body.incident).toMatchObject({ id: incident.id, website: { id: website.id, name: website.name } });
    expect((await get(`/incidents/${incident.id}`, outsiderCookie)).status).toBe(404);

    await prisma.workspaceMembership.create({ data: { workspaceId: membership.workspaceId, userId: (await prisma.user.findUniqueOrThrow({ where: { email: outsider.body.user.email }, select: { id: true } })).id, role: "VIEWER" } });
    expect((await post(`/incidents/${incident.id}/acknowledge`, {}, outsiderCookie)).status).toBe(403);
    const acknowledged = await post(`/incidents/${incident.id}/acknowledge`, { note: "Investigating" }, ownerCookie);
    expect(acknowledged.status).toBe(202);
    expect(acknowledged.body.incident.status).toBe("ACKNOWLEDGED");
    expect(acknowledged.body.timeline.map((event: { type: string }) => event.type)).toContain("ACKNOWLEDGED");
    const resolved = await post(`/incidents/${incident.id}/resolve`, { note: "Site recovered" }, ownerCookie);
    expect(resolved.status).toBe(202);
    expect(resolved.body.incident.status).toBe("RESOLVED");
    expect(resolved.body.timeline.map((event: { type: string }) => event.type)).toContain("RESOLVED");
    expect(await prisma.notificationOutboxEvent.count({ where: { incidentId: incident.id, type: "INCIDENT_RECOVERED" } })).toBe(1);
  });

  async function register(): Promise<Response> {
    const email = `incident-${randomUUID()}@example.test`;
    userEmails.push(email);
    return request(app.getHttpServer()).post("/api/v1/auth/register").set("Origin", trustedOrigin).send({ displayName: "Incident Test", email, password: validPassword, confirmPassword: validPassword, termsAccepted: true });
  }
  async function get(path: string, cookie?: string): Promise<Response> { let call = request(app.getHttpServer()).get(`/api/v1${path}`).set("Origin", trustedOrigin); if (cookie) call = call.set("Cookie", cookie); return call; }
  async function post(path: string, body: Record<string, unknown>, cookie?: string): Promise<Response> { let call = request(app.getHttpServer()).post(`/api/v1${path}`).set("Origin", trustedOrigin).send(body); if (cookie) call = call.set("Cookie", cookie); return call; }
});

function cookieFrom(response: Response): string { const header = response.headers["set-cookie"] as unknown as string[] | undefined; if (!header?.length) throw new Error("Test registration did not return a session cookie."); return header[0]!.split(";")[0]!; }
