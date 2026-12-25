import { deliveryJobId } from "./notifications-queue.service";

describe("notification queue job identifiers", () => {
  it("uses a deterministic job id for each delivery retry generation", () => {
    expect(deliveryJobId("delivery-1", 0)).toBe("notification-delivery-1-r0");
    expect(deliveryJobId("delivery-1", 2)).toBe("notification-delivery-1-r2");
    expect(deliveryJobId("delivery-1", Number.NaN)).toBe("notification-delivery-1-r0");
  });
});
