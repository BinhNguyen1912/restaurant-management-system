/** Provider-neutral one-turn tool planning contract. No business tool results are uploaded. */
export interface AssistantFunctionDeclaration {
  name: string
  description: string
  parameters: Record<string, unknown>
}
/**
 * Kết quả một lượt gọi model. Có HAI dạng và service phải xử lý riêng:
 *  - `call`: model đề xuất gọi một tool (đường số liệu — phải kiểm quyền rồi backend tự render).
 *  - `text`: model trả lời bằng chữ (đường chat tự do — không có dữ liệu kinh doanh nào đi qua).
 */
export type AssistantTurn =
  | { kind: 'call'; call: { name: string; args: unknown }; usage: { inputTokens: number; outputTokens: number } }
  | { kind: 'text'; text: string; usage: { inputTokens: number; outputTokens: number } }
export interface AssistantPlanInput {
  apiKey: string
  model: string
  message: string
  systemInstruction: string
  /** Rỗng = chế độ chat tự do: KHÔNG cấp tool nào, model chỉ được trả lời bằng chữ. */
  tools: AssistantFunctionDeclaration[]
  timeoutMs: number
}
export type AssistantProviderName = 'gemini' | 'mistral'
