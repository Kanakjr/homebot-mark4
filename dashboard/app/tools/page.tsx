"use client";

import { useEffect, useState } from "react";
import { BlurFade } from "@/components/magicui/blur-fade";
import { getTools } from "@/lib/api";
import type { ToolInfo } from "@/lib/types";

const TOOL_CATEGORIES: Record<string, string[]> = {
  Home: ["now", "home_state", "home_control", "printer", "network_clients"],
  Media: ["music", "announce", "cinema_find", "cinema_mine", "cinema_get"],
  Memory: ["memory", "routine"],
};

function categorize(tool: ToolInfo): string {
  for (const [cat, names] of Object.entries(TOOL_CATEGORIES)) {
    if (names.includes(tool.name)) return cat;
  }
  return "Other";
}

export default function ToolsPage() {
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getTools()
      .then(setTools)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  const grouped = tools.reduce(
    (acc, tool) => {
      const cat = categorize(tool);
      (acc[cat] ??= []).push(tool);
      return acc;
    },
    {} as Record<string, ToolInfo[]>
  );

  const categoryOrder = ["Home", "Media", "Memory", "Other"];

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-5xl mx-auto pb-28">
      <BlurFade delay={0}>
        <div className="pb-3 border-b border-border">
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Tools</h1>
          <p className="text-xs sm:text-sm text-subtle-taupe">
            {tools.length > 0
              ? `${tools.length} agent tools registered in DeepAgent`
              : "Loading tools..."}
          </p>
        </div>
      </BlurFade>

      {loading && (
        <div className="flex items-center justify-center py-20 text-muted-taupe font-mono text-sm animate-pulse">
          Loading tools...
        </div>
      )}
      {error && (
        <p className="text-sm text-red-500 bg-red-500/10 border border-red-500/20 px-4 py-2 rounded-xl">
          Error: {error}
        </p>
      )}

      {categoryOrder
        .filter((cat) => grouped[cat]?.length)
        .map((cat, i) => (
          <BlurFade key={cat} delay={0.1 + i * 0.05}>
            <div className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider font-mono text-subtle-taupe">
                {cat} ({grouped[cat].length})
              </h2>
              <div className="space-y-2">
                {grouped[cat].map((tool) => (
                  <div
                    key={tool.name}
                    className="flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-3.5 rounded-2xl border border-border bg-card p-4 hover:border-border/80 transition-colors shadow-xs"
                  >
                    <code className="self-start shrink-0 rounded-lg bg-elevated border border-border px-2.5 py-1 text-xs text-[#F27A24] font-mono font-medium shadow-2xs">
                      {tool.name}
                    </code>
                    <p className="text-sm text-foreground leading-relaxed">
                      {tool.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </BlurFade>
        ))}
    </div>
  );
}
