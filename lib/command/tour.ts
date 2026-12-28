export const TOUR_DONE_KEY = "clcm_tour_v1_done";
export const QUIET_HINT_KEY = "clcm_quiet_hint_v1";

export type TourStep = {
  id: "map" | "queue" | "lenses" | "scope";
  title: string;
  body: string;
  targets: string[];
};

export const TOUR_STEPS: TourStep[] = [
  {
    id: "map",
    title: "Calm until it matters",
    body: "Jobs with a crew pulse in emerald and show a crew count. Idle jobsites stay as quiet hollow rings. Use Active only to hide idle sites. Tap Legend anytime for the full color key.",
    targets: ['[data-tour="legend"]'],
  },
  {
    id: "queue",
    title: "On the Clock and Issues",
    body: "On the Clock lists who is working now, with People and Jobs views. Switch to Issues for the prioritized queue. Click any row and the map flies there and opens the details.",
    targets: ['[data-tour="queue"]'],
  },
  {
    id: "lenses",
    title: "Lenses and the workday slider",
    body: "One click switches the view to spot open shifts, GPS drift, live travel, or overtime. Slide the workday bar to replay earlier shifts, even when things are quiet.",
    targets: ['[data-tour="lenses"]', '[data-tour="scrubber"]'],
  },
  {
    id: "scope",
    title: "Filters and help",
    body: "Use Region and Team to narrow what you see. Unmapped Sites lists jobs the map cannot place yet. The ? button in the top bar replays this tour anytime.",
    targets: ['[data-tour="scope"]', '[data-tour="help"]'],
  },
];

type ReadableStore = Pick<Storage, "getItem"> | null | undefined;
type WritableStore = Pick<Storage, "setItem" | "removeItem"> | null | undefined;

export function tourIsDone(storage: ReadableStore): boolean {
  try {
    return storage?.getItem(TOUR_DONE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markTourDone(storage: WritableStore): void {
  try {
    storage?.setItem(TOUR_DONE_KEY, "1");
  } catch {
    // Private mode can block storage; the tour can still close for this visit.
  }
}

export function resetTourDone(storage: WritableStore): void {
  try {
    storage?.removeItem(TOUR_DONE_KEY);
  } catch {
    // Ignore storage failures and still relaunch the tour.
  }
}

export function quietHintDismissed(storage: ReadableStore): boolean {
  try {
    return storage?.getItem(QUIET_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

export function dismissQuietHint(storage: WritableStore): void {
  try {
    storage?.setItem(QUIET_HINT_KEY, "1");
  } catch {
    // Session-only dismissal still hides the hint in memory.
  }
}
