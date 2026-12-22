import { performance } from "node:perf_hooks";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

export const VISUAL_COMPARISON_RESULTS = [
  "NO_BASELINE",
  "UNCHANGED",
  "WITHIN_TOLERANCE",
  "CHANGED",
  "SIZE_MISMATCH",
  "COMPARISON_FAILED",
] as const;

export type VisualComparisonResult = (typeof VISUAL_COMPARISON_RESULTS)[number];
export type IgnoreRectangle = readonly [x: number, y: number, width: number, height: number];

export interface ChangedRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VisualComparisonOptions {
  pixelThreshold: number;
  alertThresholdPercent: number;
  ignoredRegions?: readonly IgnoreRectangle[];
  maxInputBytes?: number;
  maxWidth?: number;
  maxHeight?: number;
  maxPixels?: number;
  maxDurationMs?: number;
}

export interface VisualComparisonSummary {
  result: VisualComparisonResult;
  totalPixels: number | null;
  comparedPixels: number | null;
  ignoredPixels: number | null;
  changedPixels: number | null;
  changePercentage: number | null;
  comparisonDurationMs: number;
  thresholdExceeded: boolean;
  pixelThreshold: number;
  alertThresholdPercent: number;
  boundingBoxes: ChangedRegion[];
  boundingBoxesTruncated: boolean;
  errorCode: string | null;
  errorSummary: string | null;
  baselineWidth: number | null;
  baselineHeight: number | null;
  currentWidth: number | null;
  currentHeight: number | null;
}

export interface VisualComparisonOutput extends VisualComparisonSummary {
  differencePng?: Buffer;
  overlayPng?: Buffer;
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const defaultLimits = {
  maxInputBytes: 20 * 1024 * 1024,
  maxWidth: 7_680,
  maxHeight: 12_000,
  maxPixels: 6_000_000,
  maxDurationMs: 15_000,
};
const maximumIgnoreRegions = 128;
const regionCellSize = 8;
const maximumRegions = 100;

interface Dimensions { width: number; height: number; }

export function noBaselineComparison(pixelThreshold = 0.1, alertThresholdPercent = 0.5): VisualComparisonOutput {
  return {
    result: "NO_BASELINE",
    totalPixels: null,
    comparedPixels: null,
    ignoredPixels: null,
    changedPixels: null,
    changePercentage: null,
    comparisonDurationMs: 0,
    thresholdExceeded: false,
    pixelThreshold,
    alertThresholdPercent,
    boundingBoxes: [],
    boundingBoxesTruncated: false,
    errorCode: null,
    errorSummary: null,
    baselineWidth: null,
    baselineHeight: null,
    currentWidth: null,
    currentHeight: null,
  };
}

export function comparePngImages(
  baselineBytes: Uint8Array,
  currentBytes: Uint8Array,
  options: VisualComparisonOptions,
): VisualComparisonOutput {
  const startedAt = performance.now();
  const limits = { ...defaultLimits, ...options };
  const thresholdError = validateThresholds(options);
  if (thresholdError) return failed(thresholdError.code, thresholdError.message, options, startedAt);

  let baseline: PNG;
  let current: PNG;
  try {
    validatePngHeader(baselineBytes, limits);
    validatePngHeader(currentBytes, limits);
    baseline = PNG.sync.read(Buffer.from(baselineBytes), { checkCRC: true });
    current = PNG.sync.read(Buffer.from(currentBytes), { checkCRC: true });
  } catch (error) {
    const message = error instanceof ComparisonInputError ? error.message : "One or both stored images are not valid PNG files.";
    const code = error instanceof ComparisonInputError ? error.code : "INVALID_PNG";
    return failed(code, message, options, startedAt);
  }

  if (baseline.width !== current.width || baseline.height !== current.height) {
    return {
      ...baseSummary("SIZE_MISMATCH", options, elapsed(startedAt)),
      errorCode: "IMAGE_DIMENSIONS_DIFFER",
      errorSummary: `The approved baseline is ${baseline.width} × ${baseline.height}px and the current screenshot is ${current.width} × ${current.height}px.`,
      baselineWidth: baseline.width,
      baselineHeight: baseline.height,
      currentWidth: current.width,
      currentHeight: current.height,
    };
  }

  const { width, height } = baseline;
  const totalPixels = width * height;
  const ignoredMask = new Uint8Array(totalPixels);
  let ignoredPixels = 0;
  const regions = options.ignoredRegions ?? [];
  if (!Array.isArray(regions) || regions.length > maximumIgnoreRegions) {
    return failed("INVALID_IGNORE_REGIONS", "The comparison contains too many ignored regions.", options, startedAt, { width, height });
  }
  try {
    for (const region of regions) ignoredPixels += ignoreRegion(region, width, height, ignoredMask, baseline.data, current.data);
  } catch {
    return failed("INVALID_IGNORE_REGIONS", "An ignored region has invalid coordinates.", options, startedAt, { width, height });
  }
  const comparedPixels = totalPixels - ignoredPixels;
  if (comparedPixels === 0) {
    return {
      ...baseSummary("COMPARISON_FAILED", options, elapsed(startedAt)),
      totalPixels,
      comparedPixels: 0,
      ignoredPixels,
      changedPixels: 0,
      errorCode: "FULLY_MASKED",
      errorSummary: "Every screenshot pixel is inside an ignored region, so no visual comparison can be made.",
      baselineWidth: width,
      baselineHeight: height,
      currentWidth: width,
      currentHeight: height,
    };
  }

  const difference = new PNG({ width, height });
  let changedPixels: number;
  try {
    changedPixels = pixelmatch(baseline.data, current.data, difference.data, width, height, {
      threshold: options.pixelThreshold,
      includeAA: false,
      diffMask: true,
      diffColor: [255, 0, 170],
    });
  } catch {
    return failed("PIXELMATCH_FAILED", "Pixelmatch could not process the stored screenshots.", options, startedAt, { width, height });
  }

  if (elapsed(startedAt) > limits.maxDurationMs) {
    return failed("COMPARISON_TIMEOUT", "The image comparison exceeded its CPU time limit.", options, startedAt, { width, height });
  }
  const changePercentage = (changedPixels / comparedPixels) * 100;
  const thresholdExceeded = changePercentage > options.alertThresholdPercent;
  const result: VisualComparisonResult = changedPixels === 0
    ? "UNCHANGED"
    : thresholdExceeded ? "CHANGED" : "WITHIN_TOLERANCE";
  const { regions: boundingBoxes, truncated: boundingBoxesTruncated } = clusterChangedPixels(difference.data, width, height);
  const overlay = changedPixels > 0 ? makeOverlay(baseline, current, difference) : undefined;
  const differencePng = changedPixels > 0 ? PNG.sync.write(difference, { deflateLevel: 6 }) : undefined;

  return {
    result,
    totalPixels,
    comparedPixels,
    ignoredPixels,
    changedPixels,
    changePercentage,
    comparisonDurationMs: elapsed(startedAt),
    thresholdExceeded,
    pixelThreshold: options.pixelThreshold,
    alertThresholdPercent: options.alertThresholdPercent,
    boundingBoxes,
    boundingBoxesTruncated,
    errorCode: null,
    errorSummary: null,
    baselineWidth: width,
    baselineHeight: height,
    currentWidth: width,
    currentHeight: height,
    ...(differencePng ? { differencePng } : {}),
    ...(overlay ? { overlayPng: PNG.sync.write(overlay, { deflateLevel: 6 }) } : {}),
  };
}

class ComparisonInputError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

function validatePngHeader(bytes: Uint8Array, limits: typeof defaultLimits): Dimensions {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 33 || bytes.byteLength > limits.maxInputBytes) {
    throw new ComparisonInputError("INVALID_PNG_SIZE", "A stored PNG has an invalid or excessive file size.");
  }
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!buffer.subarray(0, 8).equals(pngSignature) || buffer.toString("ascii", 12, 16) !== "IHDR") {
    throw new ComparisonInputError("INVALID_PNG", "A stored screenshot is not a PNG image.");
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height || width > limits.maxWidth || height > limits.maxHeight || width * height > limits.maxPixels) {
    throw new ComparisonInputError("IMAGE_RESOURCE_LIMIT", "A stored PNG exceeds the comparison dimension or pixel limit.");
  }
  return { width, height };
}

