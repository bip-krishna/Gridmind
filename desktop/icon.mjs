import sharp from "sharp";
import path from "node:path";
import fs from "node:fs";

export async function makeIcon(folder, mac) {
  const sizes = mac ? [16, 32, 64, 128, 256, 512, 1024] : [16, 24, 32, 48, 64, 128, 256];
  const png = await Promise.all(sizes.map(width => sharp(path.join(import.meta.dirname, "icon.svg"))
    .resize(width, width).png().toBuffer()));
  const file = path.join(folder, mac ? "Gridmind.icns" : "Gridmind.ico");
  if (mac) {
    const chunks = png.map((image, index) => {
      const header = Buffer.alloc(8);
      header.write(["icp4", "icp5", "icp6", "ic07", "ic08", "ic09", "ic10"][index]);
      header.writeUInt32BE(image.length + 8, 4);
      return Buffer.concat([header, image]);
    });
    const result = Buffer.concat([Buffer.alloc(8), ...chunks]);
    result.write("icns");
    result.writeUInt32BE(result.length, 4);
    fs.writeFileSync(file, result);
  } else {
    const header = Buffer.alloc(6 + 16 * sizes.length);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(sizes.length, 4);
    let offset = header.length;
    png.forEach((image, index) => {
      const entry = 6 + 16 * index;
      header[entry] = header[entry + 1] = sizes[index] % 256;
      header.writeUInt16LE(1, entry + 4);
      header.writeUInt16LE(32, entry + 6);
      header.writeUInt32LE(image.length, entry + 8);
      header.writeUInt32LE(offset, entry + 12);
      offset += image.length;
    });
    fs.writeFileSync(file, Buffer.concat([header, ...png]));
  }
  return file;
}
