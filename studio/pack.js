import { readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const source = process.argv[2];
const target = fileURLToPath(new URL("../web/public/street/", import.meta.url));
const quality = { dusk: 58, far: 60, tint: 50, mask: 60, rooms: 56 };

let total = 0;
await Promise.all(
  readdirSync(source).map(async (file) => {
    const name = file.replace(".png", "");
    const picture = sharp(`${source}/${file}`);
    const grey = name.startsWith("lamp") || name === "rooms" || name === "mask";
    const ready = grey ? picture.extractChannel(0).toColourspace("b-w") : name === "far" ? picture : picture.removeAlpha();
    const path = `${target}${name}.avif`;
    await ready.avif({ quality: quality[name] ?? 52, effort: 5, chromaSubsampling: "4:4:4" }).toFile(path);
    const { size } = statSync(path);
    total += size;
    console.log(`${name.padEnd(8)} ${(size / 1024).toFixed(0)} KB`);
  }),
);
console.log(`total    ${(total / 1024).toFixed(0)} KB`);
