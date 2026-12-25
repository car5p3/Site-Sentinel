export function attachIncidentDelegates(db: Record<string, any>, store: object = {}): void {
  db.$executeRaw ??= async () => 1;
  const state = store as Record<string, any>;
  const incidents = (state.incidents ??= []) as Array<Record<string, any>>;
  const timeline = (state.timeline ??= []) as Array<Record<string, any>>;
  const outbox = (state.outbox ??= []) as Array<Record<string, any>>;
  db.incident = {
    findFirst: async ({ where }: any) => incidents.find((row) => row.dedupeKey === where.dedupeKey && (!where.status?.in || where.status.in.includes(row.status))) ?? null,
    findMany: async ({ where }: any) => incidents.filter((row) => row.dedupeKey.startsWith(where.dedupeKey.startsWith) && where.status.in.includes(row.status)).map((row) => ({ dedupeKey: row.dedupeKey })),
    create: async ({ data }: any) => { const row = { id: `incident-${incidents.length + 1}`, ...data }; incidents.push(row); return row; },
    update: async ({ where, data }: any) => {
      const row = incidents.find((item) => item.id === where.id)!;
      for (const [key, value] of Object.entries(data)) row[key] = value && typeof value === "object" && "increment" in value ? (row[key] ?? 0) + Number((value as { increment: number }).increment) : value;
      return row;
    },
  };
  db.incidentTimelineEvent = {
    findUnique: async ({ where }: any) => timeline.find((event) => event.eventKey === where.eventKey) ?? null,
    create: async ({ data }: any) => { const row = { id: `timeline-${timeline.length + 1}`, ...data }; timeline.push(row); return row; },
  };
  db.notificationOutboxEvent = {
    createMany: async ({ data }: any) => { for (const row of data) if (!outbox.some((item) => item.dedupeKey === row.dedupeKey)) outbox.push(row); return { count: data.length }; },
  };
}
