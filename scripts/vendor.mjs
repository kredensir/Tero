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
console.log("Dependencias del frontend copiadas a app/vendor/");
