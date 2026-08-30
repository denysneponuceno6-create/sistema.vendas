// Precisa ser o primeiro import: registra o parser de int8 antes de qualquer Pool.
import './db/pg-types';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger, ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';

const REQUIRED_ENV = ['DATABASE_URL', 'JWT_SECRET', 'ENCRYPTION_KEK'];

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  // Falhar aqui é melhor que falhar no primeiro login em produção.
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  if (missing.length) {
    logger.error(`Variáveis obrigatórias ausentes: ${missing.join(', ')}`);
    process.exit(1);
  }
  if ((process.env.JWT_SECRET ?? '').length < 32) {
    logger.error('JWT_SECRET precisa de no mínimo 32 caracteres');
    process.exit(1);
  }

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ trustProxy: true, bodyLimit: 5 * 1024 * 1024 }),
  );

  app.setGlobalPrefix('api', {
    // A Meta e a InfinitePay chamam URLs fixas; health fica fora do prefixo
    // para o balanceador não depender do versionamento da API.
    exclude: ['health/live', 'health/ready'],
  });

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }));

  app.enableCors({
    origin: process.env.CORS_ORIGINS?.split(',').map((s) => s.trim()) ?? false,
    credentials: true,
  });

  // Sem isto o BullMQ não fecha os workers no SIGTERM e jobs em voo morrem
  // no meio — inclusive entre a fase 2 e a fase 3 do outbox.
  app.enableShutdownHooks();

  const port = Number(process.env.PORT || 3000);
  await app.listen(port, '0.0.0.0');
  logger.log(`API em http://0.0.0.0:${port}/api`);
}

bootstrap().catch((err) => {
  new Logger('Bootstrap').error('Falha ao iniciar', err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
