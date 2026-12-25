import { PNG } from "pngjs";

export function generatedPng(width = 1, height = 1): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (width * y + x) * 4;
      png.data[offset] = (x * 31 + y * 17) % 256;
      png.data[offset + 1] = (x * 11 + y * 47) % 256;
      png.data[offset + 2] = (x * 59 + y * 7) % 256;
      png.data[offset + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}
