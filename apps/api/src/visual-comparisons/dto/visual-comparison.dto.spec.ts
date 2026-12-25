import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { VisualComparisonListQueryDto } from "./visual-comparison.dto";

describe("VisualComparisonListQueryDto", () => {
  it("rejects unsupported sort fields and directions before the service query", async () => {
    const query = plainToInstance(VisualComparisonListQueryDto, { sortBy: "unsupported", sortOrder: "sideways" });
    const errors = await validate(query);

    expect(errors.map(({ property }) => property).sort()).toEqual(["sortBy", "sortOrder"]);
  });
});
