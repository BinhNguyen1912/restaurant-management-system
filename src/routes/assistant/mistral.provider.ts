import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common'
import { AssistantPlanInput, AssistantTurn } from './assistant-provider'

/** Gemini schema types are uppercase; Mistral tools require standard JSON Schema types. */
function jsonSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(jsonSchema)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        key === 'type' && typeof item === 'string' ? item.toLowerCase() : jsonSchema(item),
      ]),
    )
  }
  return value
}

@Injectable()
export class MistralProvider {
  async plan(input: AssistantPlanInput): Promise<AssistantTurn> {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(input.model) || !input.tools.length) {
      throw new BadGatewayException('Error.AssistantModelConfiguration')
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), input.timeoutMs)
    try {
      const response = await fetch('https://api.mistral.ai/v1/chat/completions', {
        method: 'POST',
        redirect: 'error',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${input.apiKey}` },
        body: JSON.stringify({
          model: input.model,
          messages: [
            { role: 'system', content: input.systemInstruction },
            { role: 'user', content: input.message },
          ],
          tools: input.tools.map((tool) => ({
            type: 'function',
            function: { name: tool.name, description: tool.description, parameters: jsonSchema(tool.parameters) },
          })),
          tool_choice: 'any',
          parallel_tool_calls: false,
          stream: false,
          max_tokens: 1024,
        }),
      })
      if (!response.ok) {
        await response.body?.cancel()
        if (response.status === 402) throw new ServiceUnavailableException('Error.AssistantBudgetExhausted')
        if (response.status === 429) throw new HttpException('Error.AssistantQuotaExceeded', 429)
        throw new BadGatewayException('Error.AssistantProviderUnavailable')
      }
      const payload = await this.readBoundedJson(response)
      const candidate = payload?.choices?.[0]
      const calls = candidate?.message?.tool_calls
      if (
        candidate?.finish_reason !== 'tool_calls' ||
        candidate?.message?.role !== 'assistant' ||
        !Array.isArray(calls) ||
        calls.length !== 1 ||
        calls[0]?.type !== 'function' ||
        !input.tools.some((tool) => tool.name === calls[0]?.function?.name)
      ) {
        throw new BadGatewayException('Error.AssistantInvalidProviderResponse')
      }
      const raw = calls[0].function.arguments
      let args: unknown
      try {
        args = typeof raw === 'string' ? JSON.parse(raw) : raw
      } catch {
        throw new BadGatewayException('Error.AssistantInvalidProviderResponse')
      }
      if (!args || typeof args !== 'object' || Array.isArray(args)) {
        throw new BadGatewayException('Error.AssistantInvalidProviderResponse')
      }
      const count = (value: unknown) =>
        typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
      return {
        call: { name: calls[0].function.name, args },
        usage: {
          inputTokens: count(payload.usage?.prompt_tokens),
          outputTokens: count(payload.usage?.completion_tokens),
        },
      }
    } catch (error) {
      if (controller.signal.aborted) throw new GatewayTimeoutException('Error.AssistantTimeout')
      if (error instanceof HttpException) throw error
      // Never propagate raw provider bodies, credentials, headers, or network error messages.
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
      try {
        return JSON.parse(text + decoder.decode())
      } catch {
        throw new BadGatewayException('Error.AssistantInvalidProviderResponse')
      }
    } finally {
      reader.releaseLock()
    }
  }
}
