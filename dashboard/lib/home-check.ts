/** What the "Needs attention" card shows for an /api/home-check answer. */

export interface HomeCheckFinding {
  id: string;
  level: number; // 2 problem, 1 warning
  title: string;
  meaning: string;
  step: string;
}

export interface HomeCheckReport {
  state: "ok" | "failed" | "not_set_up";
  checked?: string;
  wanted?: boolean; // false: this home names no check script
  message?: string;
  findings: HomeCheckFinding[];
}

export const SHOWN = 4;

export type HomeCheckView =
  | { kind: "calm"; text: string }
  | { kind: "list"; findings: HomeCheckFinding[]; hidden: number; checked: string };

/** `report` is null when the request itself failed: never read that as "all well". */
export function homeCheckView(report: HomeCheckReport | null, expanded: boolean): HomeCheckView {
  if (!report || !Array.isArray(report.findings)) return { kind: "calm", text: "Could not check the home just now." };
  if (report.state !== "ok") return { kind: "calm", text: report.message || "Could not check the home just now." };
  if (report.findings.length === 0) {
    return { kind: "calm", text: `All good: nothing needs attention (checked ${report.checked}).` };
  }
  const sorted = [...report.findings].sort((a, b) => b.level - a.level);
  const findings = expanded ? sorted : sorted.slice(0, SHOWN);
  return { kind: "list", findings, hidden: sorted.length - findings.length, checked: report.checked ?? "" };
}
