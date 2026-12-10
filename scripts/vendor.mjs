import { cpSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const vendor = join(root, "app", "vendor");
mkdirSync(vendor, { recursive: true });

function copy(from, to) {
  const src = join(root, "node_modules", from);
  if (!existsSync(src)) {
    console.error(`No existe ${src}. Ejecuta "npm install" primero.`);
    process.exit(1);
  }
  mkdirSync(dirname(join(vendor, to)), { recursive: true });
  cpSync(src, join(vendor, to), { recursive: true });
}

copy("@xterm/xterm/lib/xterm.js", "xterm/xterm.js");
copy("@xterm/xterm/css/xterm.css", "xterm/xterm.css");
copy("@xterm/addon-fit/lib/addon-fit.js", "xterm/addon-fit.js");
copy("pdfjs-dist/build/pdf.min.mjs", "pdfjs/pdf.min.mjs");
copy("pdfjs-dist/build/pdf.worker.min.mjs", "pdfjs/pdf.worker.min.mjs");
copy("pdfjs-dist/LICENSE", "pdfjs/LICENSE");
copy("pdfjs-dist/standard_fonts", "pdfjs/standard_fonts");
copy("pdfjs-dist/cmaps", "pdfjs/cmaps");
copy("pdfjs-dist/wasm", "pdfjs/wasm");
copy("pdfjs-dist/iccs", "pdfjs/iccs");
console.log("Dependencias del frontend copiadas a app/vendor/");
