import { humanizerModels, HUMANIZER_ALIAS } from "@/lib/humanizer/models";
import { chatDeciderModels, CHAT_DECIDER_ALIAS } from "@/lib/decisions/chat-decider-models";

/**
 * Aliases the chat route honours only for in-process calls bound with bindInternalClient. They are not public:
 * /v1/models never lists them and a client naming one directly gets model_not_found.
 */
export const INTERNAL_ALIASES: Record<string, string[]> = {
  [HUMANIZER_ALIAS]: humanizerModels().map((model) => model.id),
  [CHAT_DECIDER_ALIAS]: chatDeciderModels().map((model) => model.id),
};
