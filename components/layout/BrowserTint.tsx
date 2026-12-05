"use client";

import { useEffect } from "react";

/**
 * Keeps the page background behind Safari's bottom toolbar in step with the section on screen.
 *
 * iOS 26 Safari ignores theme-color and tints its toolbar (and the overscroll bounce) from
 * the <body> background. The site body is dark (#080B12) but several sections are white, so
 * while a white section filled the screen the toolbar area showed a dark strip that looked
 * like the page had been cut off. This reads the colour of whatever sits at the bottom edge
 * and paints <html>/<body> with it. Pages with a fixed backdrop (PageBackdrop, !important)
 * are unaffected.
 */
export default function BrowserTint() {
  useEffect(() => {
    const root = document.documentElement;
    const body = document.body;
    let frame = 0;
    let current = "";

    const colourAt = (x: number, y: number) => {
      let el = document.elementFromPoint(x, y);
      while (el) {
        const bg = getComputedStyle(el).backgroundColor;
        // Only take (nearly) opaque colours: a translucent layer would mix with whatever is under it.
        const m = bg.match(/rgba?\(([^)]+)\)/);
        const alpha = m ? Number(m[1].split(",")[3] ?? 1) : 0;
        if (alpha >= 0.9) return bg;
        el = el.parentElement;
      }
      return "";
    };

    const update = () => {
      frame = 0;
      const colour = colourAt(window.innerWidth / 2, window.innerHeight - 2);
      if (!colour || colour === current) return;
      current = colour;
      root.style.backgroundColor = colour;
      body.style.backgroundColor = colour;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };

    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
      root.style.backgroundColor = "";
      body.style.backgroundColor = "";
    };
  }, []);

  return null;
}
