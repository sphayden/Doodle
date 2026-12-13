import { CANVAS, BRUSH_SIZES, PALETTE, strokeOutline } from "@doodle/protocol";
import type { Stroke } from "@doodle/protocol";
import { getStroke } from "perfect-freehand";

export function paintStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  colors: Map<string, string>,
  done = true,
) {
  const outline = done
    ? strokeOutline(stroke)
    : getStroke(
        stroke.points.map(([x, y, pressure]) => [x * CANVAS.width, y * CANVAS.height, pressure ?? 0.5]),
        {
          size: BRUSH_SIZES[stroke.size],
          thinning: 0.5,
          smoothing: 0.5,
          streamline: 0.5,
          simulatePressure: stroke.points.every((point) => point.length === 2),
          last: false,
        },
      );
  const path = new Path2D();
  for (const [x, y] of outline) path.lineTo(x!, y!);
  path.closePath();
  ctx.globalCompositeOperation = stroke.tool === "eraser" ? "destination-out" : "source-over";
  ctx.fillStyle = colors.get(stroke.color)!;
  ctx.fill(path);
}

function logicalTransform(ctx: CanvasRenderingContext2D) {
  ctx.setTransform(ctx.canvas.width / CANVAS.width, 0, 0, ctx.canvas.height / CANVAS.height, 0, 0);
}

export function canvasRenderer(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  const layer = document.createElement("canvas");
  const backing = layer.getContext("2d")!;
  const style = getComputedStyle(canvas);
  const colors = new Map(PALETTE.map(({ id }) => [id, style.getPropertyValue(`--swatch-${id}`).trim()]));
  let cached: readonly Stroke[] = [];
  return (strokes: readonly Stroke[], active?: Stroke) => {
    const width = Math.min(2400, Math.round(canvas.clientWidth * devicePixelRatio));
    const height = Math.round((width * CANVAS.height) / CANVAS.width);
    if (!width || !height) return;
    if (
      canvas.width !== width ||
      canvas.height !== height ||
      layer.width !== width ||
      layer.height !== height
    ) {
      canvas.width = layer.width = width;
      canvas.height = layer.height = height;
      cached = [];
      logicalTransform(backing);
    }
    if (cached.length > strokes.length || cached.some((stroke, index) => stroke !== strokes[index])) {
      backing.clearRect(0, 0, CANVAS.width, CANVAS.height);
      cached = [];
    }
    for (let index = cached.length; index < strokes.length; index++)
      paintStroke(backing, strokes[index]!, colors);
    cached = strokes;
    ctx.resetTransform();
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(layer, 0, 0);
    if (active) {
      logicalTransform(ctx);
      paintStroke(ctx, active, colors, false);
    }
  };
}
