/** Provider-neutral one-turn tool planning contract. No business tool results are uploaded. */
export interface AssistantFunctionDeclaration {
  name: string
  description: string
  parameters: Record<string, unknown>
}
export interface AssistantTurn {
  call: { name: string; args: unknown }
  usage: { inputTokens: number; outputTokens: number }
}
export interface AssistantPlanInput {
  apiKey: string
  model: string
  message: string
  systemInstruction: string
  tools: AssistantFunctionDeclaration[]
  timeoutMs: number
}
export type AssistantProviderName = 'gemini' | 'mistral'
