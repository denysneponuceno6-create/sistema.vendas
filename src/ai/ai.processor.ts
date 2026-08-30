import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { AiService } from './ai.service';

@Processor('inbound')
export class AiProcessor extends WorkerHost {
  private readonly logger = new Logger(AiProcessor.name);
  constructor(private readonly aiService: AiService) { super(); }

  async process(job: Job) {
    if (job.name === 'process-conversation') {
      try {
        const result = await this.aiService.runCopilot(job.data.conversationId);
        if (result) this.logger.debug(`Sugestão ${result.suggestionId} para ${job.data.conversationId}`);
      } catch (err) {
        this.logger.error(`Copiloto falhou`, err);
      }
    }
  }
}
