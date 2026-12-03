import { executeAssistantDataTool } from "@/lib/ai/assistantDataTools";
import type { AssistantToolContext } from "@/lib/ai/assistantToolContext";

export async function executeAssistantTool(
  name: string,
  args: Record<string, unknown>,
  context: AssistantToolContext,
) {
  return executeAssistantDataTool(name, args, context);
}
