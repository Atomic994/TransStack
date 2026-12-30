import { useCallback, useLayoutEffect, useRef } from "react";

const nativeSizing = typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

export function useAutoGrow(value: string, active = true) {
  const manual = active && !nativeSizing;
  const ref = useRef<HTMLTextAreaElement>(null);
  const resize = useCallback(() => {
    const input = ref.current;
    if (!input) return;
    const flex = input.style.flex;
    input.style.flex = "0 0 auto";
    input.style.height = "auto";
    const style = window.getComputedStyle(input);
    const border = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    const maxHeight = style.maxHeight === "none" ? Number.POSITIVE_INFINITY : parseFloat(style.maxHeight);
    const content = input.scrollHeight + border;
    const height = Number.isFinite(maxHeight) ? Math.min(content, maxHeight) : content;
    input.style.flex = flex;
    input.style.height = `${height}px`;
    input.style.overflowY = content > height + 1 ? "auto" : "hidden";
  }, []);

  useLayoutEffect(() => {
    if (manual) resize();
  }, [manual, resize, value]);

  useLayoutEffect(() => {
    const input = ref.current;
    if (!manual || !input) return;
    let width = input.clientWidth;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (input.clientWidth === width) return;
      width = input.clientWidth;
      resize();
    });
    observer?.observe(input);
    let frame = 0;
    let disposed = false;
    const relayout = () => {
      if (disposed || frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (ref.current === input) resize();
      });
    };
    window.addEventListener("resize", relayout);
    void document.fonts?.ready.then(relayout);
    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", relayout);
    };
  }, [manual, resize]);

  return ref;
}
