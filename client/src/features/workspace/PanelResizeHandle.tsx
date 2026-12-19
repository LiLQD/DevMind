import { useRef } from "react";

export default function PanelResizeHandle({
  panel,
  value,
  min,
  max,
  onResize,
}: {
  panel: "navigation" | "browse";
  value: number;
  min: number;
  max: number;
  onResize: (width: number) => void;
}) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const resize = (width: number) =>
    onResize(Math.round(Math.max(min, Math.min(max, width))));
  const label = `Resize ${panel === "navigation" ? "sidebar" : "note list"}`;
  return (
    <div
      className="panel-resize-handle"
      role="separator"
      tabIndex={0}
      aria-label={label}
      title={`${label} (drag or use arrow keys)`}
      aria-orientation="vertical"
      aria-controls={`workspace-${panel}`}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={`${value} pixels`}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, width: value };
      }}
      onPointerMove={(event) => {
        if (drag.current)
          resize(drag.current.width + event.clientX - drag.current.x);
      }}
      onPointerUp={(event) => {
        if (!drag.current) return;
        drag.current = null;
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onLostPointerCapture={() => (drag.current = null)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 32 : 8;
        const next = {
          ArrowLeft: value - step,
          ArrowRight: value + step,
          Home: min,
          End: max,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        resize(next);
      }}
    />
  );
}
