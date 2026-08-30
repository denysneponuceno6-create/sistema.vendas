import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';

/**
 * Erro não tratado nunca vaza detalhe interno para o cliente HTTP.
 * O correlationId liga a resposta ao stack trace no log.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse();
    const request = ctx.getRequest();

    const isHttp = exception instanceof HttpException;
    const pg = mapPostgresError(exception);
    const status = isHttp
      ? exception.getStatus()
      : (pg?.status ?? HttpStatus.INTERNAL_SERVER_ERROR);
    const correlationId = randomUUID();

    if (!isHttp || status >= 500) {
      this.logger.error(
        `[${correlationId}] ${request?.method} ${request?.url} -> ${status}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const body = isHttp
      ? (exception.getResponse() as Record<string, unknown>)
      : (pg ? { message: pg.message } : { message: 'Erro interno' });

    response.status(status).send({
      statusCode: status,
      correlationId,
      ...(typeof body === 'string' ? { message: body } : body),
    });
  }
}

/**
 * Violação de constraint do Postgres não é erro de servidor — é o banco
 * recusando um dado inválido. Devolver 500 esconde do cliente que ele pode
 * corrigir e repetir, e enche o log de erro com o que é regra funcionando.
 */
function mapPostgresError(err: unknown): { status: number; message: string } | null {
  const e = err as { code?: string; constraint?: string; detail?: string };
  if (!e?.code) return null;
  switch (e.code) {
    case '23505': // unique_violation
      return { status: HttpStatus.CONFLICT, message: `Registro duplicado (${e.constraint ?? 'unique'})` };
    case '23503': // foreign_key_violation
      return { status: HttpStatus.BAD_REQUEST, message: 'Referência inexistente' };
    case '23514': // check_violation
      return { status: HttpStatus.BAD_REQUEST, message: `Valor inválido (${e.constraint ?? 'check'})` };
    case '23502': // not_null_violation
      return { status: HttpStatus.BAD_REQUEST, message: 'Campo obrigatório ausente' };
    default:
      return null;
  }
}
