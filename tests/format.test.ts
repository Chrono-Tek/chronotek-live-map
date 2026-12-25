import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatDateTime,
  formatDuration,
  formatEventLine,
  formatHourLabel,
  formatSyncClock,
  formatTime,
  formatTimeRange,
  formatWorkDate,
  looksLikeRawTimestamp,
} from "../lib/format";
import { redactCoordinateText } from "../lib/command/privacy";

const NY = { timeZone: "America/New_York", today: "2026-12-23" };

describe("human-friendly Chronotek formatting", () => {
  it("parses 7-digit display timestamps without shifting the clock", () => {
    assert.equal(formatTime("2026-12-22T14:30:00.0000000", NY), "2:30 PM");
    assert.equal(formatDateTime("2026-12-22T13:26:00.0000000", NY), "Tue, Dec 22 · 1:26 PM");
    assert.equal(formatEventLine("2026-12-22T13:26:00.0000000", "Clock In", NY), "1:26 PM · Clock In");
    assert.equal(looksLikeRawTimestamp("1:26 PM · Clock In"), false);
  });

  it("formats work dates as Today, Tomorrow, or a weekday label", () => {
    assert.equal(formatWorkDate("2026-12-23", NY), "Today");
    assert.equal(formatWorkDate("2026-12-24", NY), "Tomorrow · Dec 24");
    assert.equal(formatWorkDate("2026-12-22", NY), "Tue, Dec 22");
  });

  it("formats same-day ranges and durations", () => {
    assert.equal(
      formatTimeRange("2026-12-22T14:30:00.0000000", "2026-12-22T16:30:00.0000000", NY),
      "Tue, Dec 22 · 2:30 – 4:30 PM",
    );
    assert.equal(
      formatTimeRange("2026-12-22T11:30:00.0000000", "2026-12-22T13:30:00.0000000", NY),
      "Tue, Dec 22 · 11:30 AM – 1:30 PM",
    );
    assert.equal(formatDuration(19), "19m");
    assert.equal(formatDuration(120), "2h");
    assert.equal(formatDuration(135), "2h 15m");
  });

  it("formats UTC instants in the region timezone and keeps 12-hour clocks", () => {
    assert.equal(formatTime("2026-12-22T18:26:00Z", NY), "1:26 PM");
    assert.equal(formatHourLabel(22), "10:00 PM");
    assert.match(formatSyncClock("America/New_York", new Date("2026-12-23T03:28:00Z")), /10:28 PM/);
  });

  it("does not rewrite timestamp fractional seconds as coordinates", () => {
    assert.equal(
      redactCoordinateText("2026-12-22T13:26:00.0000000"),
      "2026-12-22T13:26:00.0000000",
    );
    assert.equal(redactCoordinateText("35.2002"), "location");
  });
});
