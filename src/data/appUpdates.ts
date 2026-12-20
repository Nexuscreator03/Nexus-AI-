export type AppUpdateCategory = 'feature' | 'fix' | 'improvement' | 'security';

export interface AppUpdateEntry {
  id: string;
  title: string;
  summary: string;
  category: AppUpdateCategory;
  createdAt: number; // Unix timestamp ms (date + time)
  isCustom?: boolean;
}

/**
 * Histórico oficial das atualizações recentes do aplicativo (exibido no Painel Admin).
 * Novas entradas também podem ser registradas diretamente pelo administrador na nuvem.
 */
export const BUILTIN_APP_UPDATES: AppUpdateEntry[] = [
  {
    id: 'upd-2026-12-20-visual-admin',
    title: 'Fotos específicas de produtos + aba de Atualizações no Admin',
    summary:
      'A busca visual agora usa pesquisa específica de imagens (DuckDuckGo BR) com filtro rigoroso de marca/modelo e extração real de preços das lojas. Os cards discretos foram movidos para o topo da resposta (com arraste lateral apenas quando há mais de 1 imagem). Adicionada a aba Atualizações no Painel Admin com resumo, data e hora.',
    category: 'improvement',
    createdAt: Date.parse('2026-12-20T14:15:00-08:00'),
  },
  {
    id: 'upd-2026-12-20-memory-commands',
    title: 'Memorização exclusiva por comandos de chat e voz',
    summary:
      'Removidos os botões manuais de Memorizar da barra superior e do modo ao vivo. Agora a memorização permanente é ativada apenas por comandos naturais (ex.: "memorize", "guarda essa conversa", "lembra disso"), mantendo o selo Memorizada e preservando a lembrança mesmo após apagar a conversa.',
    category: 'feature',
    createdAt: Date.parse('2026-12-20T14:12:00-08:00'),
  },
  {
    id: 'upd-2026-12-20-live-search',
    title: 'Correção da transcrição ao vivo e pesquisa em tempo real ampliada',
    summary:
      'Adicionados heartbeat ping/pong, reconexão automática com retomada de contexto e reativação do AudioContext no modo de voz ao vivo para impedir que a transcrição pare. Pesquisa em tempo real expandida com feeds G1, BBC Brasil, UOL, câmbio (ExchangeRate-API), criptomoedas (CoinGecko) e cotações (Yahoo Finance).',
    category: 'fix',
    createdAt: Date.parse('2026-12-20T14:07:00-08:00'),
  },
  {
    id: 'upd-2026-12-20-rules-memory',
    title: 'Persistência de conversas memorizadas na nuvem',
    summary:
      'Regras do Firestore e sincronização de perfil atualizadas para armazenar resumos de conversas memorizadas (limite seguro de até 40 itens) e sinalizar conversas memorizadas com selo dedicado na lista lateral, nas mensagens e na área da conta.',
    category: 'security',
    createdAt: Date.parse('2026-12-20T14:05:00-08:00'),
  },
];
