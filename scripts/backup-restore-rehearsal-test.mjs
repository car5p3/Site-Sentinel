import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import pg from "pg";
import { config as loadDotEnv } from "dotenv";

const workspace = process.cwd();
if (process.env.NODE_ENV === "test") loadDotEnv({ path: resolve(workspace, ".env.test"), quiet: true });
const sourceUrl = process.env.TEST_DATABASE_URL;
if (process.env.NODE_ENV !== "test" || !sourceUrl) throw new Error("Run this rehearsal only with NODE_ENV=test and TEST_DATABASE_URL.");
const source = new URL(sourceUrl);
const sourceName = databaseName(source);
if (source.hostname !== "127.0.0.1" || source.port !== "5433" || !/_test$/i.test(sourceName)) throw new Error("The source database must be the isolated loopback *_test database on port 5433.");

const id = randomUUID().replaceAll("-", "").slice(0, 12);
const targetName = `sitesentinel_p20_${id}_restore_test`;
const target = new URL(sourceUrl);
target.pathname = `/${targetName}`;
const storageKey = `phase20-backup-rehearsal/${id}.png`;
const marker = `phase20-backup-${id}`;
const fixture = { userId: randomUUID(), workspaceId: randomUUID(), websiteId: randomUUID(), pageId: randomUUID(), viewportId: randomUUID(), jobId: randomUUID(), screenshotId: randomUUID(), baselineId: randomUUID(), incidentId: randomUUID() };
const sourceClient = new pg.Client({ connectionString: sourceUrl });
const backupDirectory = await mkdtemp(join(tmpdir(), "sitesentinel-phase20-db-rehearsal-"));
let fixtureStarted = false;
let sourceConnected = false;

try {
  await sourceClient.connect();
  sourceConnected = true;
  await seedFixture(sourceClient, fixture, marker, storageKey);
  fixtureStarted = true;

  const backup = run(resolve(workspace, "scripts/backup-database.mjs"), [backupDirectory], process.env);
  if (backup.status !== 0) throw new Error(`Database backup failed with exit code ${backup.status}.`);
  const dump = backup.stdout.match(/Database backup written to (.+)/)?.[1]?.trim();
  if (!dump) throw new Error("The backup script did not report its dump path.");

  const restoreEnv = { ...process.env, PHASE20_RESTORE_DATABASE_URL: target.toString() };
  const restore = run(resolve(workspace, "scripts/restore-database-test.mjs"), [dump], restoreEnv);
  if (restore.status !== 0) throw new Error(`Database restore failed with exit code ${restore.status}.`);

  const targetClient = new pg.Client({ connectionString: target.toString() });
  await targetClient.connect();
  try {
    const checks = await verifyRestoredFixture(targetClient, fixture, marker, storageKey);
    if (Object.values(checks).some((count) => count !== 1)) throw new Error(`Restored fixture relationships did not match: ${JSON.stringify(checks)}.`);
    console.log(JSON.stringify({ rehearsal: "passed", sourceDatabase: sourceName, restoredDatabase: targetName, dump, checks, retainedRestoreDatabase: true }));
  } finally {
    await targetClient.end();
  }
} finally {
  if (fixtureStarted) await removeFixture(sourceClient, fixture, marker);
  if (sourceConnected) await sourceClient.end();
}

