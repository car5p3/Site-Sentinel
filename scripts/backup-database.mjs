import { spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotEnv } from "dotenv";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

const workspace = resolve(fileURLToPath(new URL("..", import.meta.url)));
const outputDirectory = resolve(process.argv[2] ?? "");
if (process.env.NODE_ENV === "test") loadDotEnv({ path: resolve(workspace, ".env.test"), quiet: true });
const databaseUrl = process.env.DATABASE_URL ?? (process.env.NODE_ENV === "test" ? process.env.TEST_DATABASE_URL : undefined);
if (!databaseUrl || !["postgres:", "postgresql:"].includes(new URL(databaseUrl).protocol)) throw new Error("Set DATABASE_URL to the database that should be backed up.");
if (!process.argv[2]) throw new Error("Usage: npm run backup:database -- <directory-outside-the-repository>");
if (isInsideWorkspace(outputDirectory)) throw new Error("Database backups must be written outside the repository working tree.");

await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
const parsed = new URL(databaseUrl);
if (process.env.NODE_ENV === "test" && (parsed.hostname !== "127.0.0.1" || parsed.port !== "5433" || !/_test$/i.test(parsed.pathname))) throw new Error("Test backups are restricted to a loopback PostgreSQL database whose name ends in _test.");
const password = decodeURIComponent(parsed.password);
parsed.password = "";
const timestamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
const destination = resolve(outputDirectory, `sitesentinel-${parsed.pathname.slice(1)}-${timestamp}.dump`);
let result;
try {
  if (process.env.NODE_ENV === "test") {
    result = await runToFile("docker", ["compose", "--env-file", resolve(workspace, ".env.test"), "-f", resolve(workspace, "compose.test.yaml"), "exec", "-T", "postgres", "pg_dump", "--format=custom", "--no-owner", "--no-acl", "--username", decodeURIComponent(parsed.username), "--dbname", decodeURIComponent(parsed.pathname.slice(1))], process.env, destination);
  } else {
    result = await runToFile("pg_dump", ["--format=custom", "--no-owner", "--no-acl", `--dbname=${parsed.toString()}`], { ...process.env, ...(password ? { PGPASSWORD: password } : {}) }, destination);
  }
} catch (error) {
  await rm(destination, { force: true });
  throw error;
}
if (result !== 0) { await rm(destination, { force: true }); throw new Error(`pg_dump failed with exit code ${result}; the partial backup was removed.`); }
console.log(`Database backup written to ${destination}`);

function isInsideWorkspace(target) {
  const path = relative(workspace, target);
  return path === "" || (!path.startsWith(`..${sep}`) && path !== ".." && !path.startsWith(sep));
}

function runToFile(command, args, env, destination) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "inherit"] });
    const copied = pipeline(child.stdout, createWriteStream(destination, { flags: "wx", mode: 0o600 }));
    child.once("error", reject);
    child.once("close", (code) => { void copied.then(() => resolvePromise(code ?? 1), reject); });
  });
}
