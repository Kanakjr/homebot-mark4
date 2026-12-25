/** A heading with the chat model named after it, when /api/health gives a name. */
export function withModel(text: string, model: unknown): string {
  const name = typeof model === "string" ? model.trim() : "";
  return name ? `${text} · ${name}` : text;
}
