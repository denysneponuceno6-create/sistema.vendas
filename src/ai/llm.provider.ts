import { Injectable, Logger } from '@nestjs/common';

export interface LlmMessage { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; toolCallId?: string; toolCalls?: LlmToolCall[]; }
export interface LlmToolCall { id: string; name: string; arguments: Record<string, any>; }
export interface LlmChatParams { system: string; messages: LlmMessage[]; tools?: Array<{ name: string; description: string; parameters: any }>; }
export interface LlmChatResult { content: string | null; toolCalls?: LlmToolCall[]; provider: string; model: string; usage: { promptTokens: number; completionTokens: number; costCents: number }; }

@Injectable()
export class LlmProvider {
  private readonly logger = new Logger(LlmProvider.name);
  private readonly apiKey = process.env.OPENAI_API_KEY;
  private readonly model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  private readonly baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';

  async chat(params: LlmChatParams): Promise<LlmChatResult> {
    if (!this.apiKey) throw new Error('OPENAI_API_KEY não configurada');
    const body: any = {
      model: this.model,
      messages: [
        { role: 'system', content: params.system },
        ...params.messages.map((m) => {
          if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
          if (m.toolCalls) return { role: 'assistant', content: m.content, tool_calls: m.toolCalls.map((tc) => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: JSON.stringify(tc.arguments ?? {}) } })) };
          return { role: m.role, content: m.content };
        }),
      ],
      temperature: 0.3, max_tokens: 600,
    };
    if (params.tools?.length) {
      body.tools = params.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
      body.tool_choice = 'auto';
    }
    const res = await fetch(`${this.baseUrl}/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) { const text = await res.text(); this.logger.error(`LLM error: ${res.status} ${text}`); throw new Error(`LLM request failed: ${res.status}`); }
    const data = await res.json();
    const choice = data.choices?.[0];
    const usage = data.usage ?? {};
    const promptTokens = usage.prompt_tokens ?? 0;
    const completionTokens = usage.completion_tokens ?? 0;
    const costCents = Math.ceil((promptTokens * 0.00015 + completionTokens * 0.0006) * 100);
    const toolCalls = choice?.message?.tool_calls?.map((tc: any) => ({ id: tc.id, name: tc.function.name, arguments: JSON.parse(tc.function.arguments || '{}') }));
    return { content: choice?.message?.content ?? null, toolCalls, provider: 'openai', model: this.model, usage: { promptTokens, completionTokens, costCents } };
  }
}
