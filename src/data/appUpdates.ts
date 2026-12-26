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
    id: 'upd-2026-12-26-intent-priority-isolation',
    title: 'Prioridade de intenção e fim de assuntos aleatórios nas saudações',
    summary:
      'Nova verificação instantânea de intenção (zero chamadas extras de API) antes de pesquisar, recuperar memória ou gerar resposta. Saudações isoladas como "Opa!" ou "Bom dia!" agora ignoram busca na web e não puxam conversas anteriores nem o contexto antigo da conversa atual; mensagens com saudação + pergunta respondem os dois naturalmente; e o histórico de conversas passadas só é resgatado quando o usuário pede explicitamente para continuar um assunto anterior.',
    category: 'fix',
    createdAt: Date.parse('2026-12-26T15:15:00-08:00'),
  },
  {
    id: 'upd-2026-12-26-three-mode-personality',
    title: 'Sistema de personalidade conversacional adaptativa em 3 climas',
    summary:
      'Evolução da identidade do GearOn sem alterar modelos, pesquisa, raciocínio, memória ou velocidade. Adaptação invisível entre clima descontraído (saudações animadas, espontâneas e com alongamento ocasional de palavras), conversacional (começo natural, resposta clara e fechamento amigável sem forçar piadas) e técnico (rigor e organização com leveza pontual), além de empatia total em temas delicados, uso contextual de emojis e fim de aberturas repetitivas como "Claro!" e "Ótima pergunta!".',
    category: 'feature',
    createdAt: Date.parse('2026-12-26T15:11:00-08:00'),
  },
  {
    id: 'upd-2026-12-26-dynamic-summary-titles',
    title: 'Títulos automáticos curtos no histórico ("resumo do resumo")',
    summary:
      'Removido o botão e a edição manual de nome das conversas na barra lateral. Os títulos agora viram um resumo direto de 2 a 4 palavras (sem copiar perguntas inteiras nem terminar com "?"), atualizando automaticamente conforme o assunto principal e as novas perguntas que chegam — preservando o tema inicial, reagindo a mudanças de assunto e descartando respostas atrasadas fora de ordem.',
    category: 'improvement',
    createdAt: Date.parse('2026-12-26T06:21:00-08:00'),
  },
  {
    id: 'upd-2026-12-26-deep-research-and-checks',
    title: 'Pesquisa profunda paralela, dupla checagem e estilo adaptativo',
    summary:
      'Na pesquisa completa, sub-pesquisas paralelas ampliam a cobertura sem aumentar o tempo de espera, com leitura aprofundada das 3 principais fontes HTTPS (protegidas contra SSRF) e re-busca rápida com termos alternativos/em inglês quando vêm poucos resultados. Adicionados filtro de relevância para eliminar ruído dos trechos, escalonamento automático para debug/comparações/código longo, dupla checagem silenciosa de contas, números e datas cruzados entre fontes e adaptação contínua de estilo salva localmente entre conversas.',
    category: 'feature',
    createdAt: Date.parse('2026-12-26T06:16:00-08:00'),
  },
  {
    id: 'upd-2026-12-26-speed-engine-upgrades',
    title: 'Motor de velocidade: pré-aquecimento, cache inteligente e corrida paralela',
    summary:
      'Novo endpoint /api/chat/prewarm acionado silenciosamente enquanto o usuário digita; cache de pesquisa com validade por tipo de assunto (6 horas para temas fixos e stale-while-revalidate para notícias/cotações ao vivo); previsão de nível pelo ritmo recente da conversa (lane técnica/pesquisa/casual); corrida paralela de modelos (hedge após 700 ms) em respostas rápidas sem busca; cache canônico para pesquisas equivalentes; conexões HTTP/HTTPS keep-alive persistentes e validação de URLs em cache por mais tempo.',
    category: 'improvement',
    createdAt: Date.parse('2026-12-26T06:14:00-08:00'),
  },
  {
    id: 'upd-2026-12-26-playful-nonsense-banter',
    title: 'Brincadeiras sem sentido e bom humor contínuo na conversa',
    summary:
      'O GearOn agora identifica instantaneamente palavras inventadas ou zoeiras leves (como "Abuebe" ou "Xablau") sem acionar busca na internet, respondendo rápido em L1 e entrando na brincadeira em vez de dizer que não entendeu. Quando o usuário mantém um clima engraçado nas mensagens recentes, o assistente pode soltar comentários leves e divertidos sem perder a precisão.',
    category: 'feature',
    createdAt: Date.parse('2026-12-26T06:00:00-08:00'),
  },
  {
    id: 'upd-2026-12-26-audio-pretranscribe-pwa',
    title: 'Leitura e pré-transcrição de áudio corrigidas + PWA GearOn',
    summary:
      'Corrigido o bug do prefixo ;codecs=opus que impedia a transcrição de gravações no Chrome/Edge/Firefox/Android e ajustada a gravação móvel em contêiner único com cancelamento de eco/ruído e requestData(). Adicionado /api/audio/transcribe para pré-transcrever áudios em segundo plano assim que são anexados ou enviados (deixando o envio quase instantâneo) e atualizado o nome do aplicativo instalado no celular (PWA) para GearOn.',
    category: 'fix',
    createdAt: Date.parse('2026-12-26T05:55:00-08:00'),
  },
  {
    id: 'upd-2026-12-26-gearon-identity-and-sources',
    title: 'Identidade GearOn, energia adaptativa, fontes limpas e chat minimalista',
    summary:
      'Assistente renomeado para GearOn (topo lateral GearOn AI e título inicial levemente maior), citando a NexusBye apenas quando perguntado diretamente quem criou o app. Personalidade agora acompanha usuários animados/empolgados com emojis variados por assunto; removido o ícone/nome pequeno acima das respostas (mantendo só a foto de perfil); e exibição de fontes limitada às 3–4 mais importantes usando buscas adaptadas à intenção.',
    category: 'feature',
    createdAt: Date.parse('2026-12-26T05:45:00-08:00'),
  },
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
