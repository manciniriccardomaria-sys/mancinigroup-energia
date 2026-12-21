import { cp, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const pdfjs = dirname(require.resolve("pdfjs-dist/package.json"));
const output = new URL("../public/pdf-preview/", import.meta.url);

await mkdir(output, { recursive: true });
await Promise.all(["cmaps", "standard_fonts", "wasm"].map((directory) =>
  cp(join(pdfjs, directory), new URL(directory, output), { recursive: true })
));
