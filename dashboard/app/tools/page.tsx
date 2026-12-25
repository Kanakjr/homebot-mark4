"use client";

import { useEffect, useState } from "react";
import { getTools } from "@/lib/api";
import { Card, CardTitle, Empty, PageHeader } from "@/components/ui";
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
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="Tools" sub={tools.length > 0 ? `${tools.length} thing${tools.length === 1 ? "" : "s"} HomeBot can use` : undefined} />

      {loading && <Empty message="Loading tools…" />}
      {error && (
        <p role="alert" className="rounded-tile bg-danger/10 px-4 py-3 text-[15px] text-danger [overflow-wrap:anywhere]">
          Couldn&apos;t load the tools: {error}
        </p>
      )}
      {!loading && !error && tools.length === 0 && <Empty message="No tools found." />}

      {categoryOrder
        .filter((cat) => grouped[cat]?.length)
        .map((cat) => (
          <Card key={cat}>
            <CardTitle right={grouped[cat].length} className="!mb-0">
              {cat}
            </CardTitle>
            <ul className="divide-y divide-border">
              {grouped[cat].map((tool) => (
                <li key={tool.name} className="py-3">
                  <p className="text-[15px] font-semibold [overflow-wrap:anywhere]">{tool.name}</p>
                  <p className="whitespace-pre-line text-[13px] text-ink-muted [overflow-wrap:anywhere]">{tool.description}</p>
                </li>
              ))}
            </ul>
          </Card>
        ))}
    </div>
  );
}
