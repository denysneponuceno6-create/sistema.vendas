import { types } from 'pg';

/**
 * ARMADILHA DO DINHEIRO EM CENTAVOS.
 *
 * Por padrão o driver `pg` devolve BIGINT (int8, OID 20) como STRING, não como
 * BigInt — a escolha é deliberada, porque um int8 não cabe em Number sem perda.
 *
 * O efeito colateral é que todo campo `*_cents` chega como '4990'. Qualquer
 * conta que misture isso com BigInt estoura com
 *
 *     TypeError: Cannot mix BigInt and other types, use explicit conversions
 *
 * e, pior, uma conta que use `+` faz concatenação silenciosa: '4990' + '1000'
 * vira '49901000'. O erro barulhento é o cenário bom.
 *
 * Converter no driver resolve de uma vez, em vez de exigir BigInt(x) em cada
 * um dos pontos onde dinheiro é lido.
 *
 * Este arquivo precisa ser importado ANTES de qualquer Pool ser criado.
 */
types.setTypeParser(types.builtins.INT8, (v) => BigInt(v));

/**
 * JSON.stringify não sabe serializar BigInt e levanta TypeError. Emitir como
 * string também é o comportamento certo na resposta HTTP: um total em centavos
 * acima de 2^53 perderia precisão se virasse número em JavaScript no cliente.
 */
(BigInt.prototype as unknown as { toJSON(): string }).toJSON = function () {
  return this.toString();
};
