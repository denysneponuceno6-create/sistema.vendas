import { useCallback, useRef, useState } from 'react';

/**
 * Mede a largura real do elemento.
 *
 * Duas armadilhas resolvidas aqui:
 *
 * 1. O ResponsiveContainer do Recharts mede uma vez na montagem. Dentro de um
 *    grid do CSS essa medição acontece antes do layout assentar: o eixo é
 *    redesenhado com a largura nova, mas a escala dos dados fica com a antiga,
 *    e o gráfico aparece espremido num canto.
 *
 * 2. Um ref comum com useEffect não serve quando a tela mostra esqueleto antes
 *    dos dados. O efeito roda na montagem, quando o nó do gráfico ainda não
 *    existe, e nunca mais volta a rodar — o gráfico fica com largura zero e
 *    simplesmente não aparece. Callback ref dispara no momento em que o nó
 *    entra e sai do DOM, que é exatamente o que se precisa aqui.
 */
export function useWidth<T extends HTMLElement>(): [(node: T | null) => void, number] {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver>();

  const ref = useCallback((node: T | null) => {
    observer.current?.disconnect();
    if (!node) return;
    observer.current = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      setWidth((prev) => (Math.abs(prev - w) > 1 ? w : prev));
    });
    observer.current.observe(node);
    setWidth(Math.round(node.getBoundingClientRect().width));
  }, []);

  return [ref, width];
}
