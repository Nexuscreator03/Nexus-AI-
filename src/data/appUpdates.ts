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
    id: 'upd-2026-12-22-camera-qr-focus',
    title: 'Leitor de QR Code com análise de segurança + Foco por toque na Câmera',
    summary:
      'O modo câmera agora detecta QR Codes em tempo real (e também em fotos enviadas da galeria ou print) com botão de 1 toque "Verificar segurança com o Nexus". Checagem real de HTTPS, encurtadores/redirecionamentos, falsificação de marca, phishing, redes Wi-Fi, códigos Pix (recebedor/valor/chave) e esquemas perigosos, enviando o link direto clicável apenas quando seguro. Adicionado toque na tela para focar com mira animada, botão de refoco, captura em alta nitidez, zoom e lanterna quando o aparelho oferece suporte.',
    category: 'feature',
    createdAt: Date.parse('2026-12-22T08:06:00-08:00'),
  },
  {
    id: 'upd-2026-12-22-qr-ssrf-protection',
    title: 'Proteção anti-SSRF na verificação de links de QR Code',
    summary:
      'Novo endpoint /api/qr/analyze e validação no servidor com bloqueio rigoroso de IPs privados, loopback, metadados de nuvem, esquemas não-HTTP e limite seguro de redirecionamentos (HEAD manual, até 4 saltos). Links classificados como perigosos nunca são exibidos como clicáveis.',
    category: 'security',
    createdAt: Date.parse('2026-12-22T08:05:00-08:00'),
  },
  {
    id: 'upd-2026-12-22-streaming-anti-freeze',
    title: 'Correção de travamentos no meio das respostas e streaming contínuo',
    summary:
      'Removido o bloqueio de até 1,4 s antes do primeiro trecho que esperava imagens; priorizado o streaming estável (gemini-3.1-flash-lite) em perguntas simples, intermediárias, avançadas (exceto Dev/L4) e buscas já carregadas para evitar quedas por alta demanda (503); aumentado o limite de silêncio no meio do texto (7,5 s -> 14 s); resgate automático convertido para streaming real; e suavizadas as atualizações de tela e rolagem em respostas longas (com limpeza correta no reset).',
    category: 'fix',
    createdAt: Date.parse('2026-12-22T08:01:00-08:00'),
  },
  {
    id: 'upd-2026-12-22-performance-boost',
    title: 'Melhorias de desempenho: failover rápido, modais sob demanda e gzip',
    summary:
      'Circuit breaker agora isola modelos instáveis já na 1ª falha temporária (pulando em 0 ms na próxima mensagem); desabafos emocionais não acionam busca na web à toa; modais pesados e exportação de PDF passaram a carregar sob demanda (~300 KB fora do pacote inicial); MarkdownRenderer memoizado com content-visibility nas mensagens antigas; compressão HTTP gzip no servidor (sem atrasar SSE) e cache de busca independente da ordem das palavras.',
    category: 'improvement',
    createdAt: Date.parse('2026-12-22T07:54:00-08:00'),
  },
  {
    id: 'upd-2026-12-22-humor-greetings',
    title: 'Humor natural, gírias, saudações criativas e correção de PDF/marcadores',
    summary:
      'O Nexus agora ri junto, entra na brincadeira com tiradas leves e criativas quando o usuário usa humor, memes ou gírias (mantendo empatia total em assuntos sensíveis e sobriedade no tom profissional), e usa saudações calorosas adaptadas ao horário do dia. Corrigidos vazamentos de prefixo de cor e blocos sem fechamento na exportação de PDF, limite de tokens de humor rápido e continuidade de gírias.',
    category: 'feature',
    createdAt: Date.parse('2026-12-22T07:48:00-08:00'),
  },
  {
    id: 'upd-2026-12-22-rich-blocks-themes',
    title: 'Correção de blocos de cópia, novos formatos ricos e troca instantânea de tema',
    summary:
      'Corrigidos marcadores ==cor:...== e vazamentos de "```Copiar"; blocos de cópia puros (poemas, cartas e textos prontos sem sujeira visual); novos blocos visuais (métricas, prós/contras, linha do tempo, barras de progresso, recolhíveis e citações destacadas); pesquisa paralela mais rápida e ampla; e troca de tema instantânea (incluindo Ultron sem atraso de animação).',
    category: 'improvement',
    createdAt: Date.parse('2026-12-22T07:20:00-08:00'),
  },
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
