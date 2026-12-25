import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, relative } from "node:path";

const workspace = process.cwd();
const outputDirectory = resolve(process.env.PHASE20_COVERAGE_DIR ?? "/tmp/sitesentinel-phase20-coverage");
await mkdir(outputDirectory, { recursive: true });
const projects = [
  { name: "api", directory: "apps/api", config: "jest.config.ts", files: ["src/{auth,websites,baselines,uptime,domain-expiration,certificates,incidents,notifications,monitoring-jobs,security,storage}/**/*.service.ts"] },
  { name: "worker", directory: "apps/worker", config: "jest.config.ts", files: ["src/**/*processor.ts", "src/**/*scheduler.ts", "src/website-concurrency-gate.ts"] },
  { name: "monitoring", directory: "packages/monitoring", config: "jest.config.ts", files: ["src/{domain-registry,incidents,internal-request-auth,notification-secrets,outbound-url-security,uptime-http-check}.ts"] },
  { name: "storage", directory: "packages/storage", config: "jest.config.ts", files: ["src/{config,object-key,png,private-s3-object-storage}.ts"] },
  { name: "visual-comparison", directory: "packages/visual-comparison", config: "jest.config.ts", files: ["src/visual-comparison.ts"] },
];
const reports = [];
for (const project of projects) {
  const output = resolve(outputDirectory, project.name);
  const args = [resolve(workspace, "node_modules/jest/bin/jest.js"), "--config", project.config, "--runInBand", "--coverage", `--coverageDirectory=${output}`, "--coverageReporters=json", "--coverageReporters=json-summary", ...project.files.map((pattern) => `--collectCoverageFrom=${pattern}`)];
  const exitCode = await run(process.execPath, args, resolve(workspace, project.directory));
  if (exitCode !== 0) throw new Error(`${project.name} coverage suite failed with exit code ${exitCode}.`);
  const summary = JSON.parse(await readFile(resolve(output, "coverage-summary.json"), "utf8"));
  const full = JSON.parse(await readFile(resolve(output, "coverage-final.json"), "utf8"));
  const uncoveredBranches = [];
  for (const [file, coverage] of Object.entries(full)) {
    for (const [branchId, counts] of Object.entries(coverage.b)) {
      const branch = coverage.branchMap[branchId];
      for (let index = 0; index < counts.length; index += 1) {
        if (counts[index] !== 0) continue;
        const location = branch.locations?.[index] ?? branch.loc;
        uncoveredBranches.push({ file: relative(workspace, file), line: location.start.line, type: branch.type, branch: index + 1 });
      }
    }
  }
  reports.push({ name: project.name, totals: summary.total, uncoveredBranches });
}

const aggregate = Object.fromEntries(["statements", "branches", "functions", "lines"].map((kind) => {
  const total = reports.reduce((sum, report) => sum + report.totals[kind].total, 0);
  const covered = reports.reduce((sum, report) => sum + report.totals[kind].covered, 0);
  return [kind, { total, covered, percent: total ? Number(((covered / total) * 100).toFixed(2)) : 100 }];
}));
const report = { generatedAt: new Date().toISOString(), targetStatementPercent: 80, targetMet: aggregate.statements.percent >= 80, aggregate, workspaces: reports.map(({ name, totals, uncoveredBranches }) => ({ name, totals, uncoveredBranchCount: uncoveredBranches.length, uncoveredBranches })) };
const reportFile = resolve(outputDirectory, "phase20-coverage-report.json");
await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
console.log(JSON.stringify({ reportFile, targetMet: report.targetMet, aggregate, workspaces: reports.map(({ name, totals, uncoveredBranches }) => ({ name, statements: totals.statements, branches: totals.branches, uncoveredBranchCount: uncoveredBranches.length })) }));

function run(command, args, cwd) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit", env: process.env });
    child.once("error", reject);
    child.once("exit", (code) => resolvePromise(code ?? 1));
  });
}
