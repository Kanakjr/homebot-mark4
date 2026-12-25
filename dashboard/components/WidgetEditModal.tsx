"use client";

import { Icon } from "@/components/ui/Icon";
import { useState, useEffect } from "react";
import type { DashboardWidget, WidgetSize } from "@/lib/types";

interface WidgetEditModalProps {
  widget: DashboardWidget | null;
  open: boolean;
  onClose: () => void;
  onSave: (update: { id: string; title: string; size: WidgetSize }) => void;
}

const SIZE_OPTIONS: { value: WidgetSize; label: string }[] = [
  { value: "sm", label: "Small (1 col)" },
  { value: "md", label: "Medium (2 col)" },
  { value: "lg", label: "Large (3 col)" },
  { value: "full", label: "Full width" },
];

export default function WidgetEditModal({
  widget,
  open,
  onClose,
  onSave,
}: WidgetEditModalProps) {
  const [title, setTitle] = useState("");
  const [size, setSize] = useState<WidgetSize>("md");

  useEffect(() => {
    if (widget && open) {
      setTitle(widget.title);
      setSize(widget.size);
    }
  }, [widget, open]);

  if (!open || !widget) return null;

  const handleSave = () => {
    onSave({ id: widget.id, title: title.trim() || widget.title, size });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center">
      <div
        className="absolute inset-0 bg-black/50"
        onClick={onClose}
      />
      <div className="relative w-full max-w-sm rounded-2xl border border-border bg-card shadow-pop overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h3 className="card-title">Edit widget</h3>
          <button
            onClick={onClose}
            className="btn-quiet !p-0"
          >
            <Icon name="close" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div>
            <label className="block text-[13px] text-ink-muted mb-1">
              Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="min-h-11 w-full rounded-tile bg-track px-3.5 text-[15px] text-ink placeholder:text-ink-muted"
            />
          </div>

          <div>
            <label className="block text-[13px] text-ink-muted mb-1">Size</label>
            <div className="flex flex-wrap gap-2">
              {SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setSize(opt.value)}
                  aria-pressed={size === opt.value}
                  className={size === opt.value ? "btn-main" : "btn"}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="text-[13px] text-ink-muted truncate">
            Type: {widget.type} / ID: {widget.id}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
          <button
            onClick={onClose}
            className="btn-quiet"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            className="btn-main"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
