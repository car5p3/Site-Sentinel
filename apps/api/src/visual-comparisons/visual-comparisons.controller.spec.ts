import { Test, type TestingModule } from "@nestjs/testing";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { VisualComparisonsController } from "./visual-comparisons.controller";
import { VisualComparisonsService } from "./visual-comparisons.service";

describe("VisualComparisonsController", () => {
  let app: INestApplication;
  let service: { get: jest.Mock };

  beforeAll(async () => {
    service = { get: jest.fn().mockImplementation((_user, id: string) => ({ comparison: { id }, images: {} })) };
    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [VisualComparisonsController],
      providers: [{ provide: VisualComparisonsService, useValue: service }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => { await app?.close(); });

  beforeEach(() => service.get.mockClear());

  it("accepts the deterministic UUID v5 used by visual comparisons", async () => {
    const comparisonId = "4fbaac0e-5bdd-5d3a-98b3-2d9e4ee07474";

    const response = await request(app.getHttpServer()).get(`/visual-comparisons/${comparisonId}`).expect(200);

    expect(response.body.comparison.id).toBe(comparisonId);
    expect(service.get).toHaveBeenCalledWith(undefined, comparisonId);
  });

  it("still rejects malformed comparison identifiers", async () => {
    await request(app.getHttpServer()).get("/visual-comparisons/not-a-uuid").expect(400);
    expect(service.get).not.toHaveBeenCalled();
  });
});
