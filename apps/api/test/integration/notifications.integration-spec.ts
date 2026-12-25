import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import { ValidationPipe, type INestApplication } from "@nestjs/common";
import { PrismaService } from "@sitesentinel/database";
import { decryptNotificationConfig } from "@sitesentinel/monitoring";
import { MailService } from "../../src/mail/mail.service";
import { NotificationsQueueService } from "../../src/notifications/notifications-queue.service";
import { AppModule } from "../../src/app.module";
import request, { type Response } from "supertest";

const validPassword = "Correct!Horse42";
const trustedOrigin = "http://localhost:3000";
const mailMock = { sendPasswordReset: jest.fn<Promise<void>, [string, string, string]>(), logResetDeliveryFailure: jest.fn() };
const queueMock = { enqueueDelivery: jest.fn<Promise<void>, [string, number]>().mockResolvedValue(undefined) };

describe("notification channels and delivery API (integration)", () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let previousKey: string | undefined;
  const userEmails: string[] = [];

  beforeAll(async () => {
    previousKey = process.env.NOTIFICATION_ENCRYPTION_KEY;
    process.env.NOTIFICATION_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("hex");
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailService).useValue(mailMock)
      .overrideProvider(NotificationsQueueService).useValue(queueMock)
      .compile();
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

  afterAll(async () => {
    await app?.close();
    if (previousKey === undefined) delete process.env.NOTIFICATION_ENCRYPTION_KEY;
    else process.env.NOTIFICATION_ENCRYPTION_KEY = previousKey;
  });

  it("encrypts and masks provider secrets, scopes channel actions and preserves test delivery history", async () => {
    const owner = await register();
    const outsider = await register();
    const ownerCookie = cookieFrom(owner);
    const outsiderCookie = cookieFrom(outsider);
    expect((await request(app.getHttpServer()).get("/api/v1/notifications").set("Origin", trustedOrigin)).status).toBe(401);
    const ownerUser = await prisma.user.findUniqueOrThrow({ where: { email: owner.body.user.email }, select: { id: true } });
    const membership = await prisma.workspaceMembership.findFirstOrThrow({ where: { userId: ownerUser.id, role: "OWNER" }, select: { workspaceId: true } });
    const website = await prisma.website.create({ data: { workspaceId: membership.workspaceId, name: "Notification site", rootUrl: "https://notify.integration.example/", normalizedHost: "notify.integration.example" } });
    const webhook = "https://hooks.slack.com/services/T000/B000/private-token";
    const created = await request(app.getHttpServer()).post("/api/v1/notifications/channels").set("Origin", trustedOrigin).set("Cookie", ownerCookie).send({
      workspaceId: membership.workspaceId,
      name: "Operations Slack",
      provider: "SLACK",
      config: { webhookUrl: webhook },
      eventTypes: ["WEBSITE_OFFLINE", "WEBSITE_RECOVERED"],
      websiteIds: [website.id],
      cooldownSeconds: 120,
    });
    expect(created.status).toBe(201);
    expect(created.body.channel).toMatchObject({ provider: "SLACK", enabled: true, eventTypes: ["WEBSITE_OFFLINE", "WEBSITE_RECOVERED"], websites: [{ id: website.id }], configSummary: { endpointConfigured: true } });
    expect(JSON.stringify(created.body)).not.toContain(webhook);
    const channelId = created.body.channel.id as string;
    const stored = await prisma.notificationChannel.findUniqueOrThrow({ where: { id: channelId } });
    expect(stored.configCiphertext).not.toContain("private-token");
    expect(stored.configCiphertext).toMatch(/^v1\./);

    const settings = await request(app.getHttpServer()).get("/api/v1/notifications").set("Origin", trustedOrigin).set("Cookie", ownerCookie);
    expect(settings.status).toBe(200);
    expect(settings.body.channels).toHaveLength(1);
    expect((await request(app.getHttpServer()).get("/api/v1/notifications").set("Origin", trustedOrigin).set("Cookie", outsiderCookie)).body.channels).toHaveLength(0);
    expect((await request(app.getHttpServer()).post(`/api/v1/notifications/channels/${channelId}/test`).set("Origin", trustedOrigin).set("Cookie", outsiderCookie)).status).toBe(404);

    const updated = await request(app.getHttpServer()).patch(`/api/v1/notifications/channels/${channelId}`).set("Origin", trustedOrigin).set("Cookie", ownerCookie).send({ name: "Operations Slack updated", eventTypes: ["VISUAL_CHANGE"], websiteIds: [website.id], cooldownSeconds: 60 });
    expect(updated.status).toBe(200);
    expect(updated.body.channel).toMatchObject({ name: "Operations Slack updated", eventTypes: ["VISUAL_CHANGE"], cooldownSeconds: 60, websites: [{ id: website.id }] });
    expect(JSON.stringify(updated.body)).not.toContain(webhook);

    const generic = await request(app.getHttpServer()).post("/api/v1/notifications/channels").set("Origin", trustedOrigin).set("Cookie", ownerCookie).send({ workspaceId: membership.workspaceId, name: "Operations webhook", provider: "WEBHOOK", config: { webhookUrl: "https://hooks.example.com/notify", headers: { Authorization: "Bearer generic-private-token" } }, eventTypes: ["KEYWORD_MISSING"], websiteIds: [website.id] });
    expect(generic.status).toBe(201);
    const genericChannelId = generic.body.channel.id as string;
    const genericUpdate = await request(app.getHttpServer()).patch(`/api/v1/notifications/channels/${genericChannelId}`).set("Origin", trustedOrigin).set("Cookie", ownerCookie).send({ config: { webhookUrl: "" }, cooldownSeconds: 90 });
    expect(genericUpdate.status).toBe(200);
    expect(JSON.stringify(genericUpdate.body)).not.toContain("generic-private-token");
    const genericStored = await prisma.notificationChannel.findUniqueOrThrow({ where: { id: genericChannelId } });
    const genericConfig = decryptNotificationConfig(genericStored.configCiphertext, Buffer.alloc(32, 13), `sitesentinel-notification-channel:${membership.workspaceId}:${genericChannelId}`);
    expect(genericConfig.headers).toEqual({ Authorization: "Bearer generic-private-token" });

    const testRequest = await request(app.getHttpServer()).post(`/api/v1/notifications/channels/${channelId}/test`).set("Origin", trustedOrigin).set("Cookie", ownerCookie);
    expect(testRequest.status).toBe(202);
    expect(queueMock.enqueueDelivery).toHaveBeenCalledWith(testRequest.body.deliveryId, 0);
    const history = await request(app.getHttpServer()).get("/api/v1/notifications/deliveries").set("Origin", trustedOrigin).set("Cookie", ownerCookie);
    expect(history.status).toBe(200);
    expect(history.body.deliveries[0]).toMatchObject({ eventType: "TEST", status: "PENDING", channel: { id: channelId }, website: null });
    expect((await request(app.getHttpServer()).get("/api/v1/notifications/deliveries").set("Origin", trustedOrigin).set("Cookie", outsiderCookie)).body.total).toBe(0);

    const testDeliveryId = testRequest.body.deliveryId as string;
    await prisma.notificationDelivery.update({ where: { id: testDeliveryId }, data: { status: "FAILED", errorCode: "WEBHOOK_HTTP_503" } });
    const retry = await request(app.getHttpServer()).post(`/api/v1/notifications/deliveries/${testDeliveryId}/retry`).set("Origin", trustedOrigin).set("Cookie", ownerCookie);
    expect(retry.status).toBe(202);
    expect(retry.body).toMatchObject({ status: "PENDING", retryGeneration: 1 });
    expect(queueMock.enqueueDelivery).toHaveBeenCalledWith(testDeliveryId, 1);

    await prisma.workspaceMembership.create({ data: { workspaceId: membership.workspaceId, userId: (await prisma.user.findUniqueOrThrow({ where: { email: outsider.body.user.email }, select: { id: true } })).id, role: "VIEWER" } });
    expect((await request(app.getHttpServer()).patch(`/api/v1/notifications/channels/${channelId}`).set("Origin", trustedOrigin).set("Cookie", outsiderCookie).send({ enabled: false })).status).toBe(403);
    expect((await request(app.getHttpServer()).post(`/api/v1/notifications/deliveries/${testDeliveryId}/retry`).set("Origin", trustedOrigin).set("Cookie", outsiderCookie)).status).toBe(403);
    expect((await request(app.getHttpServer()).patch(`/api/v1/notifications/channels/${channelId}`).set("Origin", trustedOrigin).set("Cookie", ownerCookie).send({ enabled: false })).status).toBe(200);
    expect((await request(app.getHttpServer()).delete(`/api/v1/notifications/channels/${channelId}`).set("Origin", trustedOrigin).set("Cookie", ownerCookie)).status).toBe(204);
    expect(await prisma.notificationDelivery.findFirst({ where: { notificationChannelId: null, workspaceId: membership.workspaceId, eventType: "TEST" } })).toMatchObject({ status: "SKIPPED", errorCode: "CHANNEL_REMOVED" });
  });

  async function register(): Promise<Response> {
    const email = `notification-${randomUUID()}@example.test`;
    userEmails.push(email);
    return request(app.getHttpServer()).post("/api/v1/auth/register").set("Origin", trustedOrigin).send({ displayName: "Notification Test", email, password: validPassword, confirmPassword: validPassword, termsAccepted: true });
  }
});

function cookieFrom(response: Response): string {
  const header = response.headers["set-cookie"] as unknown as string[] | undefined;
  if (!header?.length) throw new Error("Test registration did not return a session cookie.");
  return header[0]!.split(";")[0]!;
}