function validateThresholds(options: VisualComparisonOptions): { code: string; message: string } | null {
  if (!Number.isFinite(options.pixelThreshold) || options.pixelThreshold < 0 || options.pixelThreshold > 1) {
    return { code: "INVALID_PIXEL_THRESHOLD", message: "Pixel color sensitivity must be between 0 and 1." };
  }
  if (!Number.isFinite(options.alertThresholdPercent) || options.alertThresholdPercent < 0 || options.alertThresholdPercent > 100) {
    return { code: "INVALID_ALERT_THRESHOLD", message: "The visual alert threshold must be between 0 and 100 percent." };
  }
  return null;
}

function ignoreRegion(
  region: IgnoreRectangle,
  width: number,
  height: number,
  mask: Uint8Array,
  baseline: Uint8Array,
  current: Uint8Array,
): number {
  if (!Array.isArray(region) || region.length !== 4 || region.some((value) => !Number.isFinite(value))) throw new Error("Invalid rectangle.");
  const [x, y, rectangleWidth, rectangleHeight] = region;
  if (rectangleWidth <= 0 || rectangleHeight <= 0) throw new Error("Invalid rectangle.");
  const left = Math.max(0, Math.floor(x));
  const top = Math.max(0, Math.floor(y));
  const right = Math.min(width, Math.ceil(x + rectangleWidth));
  const bottom = Math.min(height, Math.ceil(y + rectangleHeight));
  let added = 0;
  for (let row = top; row < bottom; row += 1) {
    for (let column = left; column < right; column += 1) {
      const index = row * width + column;
      if (mask[index]) continue;
      mask[index] = 1;
      added += 1;
      const offset = index * 4;
      current[offset] = baseline[offset]!;
      current[offset + 1] = baseline[offset + 1]!;
      current[offset + 2] = baseline[offset + 2]!;
      current[offset + 3] = baseline[offset + 3]!;
    }
  }
  return added;
}

