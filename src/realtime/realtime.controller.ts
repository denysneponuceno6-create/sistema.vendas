import { Controller, Sse, Req, UseGuards, MessageEvent } from '@nestjs/common';
import { Observable, interval, map, merge } from 'rxjs';
import { AuthGuard } from '../auth/auth.guard';
import { RealtimeService } from './realtime.service';

@Controller('realtime')
@UseGuards(AuthGuard)
export class RealtimeController {
  constructor(private readonly realtime: RealtimeService) {}

  /**
   * SSE em vez de WebSocket: o tráfego aqui é unidirecional (servidor → painel),
   * atravessa proxy e balanceador sem upgrade de protocolo, e reconecta sozinho
   * no navegador. WebSocket só se o painel precisar empurrar dados de volta.
   *
   * O heartbeat de 25s existe porque proxy ocioso derruba conexão em 30s ou 60s
   * na maioria das configurações padrão de Nginx.
   */
  @Sse()
  stream(@Req() req: any): Observable<MessageEvent> {
    const tenantId = req.user.tenantId;
    const heartbeat = interval(25_000).pipe(
      map(() => ({ data: { type: 'ping', at: new Date().toISOString() } }) as MessageEvent),
    );
    return merge(this.realtime.stream(tenantId) as unknown as Observable<MessageEvent>, heartbeat);
  }
}
