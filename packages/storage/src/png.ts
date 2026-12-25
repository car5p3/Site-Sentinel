import { PNG } from "pngjs";
import { storageLimitsFromEnvironment } from "./config";

export interface PngDimensions { width: number; height: number; }

export function validatePng(bytes: Buffer, limits = storageLimitsFromEnvironment()): PngDimensions {
  if (bytes.byteLength < 33 || bytes.byteLength > limits.maximumBytes) throw new Error("The PNG file size is outside the supported range.");
  if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error("Only valid PNG screenshots are accepted.");
  let image: PNG;
  try { image = PNG.sync.read(bytes); } catch { throw new Error("The PNG screenshot is corrupt or invalid."); }
  if (!Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 1 || image.height < 1
    || image.width > limits.maximumWidth || image.height > limits.maximumHeight || image.width * image.height > limits.maximumPixels) {
    throw new Error("The PNG screenshot dimensions exceed the supported limits.");
  }
  return { width: image.width, height: image.height };
}
