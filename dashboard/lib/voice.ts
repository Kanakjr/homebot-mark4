/** Pure helpers for voice input/output (no browser APIs, so they are unit-testable). */

/** Longest single recording; the recorder stops itself here. */
export const MAX_RECORD_MS = 60_000;
/** Recordings shorter than this are treated as accidental taps. */
export const MIN_RECORD_MS = 400;

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus", // Chrome, Edge, Firefox
  "audio/webm",
  "audio/mp4", // Safari
  "audio/ogg;codecs=opus",
];

/** Best container the browser can record, or undefined to let it choose. */
export function pickRecorderMime(isSupported: (type: string) => boolean): string | undefined {
  return MIME_CANDIDATES.find((t) => {
    try {
      return isSupported(t);
    } catch {
      return false;
    }
  });
}

export type MicProblem = "insecure" | "unsupported" | "denied" | "no-device" | "busy" | "unknown";

/** Turn a getUserMedia / MediaRecorder failure into something a person can act on. */
export function classifyMicError(err: unknown, secureContext = true): { problem: MicProblem; message: string } {
  const name = (err as { name?: string } | null)?.name ?? "";
  if (!secureContext) {
    return {
      problem: "insecure",
      message: "The microphone needs a secure (https) connection. Open the dashboard over https, or via localhost.",
    };
  }
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return { problem: "denied", message: "Microphone access was blocked. Allow it in your browser's site settings and try again." };
    case "NotFoundError":
    case "OverconstrainedError":
      return { problem: "no-device", message: "No microphone was found." };
    case "NotReadableError":
    case "AbortError":
      return { problem: "busy", message: "The microphone is in use by another app." };
    case "UnsupportedError":
      return { problem: "unsupported", message: "This browser can't record audio." };
    default:
      return { problem: "unknown", message: "Couldn't start the microphone." };
  }
}

/**
 * Reduce an assistant reply to text that sounds natural when read aloud:
 * no code blocks, links, markdown symbols, emoji or image tags; capped at a sentence boundary.
 */
export function stripForSpeech(markdown: string, maxChars = 600): string {
  let t = markdown
    .replace(/```[\s\S]*?```/g, " ") // fenced code
    .replace(/`([^`]*)`/g, "$1") // inline code
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ") // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links: keep the text
    .replace(/https?:\/\/\S+/g, " ") // bare urls
    .replace(/^\s{0,3}#{1,6}\s+/gm, "") // headings
    .replace(/^\s*[-*+]\s+/gm, "") // bullets
    .replace(/^\s*\d+\.\s+/gm, "") // numbered list
    .replace(/(\w)_+(?=\w)/g, "$1 ") // snake_case reads as separate words ("get time")
    .replace(/[*_~>|]/g, "") // emphasis / quote / table marks
    .replace(/\p{Extended_Pictographic}|️|‍/gu, "") // emoji
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > maxChars) {
    const cut = t.slice(0, maxChars);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    t = end > maxChars * 0.4 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "") + "…";
  }
  return t;
}