async function seedFixture(client, row, marker, objectKey) {
  await client.query("BEGIN");
  try {
    await client.query("INSERT INTO users (id, email, display_name, role, updated_at) VALUES ($1, $2, $3, 'USER', now())", [row.userId, `${marker}@example.test`, "Phase 20 backup fixture"]);
    await client.query("INSERT INTO workspaces (id, name, slug, updated_at) VALUES ($1, $2, $3, now())", [row.workspaceId, "Phase 20 backup fixture", marker]);
    await client.query("INSERT INTO workspace_memberships (workspace_id, user_id, role, updated_at) VALUES ($1, $2, 'OWNER', now())", [row.workspaceId, row.userId]);
    await client.query("INSERT INTO websites (id, workspace_id, created_by_id, name, root_url, normalized_host, updated_at) VALUES ($1, $2, $3, $4, $5, $6, now())", [row.websiteId, row.workspaceId, row.userId, "Phase 20 backup fixture", `https://${marker}.example.test/`, `${marker}.example.test`]);
    await client.query("INSERT INTO website_pages (id, website_id, name, url, normalized_url, updated_at) VALUES ($1, $2, 'Home', $3, $3, now())", [row.pageId, row.websiteId, `https://${marker}.example.test/`]);
    await client.query("INSERT INTO viewports (id, key, name, width, height, is_built_in, updated_at) VALUES ($1, $2, 'Phase 20 fixture', 800, 600, false, now())", [row.viewportId, marker]);
    await client.query("INSERT INTO monitoring_jobs (id, workspace_id, website_id, website_page_id, type, status, queue_name, dedupe_key, scheduled_for, finished_at, attempt_count, updated_at) VALUES ($1, $2, $3, $4, 'VISUAL', 'COMPLETED', 'phase20-backup-rehearsal', $5, now(), now(), 1, now())", [row.jobId, row.workspaceId, row.websiteId, row.pageId, marker]);
    await client.query("INSERT INTO screenshots (id, website_id, website_page_id, viewport_id, created_by_id, monitoring_job_id, storage_key, purpose, sha256, byte_size, width, height) VALUES ($1, $2, $3, $4, $5, $6, $7, 'BASELINE', $8, 48, 800, 600)", [row.screenshotId, row.websiteId, row.pageId, row.viewportId, row.userId, row.jobId, objectKey, "a".repeat(64)]);
    await client.query("INSERT INTO baselines (id, website_page_id, viewport_id, screenshot_id, capture_config_hash, version, status, approved_by_id, approved_at, updated_at) VALUES ($1, $2, $3, $4, $5, 1, 'ACTIVE', $6, now(), now())", [row.baselineId, row.pageId, row.viewportId, row.screenshotId, "b".repeat(64), row.userId]);
    await client.query("INSERT INTO incidents (id, workspace_id, website_id, website_page_id, type, dedupe_key, severity, status, title, last_detected_at, updated_at) VALUES ($1, $2, $3, $4, 'WEBSITE_DOWN', $5, 'HIGH', 'OPEN', 'Phase 20 backup fixture', now(), now())", [row.incidentId, row.workspaceId, row.websiteId, row.pageId, marker]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function verifyRestoredFixture(client, row, marker, objectKey) {
  const queries = {
    user: ["SELECT count(*)::int AS count FROM users WHERE id = $1 AND email = $2", [row.userId, `${marker}@example.test`]],
    website: ["SELECT count(*)::int AS count FROM websites WHERE id = $1 AND created_by_id = $2", [row.websiteId, row.userId]],
    screenshot: ["SELECT count(*)::int AS count FROM screenshots s JOIN website_pages p ON p.id = s.website_page_id AND p.website_id = s.website_id WHERE s.id = $1 AND s.storage_key = $2 AND s.website_id = $3", [row.screenshotId, objectKey, row.websiteId]],
    activeBaseline: ["SELECT count(*)::int AS count FROM baselines b JOIN screenshots s ON s.id = b.screenshot_id AND s.website_page_id = b.website_page_id AND s.viewport_id = b.viewport_id WHERE b.id = $1 AND b.status = 'ACTIVE' AND b.approved_by_id = $2 AND s.id = $3", [row.baselineId, row.userId, row.screenshotId]],
    monitoringJob: ["SELECT count(*)::int AS count FROM monitoring_jobs WHERE id = $1 AND website_id = $2 AND status = 'COMPLETED'", [row.jobId, row.websiteId]],
    incident: ["SELECT count(*)::int AS count FROM incidents WHERE id = $1 AND workspace_id = $2 AND website_id = $3", [row.incidentId, row.workspaceId, row.websiteId]],
  };
  const entries = [];
  for (const [key, [sql, values]] of Object.entries(queries)) entries.push([key, Number((await client.query(sql, values)).rows[0].count)]);
  return Object.fromEntries(entries);
}

async function removeFixture(client, row, marker) {
  await client.query("DELETE FROM workspaces WHERE id = $1", [row.workspaceId]);
  await client.query("DELETE FROM users WHERE id = $1 AND email = $2", [row.userId, `${marker}@example.test`]);
  await client.query("DELETE FROM viewports WHERE id = $1 AND key = $2", [row.viewportId, marker]);
  const remaining = await client.query("SELECT (SELECT count(*) FROM users WHERE id = $1) + (SELECT count(*) FROM workspaces WHERE id = $2) + (SELECT count(*) FROM websites WHERE id = $3) + (SELECT count(*) FROM viewports WHERE id = $4) AS count", [row.userId, row.workspaceId, row.websiteId, row.viewportId]);
  if (Number(remaining.rows[0].count) !== 0) throw new Error("The generated backup fixture could not be fully removed from the source test database.");
}

function databaseName(url) { return decodeURIComponent(url.pathname.replace(/^\//, "").split("/")[0] ?? ""); }

function run(script, args, env) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result;
}
