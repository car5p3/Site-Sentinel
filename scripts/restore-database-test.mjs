import { spawn } from "node:child_process";
import { Client } from "pg";
import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { resolve } from "node:path";
import { config as loadDotEnv } from "dotenv";

if (process.env.NODE_ENV === "test") loadDotEnv({ path: resolve(process.cwd(), ".env.test"), quiet: true });
const backupFile = process.argv[2];
const sourceUrl = process.env.TEST_DATABASE_URL;
const targetUrl = process.env.PHASE20_RESTORE_DATABASE_URL;
if (!backupFile || !sourceUrl || !targetUrl) throw new Error("Usage: TEST_DATABASE_URL=... PHASE20_RESTORE_DATABASE_URL=... node scripts/restore-database-test.mjs <custom-dump>");
await stat(backupFile);
const source = new URL(sourceUrl);
const target = new URL(targetUrl);
const sourceName = databaseName(source);
const targetName = databaseName(target);
if (source.hostname !== "127.0.0.1" || source.port !== "5433" || target.hostname !== "127.0.0.1" || target.port !== "5433") throw new Error("Restore rehearsals are restricted to the isolated loopback PostgreSQL test service on port 5433.");
if (!/_test$/i.test(sourceName) || !/(?:_test|_restore_test)$/i.test(targetName)) throw new Error("Restore rehearsals require separate source and target database names ending in _test.");
if (targetName === sourceName || targetName === databaseName(new URL(process.env.DATABASE_URL ?? sourceUrl))) throw new Error("Refusing to restore over the source or configured application database.");
if (target.hostname !== source.hostname || target.port !== source.port || target.username !== source.username) throw new Error("The restore target must use the same isolated test PostgreSQL service and role as the source.");
if (!/^[a-z][a-z0-9_]{0,62}$/i.test(targetName)) throw new Error("The restore database name contains unsupported characters.");

const admin = new URL(target);
admin.pathname = "/postgres";
const client = new Client({ connectionString: admin.toString() });
await client.connect();
try {
  const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [targetName]);
  if (exists.rowCount) throw new Error(`Refusing to overwrite existing restore database ${targetName}.`);
  await client.query(`CREATE DATABASE "${targetName}"`);
} finally {
  await client.end();
}

let exitCode;
if (process.env.NODE_ENV === "test") {
  exitCode = await runFromFile("docker", ["compose", "--env-file", resolve(process.cwd(), ".env.test"), "-f", resolve(process.cwd(), "compose.test.yaml"), "exec", "-T", "postgres", "pg_restore", "--exit-on-error", "--no-owner", "--no-acl", "--username", decodeURIComponent(target.username), "--dbname", targetName], process.env, backupFile);
} else {
  const targetPassword = decodeURIComponent(target.password);
  target.password = "";
  exitCode = await runFromFile("pg_restore", ["--exit-on-error", "--no-owner", "--no-acl", `--dbname=${target.toString()}`], { ...process.env, ...(targetPassword ? { PGPASSWORD: targetPassword } : {}) }, backupFile);
}
if (exitCode !== 0) throw new Error(`pg_restore failed with exit code ${exitCode}; ${targetName} was left isolated for inspection and will not be overwritten.`);

const sourceCounts = await tableCounts(sourceUrl);
const restoredCounts = await tableCounts(new URL(targetUrl).toString());
for (const table of ["users", "websites", "screenshots", "baselines", "monitoring_jobs", "incidents"]) {
  if (sourceCounts[table] !== restoredCounts[table]) throw new Error(`Restore count mismatch for ${table}: source=${sourceCounts[table]} restored=${restoredCounts[table]}.`);
}
console.log(JSON.stringify({ restoredDatabase: targetName, counts: restoredCounts, comparedTables: Object.keys(restoredCounts) }));

function databaseName(url) { return decodeURIComponent(url.pathname.replace(/^\//, "").split("/")[0] ?? ""); }

async function tableCounts(connectionString) {
  const connection = new Client({ connectionString });
  await connection.connect();
  try {
    const result = await connection.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name IN ('users','websites','screenshots','baselines','monitoring_jobs','incidents')`);
    const counts = {};
    for (const { table_name } of result.rows) {
      const row = await connection.query(`SELECT count(*)::text AS count FROM "${table_name}"`);
      counts[table_name] = Number(row.rows[0].count);
    }
    for (const table of ["users", "websites", "screenshots", "baselines", "monitoring_jobs", "incidents"]) counts[table] ??= 0;
    return counts;
  } finally {
    await connection.end();
  }
}

function runFromFile(command, args, env, backupFile) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { env, stdio: ["pipe", "ignore", "inherit"] });
    const copied = pipeline(createReadStream(backupFile), child.stdin);
    child.once("error", reject);
    child.once("close", (code) => { void copied.then(() => resolvePromise(code ?? 1), reject); });
  });
}
