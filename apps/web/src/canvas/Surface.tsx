import { CANVAS } from "@doodle/protocol";
import type { Stroke } from "@doodle/protocol";
import { useEffect, useRef } from "react";
import type { ComponentProps, CSSProperties } from "react";
import type { CanvasStore } from "./canvasStore";
import { canvasRenderer } from "./render";

export function Surface({
  store,
  active,
  ...props
}: ComponentProps<"canvas"> & {
  store: CanvasStore;
  active?: () => Stroke | undefined;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const paint = canvasRenderer(canvas);
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const strokes = store.strokes;
        const last = strokes.at(-1);
        const draft = active?.() ?? (last?.id === store.activeStrokeId ? last : undefined);
        paint(draft && strokes.at(-1)?.id === draft.id ? strokes.slice(0, -1) : strokes, draft);
      });
    };
    const unsubscribe = store.subscribe(schedule);
    const resize = new ResizeObserver(schedule);
    resize.observe(canvas);
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      resize.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [store, active]);
  return (
    <canvas
      {...props}
      ref={ref}
      className="canvas-surface"
      style={{ "--canvas-ratio": CANVAS.width / CANVAS.height } as CSSProperties}
    />
  );
}
