import { IncidentSeverity, IncidentStatus, IncidentTimelineType, IncidentType, NotificationOutboxType } from "@sitesentinel/database";
import { openOrRecordIncident, resolveIncident } from "./incidents";

interface StoredIncident { id: string; workspaceId: string; websiteId: string; websitePageId: string | null; dedupeKey: string; type: string; severity: string; status: string; title: string; details: string | null; detectedAt: Date; lastSeenAt: Date | null; lastDetectedAt: Date; failureCount: number; occurrenceCount: number; resolvedAt: Date | null; resolvedById: string | null; }
interface StoredTimeline { id: string; incidentId: string; eventKey: string; type: string; summary: string; }
interface StoredOutbox { id: string; dedupeKey: string; type: string; incidentId: string; }

function createDatabase() {
  const incidents: StoredIncident[] = [];
  const timeline: StoredTimeline[] = [];
  const outbox: StoredOutbox[] = [];
  const tails = new Map<string, Promise<void>>();
  let sequence = 0;
  async function lock(key: string): Promise<() => void> {
    const previous = tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    tails.set(key, previous.then(() => current));
    await previous;
    return () => { release(); if (tails.get(key) === current) tails.delete(key); };
  }
  const transaction = async <T>(callback: (tx: any) => Promise<T>): Promise<T> => {
    const releases: Array<() => void> = [];
    const tx = {
      $executeRaw: async (_query: TemplateStringsArray, key: string) => { releases.push(await lock(key)); return 1; },
      incidentTimelineEvent: {
        findUnique: async ({ where }: { where: { eventKey: string } }) => timeline.find((event) => event.eventKey === where.eventKey) ?? null,
        create: async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `timeline-${++sequence}`, incidentId: data.incidentId as string, eventKey: data.eventKey as string, type: data.type as string, summary: data.summary as string }; timeline.push(row); return row; },
      },
      incident: {
        findFirst: async ({ where }: { where: { dedupeKey: string; status: { in: string[] } } }) => incidents.find((row) => row.dedupeKey === where.dedupeKey && where.status.in.includes(row.status)) ?? null,
        findMany: async ({ where }: { where: { dedupeKey: { startsWith: string }; status: { in: string[] } } }) => incidents.filter((row) => row.dedupeKey.startsWith(where.dedupeKey.startsWith) && where.status.in.includes(row.status)),
        create: async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `incident-${++sequence}`, ...data } as unknown as StoredIncident; incidents.push(row); return row; },
        update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const row = incidents.find((item) => item.id === where.id)!;
          for (const [field, value] of Object.entries(data)) {
            if (value && typeof value === "object" && "increment" in value) (row as unknown as Record<string, unknown>)[field] = Number((row as unknown as Record<string, unknown>)[field]) + Number((value as { increment: number }).increment);
            else if (value !== undefined) (row as unknown as Record<string, unknown>)[field] = value;
          }
          return row;
        },
      },
      notificationOutboxEvent: {
        createMany: async ({ data }: { data: Array<Omit<StoredOutbox, "id">> }) => { for (const row of data) if (!outbox.some((existing) => existing.dedupeKey === row.dedupeKey)) outbox.push({ ...row, id: `outbox-${++sequence}` }); return { count: data.length }; },
      },
    };
    try { return await callback(tx); }
    finally { for (const release of releases.reverse()) release(); }
  };
  return { incidents, timeline, outbox, transaction };
}

const common = { workspaceId: "workspace-1", websiteId: "website-1", websitePageId: "page-1", type: IncidentType.WEBSITE_DOWN, severity: IncidentSeverity.CRITICAL, dedupeKey: "website-down:page:page-1", title: "Website down", summary: "HTTP check failed", detectedAt: new Date("2026-12-23T00:00:00.000Z") } as const;

describe("incident lifecycle helper", () => {
  it("creates an incident and suppresses duplicate delivery of the same logical event", async () => {
    const db = createDatabase();
    await db.transaction((tx) => openOrRecordIncident(tx, { ...common, eventKey: "check-1" }));
    await db.transaction((tx) => openOrRecordIncident(tx, { ...common, eventKey: "check-1" }));
    expect(db.incidents).toHaveLength(1);
    expect(db.incidents[0]?.occurrenceCount).toBe(1);
    expect(db.timeline.map((event) => event.type)).toEqual([IncidentTimelineType.OPENED]);
    expect(db.outbox.map((event) => event.type)).toEqual([NotificationOutboxType.INCIDENT_CREATED]);
  });

  it("records repeated conditions and resolves them with a durable recovery event", async () => {
    const db = createDatabase();
    await db.transaction((tx) => openOrRecordIncident(tx, { ...common, eventKey: "check-1" }));
    await db.transaction((tx) => openOrRecordIncident(tx, { ...common, eventKey: "check-2", detectedAt: new Date("2026-12-23T00:05:00.000Z") }));
    const resolved = await db.transaction((tx) => resolveIncident(tx, { dedupeKey: common.dedupeKey, eventKey: "recovery-1", summary: "Website recovered", resolvedAt: new Date("2026-12-23T00:06:00.000Z") }));
    expect(resolved).toBe(true);
    expect(db.incidents[0]?.status).toBe(IncidentStatus.RESOLVED);
    expect(db.incidents[0]?.occurrenceCount).toBe(2);
    expect(db.timeline.map((event) => event.type)).toEqual([IncidentTimelineType.OPENED, IncidentTimelineType.OCCURRED, IncidentTimelineType.RECOVERED]);
    expect(db.outbox.map((event) => event.type)).toEqual([NotificationOutboxType.INCIDENT_CREATED, NotificationOutboxType.INCIDENT_RECOVERED]);
  });

  it("serializes concurrent events and counts each unique logical check once", async () => {
    const db = createDatabase();
    await Promise.all(Array.from({ length: 20 }, (_, index) => db.transaction((tx) => openOrRecordIncident(tx, { ...common, eventKey: `concurrent-${index}`, detectedAt: new Date(1_800_000_000_000 + index) }))));
    expect(db.incidents).toHaveLength(1);
    expect(db.incidents[0]?.occurrenceCount).toBe(20);
    expect(db.timeline).toHaveLength(20);
    expect(db.outbox).toHaveLength(1);
  });

  it("does not count concurrent retries carrying the same event key twice", async () => {
    const db = createDatabase();
    await Promise.all(Array.from({ length: 8 }, () => db.transaction((tx) => openOrRecordIncident(tx, { ...common, eventKey: "same-check" }))));
    expect(db.incidents).toHaveLength(1);
    expect(db.incidents[0]?.occurrenceCount).toBe(1);
    expect(db.timeline).toHaveLength(1);
  });
});
