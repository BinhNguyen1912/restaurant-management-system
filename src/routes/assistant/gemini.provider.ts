import { BadGatewayException, GatewayTimeoutException, HttpException, Injectable } from '@nestjs/common'

import { AssistantPlanInput, AssistantTurn } from './assistant-provider'
// Backwards-compatible type aliases for the original Gemini adapter/tests.
export type {
  AssistantFunctionDeclaration as GeminiFunctionDeclaration,
  AssistantPlanInput as GeminiPlanInput,
  AssistantTurn as GeminiTurn,
} from './assistant-provider'

/** One bounded planning request. Business tool results are NEVER sent to the provider. */
@Injectable()
export class GeminiProvider {
  async plan(input: AssistantPlanInput): Promise<AssistantTurn> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(input.model)) {
      throw new BadGatewayException('Error.AssistantModelConfiguration')
    }
    // `tools` rỗng = chat tự do: không gửi tool nào, model chỉ trả lời bằng chữ.
    const freeChat = input.tools.length === 0
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), input.timeoutMs)
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${input.model}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': input.apiKey },
          signal: controller.signal,
          redirect: 'error',
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: input.systemInstruction }] },
            contents: [{ role: 'user', parts: [{ text: input.message }] }],
            tools: [{ functionDeclarations: input.tools }],
            toolConfig: {
              functionCallingConfig: { mode: 'ANY', allowedFunctionNames: input.tools.map((tool) => tool.name) },
            },
            generationConfig: { maxOutputTokens: 1024, candidateCount: 1 },
          }),
        },
      )
      if (!response.ok) {
        await response.body?.cancel()
        if (response.status === 429) throw new HttpException('Error.AssistantQuotaExceeded', 429)
        throw new BadGatewayException('Error.AssistantProviderUnavailable')
      }
      const payload = await this.readBoundedJson(response)
      const candidate = payload?.candidates?.[0]
      /*
       * Chấp nhận cả `MAX_TOKENS` (= bị cắt vì dài), nhưng CHỈ ở chế độ chat tự do: câu trả lời dài
       * bị cắt vẫn dùng được, còn ở chế độ tool thì phải là `STOP` mới chắc chắn lời gọi tool trọn vẹn.
       */
      const finishOk = candidate?.finishReason === 'STOP' || (freeChat && candidate?.finishReason === 'MAX_TOKENS')
      if (!finishOk || candidate?.content?.role !== 'model' || !Array.isArray(candidate?.content?.parts)) {
        throw new BadGatewayException('Error.AssistantInvalidProviderResponse')
      }
      const count = (value: unknown) =>
        typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
      const usage = {
        inputTokens: count(payload?.usageMetadata?.promptTokenCount),
        outputTokens:
          count(payload?.usageMetadata?.candidatesTokenCount) + count(payload?.usageMetadata?.thoughtsTokenCount),
      }
      if (freeChat) {
        const text = candidate.content.parts
          .map((part: any) => (typeof part?.text === 'string' ? part.text : ''))
          .join('')
          .trim()
        if (!text) throw new BadGatewayException('Error.AssistantInvalidProviderResponse')
        return { kind: 'text', text, usage }
      }
      const calls = candidate.content.parts
        .filter((part: any) => part?.functionCall)
        .map((part: any) => part.functionCall)
      if (
        calls.length !== 1 ||
        !input.tools.some((tool) => tool.name === calls[0]?.name) ||
        !calls[0]?.args ||
        typeof calls[0].args !== 'object' ||
        Array.isArray(calls[0].args)
      ) {
        throw new BadGatewayException('Error.AssistantInvalidProviderResponse')
      }
      return { kind: 'call', call: { name: calls[0].name, args: calls[0].args }, usage }
    } catch (error) {
      if (controller.signal.aborted) throw new GatewayTimeoutException('Error.AssistantTimeout')
      if (error instanceof HttpException) throw error
      // Never expose upstream response text, fetch errors, request headers or credentials.
      throw new BadGatewayException('Error.AssistantProviderUnavailable')
    } finally {
      clearTimeout(timer)
    }
  }

  private async readBoundedJson(response: Response): Promise<any> {
    const reader = response.body?.getReader()
    if (!reader) throw new BadGatewayException('Error.AssistantInvalidProviderResponse')
    const decoder = new TextDecoder()
    let size = 0
    let text = ''
    try {
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        size += chunk.value.byteLength
        if (size > 65536) {
          await reader.cancel()
          throw new BadGatewayException('Error.AssistantInvalidProviderResponse')
        }
        text += decoder.decode(chunk.value, { stream: true })
      }
      return JSON.parse(text + decoder.decode())
    } finally {
      reader.releaseLock()
    }
  }
}
