import { Injectable, Logger } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';
import { InjectKysely } from '../db/kysely.decorator';
import { CartService } from '../cart/cart.service';
import { buildCartTools } from './tools/cart.tools';
import { LlmProvider, LlmMessage } from './llm.provider';

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  constructor(@InjectKysely() private readonly db: Kysely<DB>, private readonly cartService: CartService, private readonly llm: LlmProvider) {}

  async runCopilot(conversationId: string) {
    const conv = await this.db.selectFrom('conversations').selectAll().where('id', '=', conversationId).executeTakeFirst();
    if (!conv || conv.mode === 'manual') return null;
    if (conv.bot_paused_until && conv.bot_paused_until > new Date()) return null;
    if (conv.ai_debounce_until && conv.ai_debounce_until > new Date()) return null;

    const tenantId = conv.tenant_id;
    await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(this.db);
    const context = await this.buildContext(conv);
    const tools = buildCartTools(this.cartService, { tenantId, conversationId });
    const { finalText, toolsCalled, usage } = await this.chatWithTools({ systemPrompt: context.systemPrompt, messages: context.messages, tools, tenantId, conversationId });
    if (!finalText?.trim()) return null;

    const suggestionId = uuidv7();
    await this.db.insertInto('messages').values({
      id: suggestionId, tenant_id: tenantId, conversation_id: conversationId, direction: 'outbound', sender_type: 'bot', type: 'text',
      body: finalText, status: 'queued', ai_generated: true, ai_original_body: finalText, ai_was_edited: false, created_at: new Date(),
    }).execute();
    await this.db.updateTable('conversations').set({ ai_tokens_used: Number(conv.ai_tokens_used) + usage.totalTokens, updated_at: new Date() }).where('id', '=', conversationId).execute();
    await this.db.insertInto('ai_interactions').values({
      id: uuidv7(), tenant_id: tenantId, conversation_id: conversationId, message_id: suggestionId, provider: usage.provider, model: usage.model,
      prompt_tokens: usage.promptTokens, completion_tokens: usage.completionTokens, cost_cents: usage.costCents, latency_ms: usage.latencyMs,
      tools_called: JSON.stringify(toolsCalled), status: 'success', created_at: new Date(),
    }).execute();
    return { suggestionId, body: finalText, toolsCalled, tokensUsed: usage.totalTokens, costCents: usage.costCents };
  }

  private async buildContext(conv: any) {
    const recentMessages = await this.db.selectFrom('messages').select(['direction', 'sender_type', 'body', 'type', 'created_at', 'ai_generated'])
      .where('conversation_id', '=', conv.id).where('body', 'is not', null).orderBy('created_at', 'desc').limit(20).execute();
    const messages: LlmMessage[] = recentMessages.reverse().filter((m: any) => m.body).map((m: any) => ({ role: m.direction === 'inbound' ? 'user' : 'assistant', content: m.body }));
    const kb = await this.db.selectFrom('knowledge_base').select(['title', 'content']).where('tenant_id', '=', conv.tenant_id).where('status', '=', 'active').execute();
    const kbText = kb.length > 0 ? kb.map((k: any) => `### ${k.title}\n${k.content}`).join('\n\n') : 'Nenhuma política cadastrada.';
    const cart = await this.cartService.getCart({ tenantId: conv.tenant_id, conversationId: conv.id });
    const cartText = cart.items.length === 0 ? 'Carrinho vazio.' : cart.items.map((i: any) => `- ${i.name} x${i.quantity} = ${i.totalFormatted}`).join('\n') + `\nTotal: ${cart.totalFormatted}`;
    const systemPrompt = `Você é o assistente de vendas de uma loja no WhatsApp.

## Regras absolutas
- NUNCA invente preço, estoque, prazo ou condição comercial.
- Só use informações da base de conhecimento, catálogo (tools) ou carrinho.
- Se não souber, diga que vai verificar com a equipe.
- NÃO confirme pagamento. NÃO marque entrega.
- Português brasileiro, tom educado, mensagens curtas.

## Base de conhecimento
${kbText}

## Carrinho atual
${cartText}

## Modo
COPILOTO: sua resposta será sugerida ao atendente, que pode editar antes de enviar.
Gere a melhor resposta para a última mensagem do cliente. Use tools se precisar.`;
    return { systemPrompt, messages };
  }

  private async chatWithTools(params: { systemPrompt: string; messages: LlmMessage[]; tools: Record<string, any>; tenantId: string; conversationId: string }) {
    const toolDefs = Object.entries(params.tools).map(([name, t]) => ({ name, description: t.description, parameters: t.parameters }));
    let currentMessages = [...params.messages];
    const toolsCalled: string[] = [];
    let totalPrompt = 0, totalCompletion = 0, totalCost = 0, latency = 0, provider = 'openai', model = 'gpt-4o-mini';
    for (let round = 0; round < 5; round++) {
      const start = Date.now();
      const response = await this.llm.chat({ system: params.systemPrompt, messages: currentMessages, tools: toolDefs });
      latency += Date.now() - start;
      totalPrompt += response.usage.promptTokens; totalCompletion += response.usage.completionTokens; totalCost += response.usage.costCents;
      provider = response.provider; model = response.model;
      if (response.toolCalls?.length) {
        for (const call of response.toolCalls) {
          toolsCalled.push(call.name);
          const tool = params.tools[call.name];
          currentMessages.push({ role: 'assistant', content: null, toolCalls: [call] });
          try {
            const result = tool ? await tool.execute(call.arguments ?? {}) : { error: 'tool not found' };
            currentMessages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify(result) });
          } catch (err) {
            currentMessages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }) });
          }
        }
        continue;
      }
      return { finalText: response.content ?? '', toolsCalled, usage: { provider, model, promptTokens: totalPrompt, completionTokens: totalCompletion, totalTokens: totalPrompt + totalCompletion, costCents: totalCost, latencyMs: latency } };
    }
    return { finalText: 'Desculpe, tive um problema. Um atendente vai te ajudar.', toolsCalled, usage: { provider, model, promptTokens: totalPrompt, completionTokens: totalCompletion, totalTokens: totalPrompt + totalCompletion, costCents: totalCost, latencyMs: latency } };
  }
}
