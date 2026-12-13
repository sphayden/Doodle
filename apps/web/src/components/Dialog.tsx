import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

export function Dialog({
  id,
  title,
  closeId,
  onClose,
  children,
  sheet = false,
}: {
  id: string;
  title: string;
  closeId: string;
  onClose: () => void;
  children: ReactNode;
  sheet?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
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
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="dialog-header">
        <h2 id={`${id}-title`}>{title}</h2>
        <button type="button" data-testid={closeId} onClick={onClose}>
          Close
        </button>
      </header>
      {children}
    </dialog>
  );
}
