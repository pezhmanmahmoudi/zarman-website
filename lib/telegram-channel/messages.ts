import type { Result } from "./run";

export type Notice = { tone: "success" | "warning"; text: string };

/** What saving the rates did in the Telegram channel, for the person who saved them. Null: nothing worth saying. */
export function ratesNotice(result: Result | null): Notice | null {
  if (!result) return { tone: "warning", text: "The Telegram channel could not be updated. Open the Telegram channel tab to check." };
  switch (result.outcome) {
    case "sent": return { tone: "success", text: "Today's rates are posted in Telegram." };
    case "updated": return { tone: "success", text: "The Telegram post now shows the new rates." };
    case "waiting": return { tone: "success", text: "Telegram gets these rates at 9:00 am, right after the date sticker." };
    case "closed": return { tone: "warning", text: "Nothing posted in Telegram: both directions are switched off." };
    case "held": return { tone: "warning", text: `Not posted in Telegram yet. ${result.detail} If it is right, post it from the Telegram channel tab.` };
    case "failed": return { tone: "warning", text: `Telegram did not take the post: ${result.detail}` };
    case "unconfirmed": return { tone: "warning", text: "Telegram did not confirm today's post. Look at the channel, then open the Telegram channel tab." };
    default: return null;
  }
}
