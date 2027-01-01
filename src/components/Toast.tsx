"use client";

import { useEffect } from "react";
import { CheckIcon } from "./Icons";

interface ToastProps {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  onClose: () => void;
  className?: string;
}

export function Toast({
  message,
  actionLabel,
  onAction,
  onClose,
  className = "fixed inset-x-4 mx-auto top-[4.5rem] z-40 max-w-md",
}: ToastProps) {
  useEffect(() => {
    const timer = setTimeout(onClose, 6000);
    return () => clearTimeout(timer);
  }, [onClose]);

  return (
    <div className={`${className} animate-toast-in`}>
      <div className="flex items-center justify-between gap-3 rounded-xl bg-ink text-white px-4 py-2.5 shadow-xl text-sm">
        <span className="flex items-center gap-2 min-w-0 break-words">
          <CheckIcon className="w-4 h-4 shrink-0 text-leaf-soft" />
          {message}
        </span>
        {actionLabel && (
          <button
            type="button"
            onClick={() => {
              onAction?.();
              onClose();
            }}
            className="shrink-0 min-h-10 px-3 rounded-lg bg-white/15 text-brand-soft font-bold text-sm hover:bg-white/25"
          >
            {actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}
