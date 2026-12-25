"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TOUR_STEPS } from "@/lib/command/tour";

type Rect = { top: number; left: number; width: number; height: number };

type Props = {
  step: number;
  onBack: () => void;
  onNext: () => void;
  onSkip: () => void;
};

const CARD_WIDTH = 320;
const GAP = 14;
const PAD = 8;

function readTargets(selectors: string[]): Rect | null {
  const rects = selectors
    .flatMap((selector) => Array.from(document.querySelectorAll(selector)))
    .map((node) => node.getBoundingClientRect())
    .filter((rect) => rect.width >= 8 && rect.height >= 8);
  if (rects.length === 0) return null;
  const top = Math.min(...rects.map((rect) => rect.top));
  const left = Math.min(...rects.map((rect) => rect.left));
  const right = Math.max(...rects.map((rect) => rect.right));
  const bottom = Math.max(...rects.map((rect) => rect.bottom));
  const width = right - left;
  const height = bottom - top;
  if (width < 8 || height < 8) return null;
  if (bottom < 0 || right < 0 || top > window.innerHeight || left > window.innerWidth) return null;
  return {
    top: Math.max(8, top - PAD),
    left: Math.max(8, left - PAD),
    width: Math.min(window.innerWidth - 16, width + PAD * 2),
    height: Math.min(window.innerHeight - 16, height + PAD * 2),
  };
}

function placeCard(hole: Rect | null, cardHeight: number): { top: number; left: number; centered: boolean } {
  const margin = 12;
  const maxLeft = Math.max(margin, window.innerWidth - CARD_WIDTH - margin);
  const maxTop = Math.max(margin, window.innerHeight - cardHeight - margin);
  if (!hole) {
    return {
      top: Math.max(margin, (window.innerHeight - cardHeight) / 2),
      left: Math.max(margin, (window.innerWidth - CARD_WIDTH) / 2),
      centered: true,
    };
  }

  const preferAbove = hole.top > window.innerHeight * 0.45;
  const candidates = preferAbove
    ? [
        { top: hole.top - cardHeight - GAP, left: hole.left },
        { top: hole.top, left: hole.left + hole.width + GAP },
        { top: hole.top, left: hole.left - CARD_WIDTH - GAP },
        { top: hole.top + hole.height + GAP, left: hole.left },
      ]
    : [
        { top: hole.top + hole.height + GAP, left: hole.left },
        { top: hole.top - cardHeight - GAP, left: hole.left },
        { top: hole.top, left: hole.left + hole.width + GAP },
        { top: hole.top, left: hole.left - CARD_WIDTH - GAP },
      ];
  const fits = candidates.find(
    (spot) =>
      spot.top >= margin &&
      spot.left >= margin &&
      spot.top + cardHeight <= window.innerHeight - margin &&
      spot.left + CARD_WIDTH <= window.innerWidth - margin,
  );
  const chosen = fits ?? candidates[0];
  let top = Math.min(maxTop, Math.max(margin, chosen.top));
  let left = Math.min(maxLeft, Math.max(margin, chosen.left));
  const overlaps =
    left < hole.left + hole.width &&
    left + CARD_WIDTH > hole.left &&
    top < hole.top + hole.height &&
    top + cardHeight > hole.top;
  if (overlaps) {
    top = Math.max(margin, hole.top - cardHeight - GAP);
    if (top + cardHeight > hole.top) {
      top = Math.min(maxTop, hole.top + hole.height + GAP);
    }
  }
  return { top, left, centered: false };
}

export function CommandTour({ step, onBack, onNext, onSkip }: Props) {
  const current = TOUR_STEPS[step] ?? TOUR_STEPS[0];
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [hole, setHole] = useState<Rect | null>(null);
  const [cardPos, setCardPos] = useState({ top: 24, left: 24, centered: true });

  useLayoutEffect(() => {
    const update = () => {
      const nextHole = readTargets(current.targets);
      const cardHeight = Math.max(cardRef.current?.offsetHeight ?? 0, 220);
      setHole(nextHole);
      setCardPos(placeCard(nextHole, cardHeight));
    };
    update();
    const frame = window.requestAnimationFrame(update);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [current, step]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onSkip();
      }
    };
    window.addEventListener("keydown", onKey);
    cardRef.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onSkip, step]);

  const last = step >= TOUR_STEPS.length - 1;

  return (
    <div className="tour-root" role="presentation">
      <div className={`tour-catcher ${hole ? "open" : ""}`} />
      {hole ? (
        <div
          className="tour-hole"
          style={{ top: hole.top, left: hole.left, width: hole.width, height: hole.height }}
        />
      ) : (
        <div className="tour-dim" />
      )}
      <div
        ref={cardRef}
        className={`tour-card glass ${cardPos.centered ? "centered" : ""}`}
        style={{ top: cardPos.top, left: cardPos.left, width: CARD_WIDTH }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        tabIndex={-1}
      >
        <p className="tour-step">
          {step + 1} of {TOUR_STEPS.length}
        </p>
        <h2 id="tour-title">{current.title}</h2>
        <p>{current.body}</p>
        <div className="tour-actions">
          <button type="button" className="ghost" onClick={onSkip}>
            Skip
          </button>
          <span className="tour-spacer" />
          {step > 0 ? (
            <button type="button" className="ghost" onClick={onBack}>
              Back
            </button>
          ) : null}
          <button type="button" className="tour-next" onClick={onNext}>
            {last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
