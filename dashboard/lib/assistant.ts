/** Lets any component open the global assistant without importing it. */
export const OPEN_ASSISTANT_EVENT = "homebot:open-assistant";

/** Reserved local chat id for the global assistant (kept out of the /chat session list). */
export const ASSISTANT_CHAT_ID = 900001;

export function openAssistant(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(OPEN_ASSISTANT_EVENT));
}
