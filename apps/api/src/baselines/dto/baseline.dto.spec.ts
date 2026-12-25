import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { BaselineListQueryDto } from "./baseline.dto";

describe("BaselineListQueryDto", () => {
  it("rejects unsupported sort fields and directions", async () => {
    const query = plainToInstance(BaselineListQueryDto, { sortBy: "screenshot", sortOrder: "newest" });
    const errors = await validate(query);

    expect(errors.map(({ property }) => property).sort()).toEqual(["sortBy", "sortOrder"]);
  });
});
