import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const css = fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8");
const layout = fs.readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
const switcher = fs.readFileSync(path.join(root, "src/components/theme/city-theme-switcher.tsx"), "utf8");

for (const theme of ["atum", "wangdi", "danfeng", "geli"]) {
  if (theme !== "atum") assert.match(css, new RegExp(`data-city-theme=\\"${theme}\\"`), `missing ${theme} token`);
  assert.match(switcher, new RegExp(`id: \\"${theme}\\"`), `missing ${theme} switch option`);
}
for (const asset of ["hero-atum-generated-v1.png", "hero-wangdi-generated-v1.png", "hero-danfeng-generated-v2.png", "hero-geli-generated-v5.png"]) {
  assert.ok(fs.statSync(path.join(root, "public/assets", asset)).size > 100_000, `missing hero asset ${asset}`);
}
assert.match(css, /hero-wangdi-generated-v1\.png/);
assert.match(css, /hero-danfeng-generated-v2\.png/);
assert.match(css, /hero-geli-generated-v5\.png/);
assert.match(layout, /alliance:city-theme/);
console.log("city-theme test passed");
