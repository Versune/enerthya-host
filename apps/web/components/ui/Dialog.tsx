"use client";

import { cn } from "cn";
import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { createContext, useCallback, useContext, useRef, useState } from "react";

/**
 * A form inside a FormDialog calls `close()` after a successful submit, so the
 * screen closes on the result instead of leaving an empty form behind.
 */
const FormDialogContext = createContext<(() => void) | null>(null);

export function useFormDialogClose(): (() => void) | null {
  return useContext(FormDialogContext);
}

type FormDialogProps = {
  /** The button that opens the screen. */
  trigger: React.ReactNode;
  title: string;
  description: string;
  /** A wider screen for the larger forms. */
  wide?: boolean;
  /** Controlled form, for the one component that hosts the dialog and its form. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
};

/**
 * A screen of its own: a centered dialog over a dimmed canvas, for one action.
 * It replaces the inline disclosure — the action no longer dumps its form into
 * the page below the button.
 */
export function FormDialog({
  trigger,
  title,
  description,
  wide,
  open: controlledOpen,
  onOpenChange,
  children,
}: FormDialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = useCallback(
    (next: boolean) => (onOpenChange ? onOpenChange(next) : setUncontrolledOpen(next)),
    [onOpenChange],
  );
  const close = useCallback(() => setOpen(false), [setOpen]);
  const contentRef = useRef<HTMLDivElement>(null);

  return (
    <FormDialogContext.Provider value={close}>
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="dialog__overlay" />
          <DialogPrimitive.Content
            ref={contentRef}
            className={cn("dialog__content", wide && "dialog__content--wide")}
            onOpenAutoFocus={(event) => {
              const first = contentRef.current?.querySelector<HTMLElement>(
                'input:not([type="hidden"]), select, textarea',
              );
              if (first) {
                event.preventDefault();
                first.focus();
              }
            }}
          >
            <header className="dialog__header">
              <DialogPrimitive.Title className="dialog__title">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="dialog__description">
                {description}
              </DialogPrimitive.Description>
            </header>
            <DialogPrimitive.Close className="dialog__close" aria-label="Close dialog">
              <X size={16} strokeWidth={1.75} aria-hidden />
            </DialogPrimitive.Close>
            <div className="dialog__body">{children}</div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </FormDialogContext.Provider>
  );
}
