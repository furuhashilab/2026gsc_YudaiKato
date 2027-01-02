#!/usr/bin/env node
// Convert an Osmosis polygon filter file (e.g. Geofabrik japan.poly) to WKT.
// Prints two lines: outer rings as MULTIPOLYGON, holes ("!" sections) as MULTIPOLYGON (or EMPTY).
// SQL then builds the extent as ST_Difference(outers, holes).
// Usage: node scripts/places/poly-to-wkt.mjs path/to/japan.poly
import { readFileSync } from "node:fs";

const path = process.argv[2];
if (!path) {
  console.error("usage: poly-to-wkt.mjs <file.poly>");
  process.exit(2);
}

const lines = readFileSync(path, "utf8").split(/\r?\n/).map((l) => l.trim());
const outers = [];
const holes = [];
let i = 1; // line 0 is the file name
while (i < lines.length) {
  const header = lines[i];
  if (header === "" ) { i++; continue; }
  if (header === "END") break;
  const isHole = header.startsWith("!");
  i++;
  const ring = [];
  while (i < lines.length && lines[i] !== "END") {
    if (lines[i] !== "") {
      const [lon, lat] = lines[i].split(/\s+/).map(Number);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
        throw new Error(`bad coordinate line ${i + 1}`);
      }
      ring.push(`${lon} ${lat}`);
    }
    i++;
  }
  i++; // skip section END
  if (ring.length < 3) throw new Error("ring with fewer than 3 points");
  if (ring[0] !== ring[ring.length - 1]) ring.push(ring[0]);
  (isHole ? holes : outers).push(`((${ring.join(",")}))`);
}
if (outers.length === 0) throw new Error("no outer ring");
const mp = (rs) => (rs.length ? `MULTIPOLYGON(${rs.join(",")})` : "MULTIPOLYGON EMPTY");
console.log(mp(outers));
console.log(mp(holes));