function clusterChangedPixels(data: Uint8Array, width: number, height: number): { regions: ChangedRegion[]; truncated: boolean } {
  const gridWidth = Math.ceil(width / regionCellSize);
  const gridHeight = Math.ceil(height / regionCellSize);
  const cellCount = gridWidth * gridHeight;
  const changedCells = new Uint8Array(cellCount);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] !== 0) changedCells[Math.floor(y / regionCellSize) * gridWidth + Math.floor(x / regionCellSize)] = 1;
    }
  }

  const visited = new Uint8Array(cellCount);
  const queue = new Uint32Array(cellCount);
  const regions: ChangedRegion[] = [];
  let overflow: ChangedRegion | undefined;
  for (let origin = 0; origin < cellCount; origin += 1) {
    if (!changedCells[origin] || visited[origin]) continue;
    let read = 0;
    let write = 0;
    queue[write++] = origin;
    visited[origin] = 1;
    let minX = gridWidth;
    let minY = gridHeight;
    let maxX = 0;
    let maxY = 0;
    while (read < write) {
      const cell = queue[read++]!;
      const cellX = cell % gridWidth;
      const cellY = Math.floor(cell / gridWidth);
      minX = Math.min(minX, cellX);
      minY = Math.min(minY, cellY);
      maxX = Math.max(maxX, cellX);
      maxY = Math.max(maxY, cellY);
      for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
        for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
          if (offsetX === 0 && offsetY === 0) continue;
          const nextX = cellX + offsetX;
          const nextY = cellY + offsetY;
          if (nextX < 0 || nextY < 0 || nextX >= gridWidth || nextY >= gridHeight) continue;
          const next = nextY * gridWidth + nextX;
          if (!changedCells[next] || visited[next]) continue;
          visited[next] = 1;
          queue[write++] = next;
        }
      }
    }
    const box = {
      x: minX * regionCellSize,
      y: minY * regionCellSize,
      width: Math.min(width, (maxX + 1) * regionCellSize) - minX * regionCellSize,
      height: Math.min(height, (maxY + 1) * regionCellSize) - minY * regionCellSize,
    };
    if (regions.length < maximumRegions) regions.push(box);
    else {
      overflow = overflow ? union(overflow, box) : box;
    }
  }
  if (overflow && regions.length === maximumRegions) regions[maximumRegions - 1] = union(regions[maximumRegions - 1]!, overflow);
  return { regions, truncated: overflow !== undefined };
}

function makeOverlay(baseline: PNG, current: PNG, difference: PNG): PNG {
  const overlay = new PNG({ width: baseline.width, height: baseline.height });
  for (let offset = 0; offset < overlay.data.length; offset += 4) {
    const changed = difference.data[offset + 3] !== 0;
    for (let channel = 0; channel < 3; channel += 1) {
      const blended = (baseline.data[offset + channel]! + current.data[offset + channel]!) / 2;
      overlay.data[offset + channel] = changed
        ? Math.round(blended * 0.35 + (channel === 0 ? 255 : 0) * 0.65)
        : Math.round(blended);
    }
    overlay.data[offset + 3] = 255;
  }
  return overlay;
}

function baseSummary(result: VisualComparisonResult, options: VisualComparisonOptions, comparisonDurationMs: number): VisualComparisonSummary {
  return {
    result,
    totalPixels: null,
    comparedPixels: null,
    ignoredPixels: null,
    changedPixels: null,
    changePercentage: null,
    comparisonDurationMs,
    thresholdExceeded: false,
    pixelThreshold: options.pixelThreshold,
    alertThresholdPercent: options.alertThresholdPercent,
    boundingBoxes: [],
    boundingBoxesTruncated: false,
    errorCode: null,
    errorSummary: null,
    baselineWidth: null,
    baselineHeight: null,
    currentWidth: null,
    currentHeight: null,
  };
}

function failed(
  code: string,
  message: string,
  options: VisualComparisonOptions,
  startedAt: number,
  dimensions?: Dimensions,
): VisualComparisonOutput {
  return {
    ...baseSummary("COMPARISON_FAILED", options, elapsed(startedAt)),
    errorCode: code,
    errorSummary: message,
    baselineWidth: dimensions?.width ?? null,
    baselineHeight: dimensions?.height ?? null,
    currentWidth: dimensions?.width ?? null,
    currentHeight: dimensions?.height ?? null,
  };
}

function elapsed(startedAt: number): number { return Math.max(0, Math.round(performance.now() - startedAt)); }

function union(first: ChangedRegion, second: ChangedRegion): ChangedRegion {
  const x = Math.min(first.x, second.x);
  const y = Math.min(first.y, second.y);
  return {
    x,
    y,
    width: Math.max(first.x + first.width, second.x + second.width) - x,
    height: Math.max(first.y + first.height, second.y + second.height) - y,
  };
}
