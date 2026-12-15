import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

export function Dialog({
  id,
  title,
  closeId,
  onClose,
  closeLabel = "Close",
  closeDisabled = false,
  children,
  sheet = false,
  previous,
  next,
}: {
  id: string;
  title: string;
  closeId: string;
  onClose: () => void;
  closeLabel?: string;
  closeDisabled?: boolean;
  children: ReactNode;
  sheet?: boolean;
  previous?: () => void;
  next?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={sheet ? "sheet" : "dialog"}
      data-testid={id}
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        const step = event.key === "ArrowLeft" ? previous : event.key === "ArrowRight" ? next : undefined;
        if (step) {
          event.preventDefault();
          step();
        }
      }}
      onTouchStart={(event) => {
        const point = event.touches.length === 1 ? event.touches[0] : undefined;
        touch.current = point ? { x: point.clientX, y: point.clientY } : null;
      }}
      onTouchCancel={() => {
        touch.current = null;
      }}
      onTouchEnd={(event) => {
        const start = touch.current;
        const point = event.changedTouches[0];
        touch.current = null;
        if (!start || !point) return;
        const x = point.clientX - start.x;
        const y = point.clientY - start.y;
        if (Math.abs(x) < 55 || Math.abs(x) <= Math.abs(y)) return;
        if (x > 0) previous?.();
        else next?.();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!closeDisabled) onClose();
      }}
    >
      <header className="dialog-header">
        <h2 id={`${id}-title`}>{title}</h2>
        <button type="button" data-testid={closeId} disabled={closeDisabled} onClick={onClose}>
          {closeLabel}
        </button>
      </header>
      {children}
    </dialog>
  );
}
