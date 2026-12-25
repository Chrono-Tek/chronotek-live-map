import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  QUIET_HINT_KEY,
  TOUR_DONE_KEY,
  TOUR_STEPS,
  dismissQuietHint,
  markTourDone,
  quietHintDismissed,
  resetTourDone,
  tourIsDone,
} from "../lib/command/tour";

function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    getItem(key: string) {
      return data[key] ?? null;
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
    removeItem(key: string) {
      delete data[key];
    },
  };
}

describe("first-time walkthrough", () => {
  it("keeps four plain-English stops and remembers completion", () => {
    assert.equal(TOUR_STEPS.length, 4);
    assert.deepEqual(
      TOUR_STEPS.map((step) => step.id),
      ["map", "queue", "lenses", "scope"],
    );
    const storage = memoryStore();
    assert.equal(tourIsDone(storage), false);
    markTourDone(storage);
    assert.equal(storage.getItem(TOUR_DONE_KEY), "1");
    assert.equal(tourIsDone(storage), true);
    resetTourDone(storage);
    assert.equal(tourIsDone(storage), false);
  });

  it("dismisses the quiet-hours hint for the session", () => {
    const storage = memoryStore();
    assert.equal(quietHintDismissed(storage), false);
    dismissQuietHint(storage);
    assert.equal(storage.getItem(QUIET_HINT_KEY), "1");
    assert.equal(quietHintDismissed(storage), true);
  });
});
