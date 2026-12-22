import { PNG } from "pngjs";
import { comparePngImages, noBaselineComparison } from "../src/visual-comparison";

const settings = { pixelThreshold: 0.1, alertThresholdPercent: 0.5 };

describe("Pixelmatch visual comparison", () => {
  it("returns UNCHANGED for identical deterministic PNG fixtures", () => {
    const input = image(40, 30, [255, 255, 255, 255]);

    const result = comparePngImages(input, input, settings);

    expect(result).toMatchObject({ result: "UNCHANGED", totalPixels: 1200, comparedPixels: 1200, ignoredPixels: 0, changedPixels: 0, changePercentage: 0, thresholdExceeded: false });
    expect(result.differencePng).toBeUndefined();
    expect(result.overlayPng).toBeUndefined();
    expect(noBaselineComparison()).toMatchObject({ result: "NO_BASELINE", pixelThreshold: 0.1, alertThresholdPercent: 0.5 });
  });

  it("detects a changed text-color block and generates PNG difference and overlay images", () => {
    const baseline = image(80, 50, [255, 255, 255, 255]);
    const current = rectangle(image(80, 50, [255, 255, 255, 255]), 21, 17, 10, 6, [25, 25, 25, 255]);

    const result = comparePngImages(baseline, current, settings);

    expect(result.result).toBe("CHANGED");
    expect(result.changedPixels).toBe(60);
    expect(result.changePercentage).toBeCloseTo((60 / 4000) * 100, 6);
    expect(result.thresholdExceeded).toBe(true);
    expect(result.differencePng).toBeDefined();
    expect(result.overlayPng).toBeDefined();
    const diffImage = PNG.sync.read(result.differencePng!);
    const overlayImage = PNG.sync.read(result.overlayPng!);
    expect(diffImage.width).toBe(80);
    expect(overlayImage.height).toBe(50);
    expect(diffImage.data.some((value, offset) => offset % 4 === 3 && value !== 0)).toBe(true);
    const highlightedOffset = (17 * overlayImage.width + 21) * 4;
    expect(overlayImage.data[highlightedOffset]).toBeGreaterThan(overlayImage.data[highlightedOffset + 1]!);
  });

  it("groups a missing button into an affected region", () => {
    const baseline = rectangle(image(64, 48, [255, 255, 255, 255]), 24, 16, 16, 12, [15, 40, 80, 255]);
    const current = image(64, 48, [255, 255, 255, 255]);

    const result = comparePngImages(baseline, current, settings);

    expect(result.changedPixels).toBe(192);
    expect(result.boundingBoxes).toHaveLength(1);
    const region = result.boundingBoxes[0]!;
    expect(region.x).toBeLessThanOrEqual(24);
    expect(region.y).toBeLessThanOrEqual(16);
    expect(region.x + region.width).toBeGreaterThanOrEqual(40);
    expect(region.y + region.height).toBeGreaterThanOrEqual(28);
  });

  it("clusters a shifted section and reports both the old and new location", () => {
    const baseline = rectangle(image(64, 48, [255, 255, 255, 255]), 8, 8, 16, 16, [0, 0, 0, 255]);
    const current = rectangle(image(64, 48, [255, 255, 255, 255]), 24, 8, 16, 16, [0, 0, 0, 255]);

    const result = comparePngImages(baseline, current, settings);

    expect(result.changedPixels).toBe(512);
    expect(result.boundingBoxes).toHaveLength(1);
    expect(result.boundingBoxes[0]).toMatchObject({ x: 8, y: 8, width: 32, height: 16 });
  });

  it("returns SIZE_MISMATCH without resizing or generating an artifact", () => {
    const baseline = image(32, 20, [255, 255, 255, 255]);
    const current = image(32, 21, [255, 255, 255, 255]);

    const result = comparePngImages(baseline, current, settings);

    expect(result).toMatchObject({ result: "SIZE_MISMATCH", baselineWidth: 32, baselineHeight: 20, currentWidth: 32, currentHeight: 21, errorCode: "IMAGE_DIMENSIONS_DIFFER" });
    expect(result.differencePng).toBeUndefined();
    expect(result.overlayPng).toBeUndefined();
    expect(PNG.sync.read(baseline).height).toBe(20);
    expect(PNG.sync.read(current).height).toBe(21);
  });

  it("excludes ignored dynamic regions from the denominator and changed count", () => {
    const baseline = image(40, 30, [255, 255, 255, 255]);
    const current = rectangle(image(40, 30, [255, 255, 255, 255]), 10, 8, 12, 8, [0, 0, 0, 255]);

    const result = comparePngImages(baseline, current, { ...settings, ignoredRegions: [[10, 8, 12, 8], [12, 10, 6, 6]] });

    expect(result).toMatchObject({ result: "UNCHANGED", totalPixels: 1200, ignoredPixels: 96, comparedPixels: 1104, changedPixels: 0, changePercentage: 0 });
  });

  it("reports a fully ignored image as a failed comparison", () => {
    const input = image(20, 20, [255, 255, 255, 255]);

    const result = comparePngImages(input, input, { ...settings, ignoredRegions: [[0, 0, 20, 20]] });

    expect(result).toMatchObject({ result: "COMPARISON_FAILED", totalPixels: 400, comparedPixels: 0, ignoredPixels: 400, errorCode: "FULLY_MASKED" });
  });

  it("distinguishes below-threshold and above-threshold changes", () => {
    const baseline = image(100, 100, [255, 255, 255, 255]);
    const smallChange = rectangle(image(100, 100, [255, 255, 255, 255]), 1, 1, 4, 5, [0, 0, 0, 255]);
    const largeChange = rectangle(image(100, 100, [255, 255, 255, 255]), 1, 1, 10, 8, [0, 0, 0, 255]);

    const within = comparePngImages(baseline, smallChange, settings);
    const changed = comparePngImages(baseline, largeChange, settings);

    expect(within).toMatchObject({ result: "WITHIN_TOLERANCE", changedPixels: 20, changePercentage: 0.2, thresholdExceeded: false });
    expect(changed).toMatchObject({ result: "CHANGED", changedPixels: 80, changePercentage: 0.8, thresholdExceeded: true });
  });

  it("classifies corrupt image bytes and invalid thresholds explicitly", () => {
    const valid = image(8, 8, [255, 255, 255, 255]);

    expect(comparePngImages(Buffer.from("not png"), valid, settings)).toMatchObject({ result: "COMPARISON_FAILED", errorCode: "INVALID_PNG_SIZE" });
    expect(comparePngImages(valid, valid, { ...settings, pixelThreshold: 1.5 })).toMatchObject({ result: "COMPARISON_FAILED", errorCode: "INVALID_PIXEL_THRESHOLD" });
  });
});

function image(width: number, height: number, color: [number, number, number, number]): Buffer {
  const png = new PNG({ width, height });
  for (let offset = 0; offset < png.data.length; offset += 4) {
    png.data[offset] = color[0];
    png.data[offset + 1] = color[1];
    png.data[offset + 2] = color[2];
    png.data[offset + 3] = color[3];
  }
  return PNG.sync.write(png);
}

function rectangle(pngBytes: Buffer, x: number, y: number, width: number, height: number, color: [number, number, number, number]): Buffer {
  const png = PNG.sync.read(pngBytes);
  for (let row = y; row < y + height; row += 1) {
    for (let column = x; column < x + width; column += 1) {
      const offset = (row * png.width + column) * 4;
      png.data[offset] = color[0];
      png.data[offset + 1] = color[1];
      png.data[offset + 2] = color[2];
      png.data[offset + 3] = color[3];
    }
  }
  return PNG.sync.write(png);
}
