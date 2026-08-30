import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class WhatsAppProvider {
  private readonly logger = new Logger(WhatsAppProvider.name);
  private readonly baseUrl = 'https://graph.facebook.com/v20.0';

  async sendText(params: { phoneNumberId: string; accessToken: string; to: string; body: string }) {
    const res = await fetch(`${this.baseUrl}/${params.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${params.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: params.to.replace(/\D/g, ''), type: 'text', text: { body: params.body } }),
    });
    if (!res.ok) { const text = await res.text(); throw new Error(`WhatsApp sendText failed: ${res.status} ${text}`); }
    const data = await res.json();
    return { messageId: data.messages?.[0]?.id as string };
  }

  async sendTemplate(params: { phoneNumberId: string; accessToken: string; to: string; templateName: string; languageCode?: string; components?: any[] }) {
    const res = await fetch(`${this.baseUrl}/${params.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${params.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: params.to.replace(/\D/g, ''), type: 'template', template: { name: params.templateName, language: { code: params.languageCode ?? 'pt_BR' }, components: params.components ?? [] } }),
    });
    if (!res.ok) { const text = await res.text(); throw new Error(`WhatsApp sendTemplate failed: ${res.status} ${text}`); }
    const data = await res.json();
    return { messageId: data.messages?.[0]?.id as string };
  }

  async downloadMedia(params: { mediaId: string; accessToken: string }): Promise<{ buffer: Buffer; mimeType: string }> {
    const metaRes = await fetch(`${this.baseUrl}/${params.mediaId}`, { headers: { Authorization: `Bearer ${params.accessToken}` } });
    if (!metaRes.ok) throw new Error('Failed to get media URL');
    const meta = await metaRes.json();
    const binRes = await fetch(meta.url, { headers: { Authorization: `Bearer ${params.accessToken}` } });
    if (!binRes.ok) throw new Error('Failed to download media');
    return { buffer: Buffer.from(await binRes.arrayBuffer()), mimeType: meta.mime_type || 'application/octet-stream' };
  }
}
