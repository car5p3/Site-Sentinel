import type { ConfigService } from "@nestjs/config";

const mockSet = jest.fn();
const mockEval = jest.fn();
const mockQuit = jest.fn();
jest.mock("ioredis", () => ({ __esModule: true, default: jest.fn().mockImplementation(() => ({ set: mockSet, eval: mockEval, quit: mockQuit })) }));

import { WebsiteConcurrencyGate } from "../src/website-concurrency-gate";

describe("WebsiteConcurrencyGate", () => {
  beforeEach(() => { jest.clearAllMocks(); mockSet.mockResolvedValue("OK"); mockEval.mockResolvedValue(1); });

  it("acquires, refreshes by token and releases a distributed website lease", async () => {
    const gate = new WebsiteConcurrencyGate(config({ PER_SITE_CONCURRENCY: "1" }));
    await expect(gate.run("website-id", async () => "checked")).resolves.toBe("checked");
    expect(mockSet).toHaveBeenCalledWith(expect.stringMatching(/^sitesentinel:monitoring:website:website-id:0$/), expect.any(String), "PX", 180000, "NX");
    expect(mockEval).toHaveBeenCalledWith(expect.stringContaining("del"), 1, expect.any(String), expect.any(String));
    await gate.onApplicationShutdown();
    expect(mockQuit).toHaveBeenCalledTimes(1);
  });

  it("does not run work when all configured per-site slots remain occupied", async () => {
    mockSet.mockResolvedValue(null);
    const gate = new WebsiteConcurrencyGate(config({ PER_SITE_CONCURRENCY: "2", SITE_CONCURRENCY_WAIT_MS: "100" }));
    const operation = jest.fn().mockResolvedValue(undefined);
    await expect(gate.run("website-id", operation)).rejects.toThrow("SITE_CONCURRENCY_LIMIT");
    expect(mockSet).toHaveBeenCalledTimes(2);
    expect(operation).not.toHaveBeenCalled();
    await gate.onApplicationShutdown();
  });
});

function config(values: Record<string, string>): ConfigService {
  return {
    getOrThrow: jest.fn().mockReturnValue("redis://127.0.0.1:6379/0"),
    get: jest.fn().mockImplementation((key: string, fallback: string) => values[key] ?? fallback),
  } as unknown as ConfigService;
}
