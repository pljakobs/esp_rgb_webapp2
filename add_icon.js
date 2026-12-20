#!/usr/bin/env node
// Fetch a Material Symbols icon from the google/material-design-icons
// catalog into icons-src/ and regenerate the sprite.
//
// Usage:
//   node add_icon.js <name> [--style outlined|rounded|sharp] [--weight 400]
//                    [--fill] [--size 24] [--force]
//
// Examples:
//   node add_icon.js sync                       # outlined, weight 400, 24px
//   node add_icon.js sync --style rounded       # rounded variant
//   node add_icon.js thermostat --fill          # filled variant
//   node add_icon.js network_wifi --weight 500  # medium weight
//
// The icon name is the Material Symbols name (as shown on
// fonts.google.com/icons). Variants map to catalog file names like
//   <name>_<weight>px.svg            (outlined/rounded/sharp, no fill)
//   <name>_<weight>fill<grad>px.svg  (filled variants)
// This script tries the plain name first, then weight/fill combinations.

import fs from "fs";
import path from "path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_BASE =
  "https://raw.githubusercontent.com/google/material-design-icons/master/symbols/web";
const ICONS_DIR = path.resolve(__dirname, "icons-src");

function parseArgs(argv) {
  const args = {
    name: null,
    style: "outlined",
    weight: "400",
    fill: false,
    size: "24",
    force: false,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--style":
        args.style = argv[++i];
        break;
      case "--weight":
        args.weight = argv[++i];
        break;
      case "--fill":
        args.fill = true;
        break;
      case "--size":
        args.size = argv[++i];
        break;
      case "--force":
        args.force = true;
        break;
      default:
        positional.push(arg);
    }
  }
  if (positional.length > 0) args.name = positional[0];
  return args;
}

function candidateFileNames({ name, style, weight, fill, size }) {
  const dir = `materialsymbols${style}`;
  const fillPart = fill ? "fill1" : "";
  // The plain name is the default-weight file; weighted/filled variants use
  // suffixed names. Try the plain name first, then the weighted variant.
  const names = [`${name}_${size}px.svg`];
  if (weight !== "400" || fill) {
    names.push(`${name}_${weight}${fillPart}_${size}px.svg`);
  }
  return names.map((file) => `${dir}/${file}`);
}

async function fetchIcon(args) {
  const candidates = candidateFileNames(args);
  for (const candidate of candidates) {
    const url = `${CATALOG_BASE}/${args.name}/${candidate}`;
    const response = await fetch(url);
    if (response.ok) {
      const content = await response.text();
      if (!content.trimStart().startsWith("<svg")) {
        throw new Error(`Unexpected response for ${url}: not an SVG`);
      }
      return { url, content };
    }
  }
  return null;
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  if (!args.name || !/^[a-z0-9_]+$/.test(args.name)) {
    console.error(
      "Usage: node add_icon.js <name> [--style outlined|rounded|sharp] " +
        "[--weight 400] [--fill] [--size 24] [--force]",
    );
    console.error(
      "<name> is the Material Symbols icon name, e.g. 'sync', 'download', 'thermostat'.",
    );
    process.exit(1);
  }
  if (!["outlined", "rounded", "sharp"].includes(args.style)) {
    console.error(`Invalid --style '${args.style}' (outlined|rounded|sharp)`);
    process.exit(1);
  }

  const targetPath = path.join(ICONS_DIR, `${args.name}.svg`);
  if (fs.existsSync(targetPath) && !args.force) {
    console.error(
      `icons-src/${args.name}.svg already exists. Use --force to overwrite.`,
    );
    process.exit(1);
  }

  return fetchIcon(args).then((result) => {
    if (!result) {
      console.error(
        `Icon '${args.name}' (${args.style}, weight ${args.weight}${args.fill ? ", fill" : ""}) not found in the Material Symbols catalog.`,
      );
      console.error("Check the name at https://fonts.google.com/icons");
      process.exit(2);
    }

    fs.mkdirSync(ICONS_DIR, { recursive: true });
    fs.writeFileSync(targetPath, result.content);
    console.log(`✅ Downloaded ${args.name} from ${result.url}`);
    console.log(`   Saved to icons-src/${args.name}.svg`);

    console.log("Regenerating sprite...");
    execSync("node generate_icon_list.js", { stdio: "inherit" });
    console.log(`✅ Sprite regenerated. Symbol id: "${args.name}"`);
  });
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});