import { Processor, WorkerHost, InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { Logger } from '@nestjs/common';
import { Kysely } from 'kysely';
import { v7 as uuidv7 } from 'uuid';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import type { DB } from '../db/types';
import { InjectSystemKysely } from '../db/kysely.decorator';
import { WhatsAppProvider } from './whatsapp.provider';
import { CryptoService } from '../common/crypto.service';

/**
 * Baixa mídia recebida e guarda no S3/MinIO.
 *
 * Precisa rodar no recebimento, não sob demanda: o media_id da Meta expira em
 * cerca de 30 dias. Se o painel só for buscar o áudio quando alguém abrir a
 * conversa, ele já sumiu.
 *
 * Áudio entra na fila de transcrição — a IA não enxerga forma de onda, e a
 * seção 5 da spec lista áudio como tipo de primeira classe na conversa.
 */
@Processor('media')
export class MediaProcessor extends WorkerHost {
  private readonly logger = new Logger(MediaProcessor.name);
  private readonly s3: S3Client;
  private readonly bucket = process.env.S3_BUCKET || 'whatsapp-media';

  constructor(
    @InjectSystemKysely() private readonly db: Kysely<DB>,
    private readonly whatsapp: WhatsAppProvider,
    private readonly crypto: CryptoService,
    @InjectQueue('media') private readonly mediaQueue: Queue,
  ) {
    super();
    this.s3 = new S3Client({
      region: process.env.S3_REGION || 'us-east-1',
      endpoint: process.env.S3_ENDPOINT,
      forcePathStyle: !!process.env.S3_ENDPOINT, // MinIO exige path-style
      credentials: process.env.S3_ACCESS_KEY_ID
        ? {
            accessKeyId: process.env.S3_ACCESS_KEY_ID,
            secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '',
          }
        : undefined,
    });
  }

  async process(job: Job): Promise<void> {
    if (job.name !== 'download') return;
    const { messageId, mediaId, kind, tenantId, channelId } = job.data as {
      messageId: string; mediaId: string; kind: string; tenantId: string; channelId: string;
    };

    const channel = await this.db.selectFrom('channels').selectAll()
      .where('id', '=', channelId).executeTakeFirstOrThrow();

    const accessToken = this.crypto.decrypt(
      channel.credentials_ciphertext as Buffer,
      `${channel.tenant_id}|channels|${channel.id}`,
    );

    const { buffer, mimeType } = await this.whatsapp.downloadMedia({ mediaId, accessToken });
    const key = `${tenantId}/${new Date().toISOString().slice(0, 10)}/${mediaId}`;

    await this.s3.send(new PutObjectCommand({
      Bucket: this.bucket, Key: key, Body: buffer, ContentType: mimeType,
    }));

    const attachmentId = uuidv7();
    const isAudio = kind === 'audio';

    await this.db.insertInto('message_attachments').values({
      id: attachmentId, tenant_id: tenantId, message_id: messageId,
      kind, mime_type: mimeType, storage_key: key, channel_media_id: mediaId,
      file_size_bytes: buffer.length,
      transcription_status: isAudio ? 'pending' : 'skipped',
      created_at: new Date(),
    }).execute();

    if (isAudio) {
      await this.mediaQueue.add('transcribe', { attachmentId, tenantId, key }, {
        jobId: `transcribe-${attachmentId}`,
      });
    }

    this.logger.debug(`Mídia ${mediaId} salva em ${key}`);
  }
}
