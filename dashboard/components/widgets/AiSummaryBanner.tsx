"use client";

import { useEffect, useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { getDashboardSummary } from "@/lib/api";

export default function AiSummaryBanner() {
  const [summary, setSummary] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [regenerating, setRegenerating] = useState(false);

  const fetchSummary = useCallback(async (force = false) => {
    if (force) setRegenerating(true);
    else setLoading(true);
    try {
      const result = await getDashboardSummary(force);
      setSummary(result.summary);
    } catch {
      setSummary(null);
    } finally {
      setLoading(false);
      setRegenerating(false);
    }
  }, []);

  useEffect(() => {
    fetchSummary();
  }, [fetchSummary]);

  return (
    <div className="relative overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-xs">
      <div className="absolute inset-0 bg-gradient-to-r from-[#F27A24]/5 via-transparent to-transparent pointer-events-none" />
      <div className="relative flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-2">
            <div className="h-2 w-2 rounded-full bg-[#F27A24] animate-pulse" />
            <span className="text-xs font-semibold text-[#F27A24] uppercase tracking-wider">
              AI Summary
            </span>
          </div>

          <AnimatePresence mode="wait">
            {loading ? (
              <motion.div
                key="skeleton"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="space-y-2"
              >
                <div className="h-4 w-3/4 rounded-lg bg-elevated animate-pulse" />
                <div className="h-4 w-1/2 rounded-lg bg-elevated animate-pulse" />
              </motion.div>
            ) : summary ? (
              <motion.p
                key="summary"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.4, ease: "easeOut" }}
                className="text-sm leading-relaxed text-foreground font-medium"
              >
                {summary}
              </motion.p>
            ) : (
              <motion.p
                key="fallback"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="text-sm text-subtle-taupe"
              >
                Welcome home. Everything is running smoothly.
              </motion.p>
            )}
          </AnimatePresence>
        </div>

        <button
          onClick={() => fetchSummary(true)}
          disabled={regenerating}
          className="shrink-0 rounded-xl p-2 text-subtle-taupe hover:text-[#F27A24] hover:bg-hover transition-colors disabled:opacity-40"
          aria-label="Regenerate summary"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`h-4 w-4 ${regenerating ? "animate-spin" : ""}`}
          >
            <path d="M12 3l1.912 5.813a2 2 0 001.272 1.278L21 12l-5.816 1.91a2 2 0 00-1.272 1.277L12 21l-1.912-5.813a2 2 0 00-1.272-1.278L3 12l5.816-1.91a2 2 0 001.272-1.277z" />
          </svg>
        </button>
      </div>
    </div>
  );
}
