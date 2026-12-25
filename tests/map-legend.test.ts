import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MAP_COLORS, MAP_LEGEND } from "../lib/command/map-colors";

describe("map legend colors", () => {
  it("uses the same hex values as the MapLibre markers and layers", () => {
    assert.equal(MAP_COLORS.calm, "#10b981");
    assert.equal(MAP_COLORS.critical, "#ef4444");
    assert.equal(MAP_COLORS.warning, "#f59e0b");
    assert.equal(MAP_COLORS.travel, "#06b6d4");
    assert.equal(MAP_COLORS.coverage, "#a855f7");
    assert.deepEqual(
      MAP_LEGEND.map((item) => item.color),
      [
        MAP_COLORS.calm,
        MAP_COLORS.critical,
        MAP_COLORS.warning,
        MAP_COLORS.travel,
        MAP_COLORS.coverage,
        MAP_COLORS.calm,
      ],
    );
    assert.equal(MAP_LEGEND.find((item) => item.id === "rings")?.halo, MAP_COLORS.critical);
  });

  it("keeps MapLibre layer paints on the shared legend hex table", () => {
    const source = readFileSync(new URL("../components/command/MapCanvas.tsx", import.meta.url), "utf8");
    assert.match(source, /"line-color": MAP_COLORS\.travel/);
    assert.match(source, /"fill-color": MAP_COLORS\.calm/);
    assert.match(source, /id: "geofence-rings"/);
    assert.match(source, /"line-dasharray": \[2, 2\]/);
    assert.match(source, /"fill-color": MAP_COLORS\.critical/);
    assert.match(source, /MAP_COLORS\.warning/);
    assert.doesNotMatch(source, /"#10b981"|"#ef4444"|"#f59e0b"|"#06b6d4"|"#a855f7"/);
  });
});
