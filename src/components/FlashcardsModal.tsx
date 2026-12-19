import React, { useEffect, useState } from 'react';
import {
  X,
  Layers,
  HelpCircle,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Shuffle,
  CheckCircle2,
  XCircle,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { ThemeMode } from '../types/chat';
import { getThemeColors } from '../utils/themeStyles';
import { cyberAudio } from '../utils/audio';

export interface StudyFlashcard {
  front: string;
  back: string;
}

export interface StudyQuizQuestion {
  question: string;
  options: string[];
  answerIndex: number;
  explanation: string;
}

export interface StudyDeck {
  title: string;
  flashcards: StudyFlashcard[];
  quiz: StudyQuizQuestion[];
  sourcePreview?: string;
}

const LAST_DECK_KEY = 'nexus_last_study_deck_v1';

interface FlashcardsModalProps {
  isOpen: boolean;
  onClose: () => void;
  sourceContent: string;
  theme: ThemeMode;
}

function loadSavedDeck(): StudyDeck | null {
  try {
    const raw = localStorage.getItem(LAST_DECK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || (!Array.isArray(parsed.flashcards) && !Array.isArray(parsed.quiz))) return null;
    return parsed;
  } catch {
    return null;
  }
}

export const FlashcardsModal: React.FC<FlashcardsModalProps> = ({
  isOpen,
  onClose,
  sourceContent,
  theme,
}) => {
  const [tab, setTab] = useState<'cards' | 'quiz'>('cards');
  const [deck, setDeck] = useState<StudyDeck | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Flashcards state
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [masteredIds, setMasteredIds] = useState<number[]>([]);

  // Quiz state
  const [quizIndex, setQuizIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [quizScore, setQuizScore] = useState(0);
  const [quizFinished, setQuizFinished] = useState(false);

  const colors = getThemeColors(theme);

  const resetProgress = () => {
    setCardIndex(0);
    setFlipped(false);
    setMasteredIds([]);
    setQuizIndex(0);
    setSelectedOption(null);
    setQuizScore(0);
    setQuizFinished(false);
  };

  const generateDeck = async (content: string) => {
    const clean = content.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/study/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: clean }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Não foi possível gerar os flashcards.');
      }
      const nextDeck: StudyDeck = {
        title: data.title || 'Sessão de Estudo',
        flashcards: Array.isArray(data.flashcards) ? data.flashcards : [],
        quiz: Array.isArray(data.quiz) ? data.quiz : [],
        sourcePreview: clean.slice(0, 120),
      };
      setDeck(nextDeck);
      resetProgress();
      try {
        localStorage.setItem(LAST_DECK_KEY, JSON.stringify(nextDeck));
      } catch {}
    } catch (err: any) {
      setError(err?.message || 'Erro ao gerar material de estudo.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const clean = sourceContent.trim();
    if (!clean) {
      const saved = loadSavedDeck();
      if (saved) setDeck(saved);
      return;
    }
    const preview = clean.slice(0, 120);
    const saved = loadSavedDeck();
    if (saved && saved.sourcePreview === preview && (saved.flashcards.length > 0 || saved.quiz.length > 0)) {
      setDeck(saved);
      resetProgress();
      return;
    }
    void generateDeck(clean);
  }, [isOpen, sourceContent]);

  if (!isOpen) return null;

  const cards = deck?.flashcards || [];
  const quizItems = deck?.quiz || [];
  const currentCard = cards[cardIndex];
  const currentQuestion = quizItems[quizIndex];

  const handleShuffleCards = () => {
    if (cards.length < 2 || !deck) return;
    cyberAudio.playClick();
    const shuffled = [...cards].sort(() => Math.random() - 0.5);
    setDeck({ ...deck, flashcards: shuffled });
    setCardIndex(0);
    setFlipped(false);
    setMasteredIds([]);
  };

  const toggleMastered = () => {
    cyberAudio.playToggle(!masteredIds.includes(cardIndex));
    setMasteredIds((prev) =>
      prev.includes(cardIndex) ? prev.filter((i) => i !== cardIndex) : [...prev, cardIndex]
    );
  };

  const handleAnswerQuiz = (optIndex: number) => {
    if (selectedOption !== null || !currentQuestion) return;
    setSelectedOption(optIndex);
    if (optIndex === currentQuestion.answerIndex) {
      cyberAudio.playLike();
      setQuizScore((s) => s + 1);
    } else {
      cyberAudio.playError();
    }
  };

  const handleNextQuiz = () => {
    cyberAudio.playClick();
    if (quizIndex + 1 >= quizItems.length) {
      setQuizFinished(true);
    } else {
      setQuizIndex((i) => i + 1);
      setSelectedOption(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-fadeIn"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-lg max-h-[88vh] overflow-y-auto scrollbar-thin rounded-2xl border p-5 space-y-4 shadow-2xl ${colors.panelBg} ${colors.borderStrong}`}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`p-2 rounded-xl border ${colors.badgeBg}`}>
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-['Space_Grotesk'] font-bold text-base text-white truncate">
                {deck?.title || 'Flashcards & Quiz'}
              </h3>
              <p className="text-[11px] font-mono text-slate-400">
                Revise o conteúdo da resposta de forma interativa
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            title="Fechar estudo"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Loading state */}
        {loading && (
          <div className="py-12 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className={`w-7 h-7 animate-spin ${colors.accent}`} />
            <p className="text-xs font-mono text-slate-300">Criando flashcards e quiz a partir desta resposta...</p>
          </div>
        )}

        {/* Error state */}
        {!loading && error && (
          <div className="p-4 rounded-xl bg-rose-950/35 border border-rose-500/40 text-center space-y-3">
            <p className="text-xs font-mono text-rose-200">{error}</p>
            <button
              type="button"
              onClick={() => void generateDeck(sourceContent)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-mono cursor-pointer ${colors.badgeBg}`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Tentar novamente</span>
            </button>
          </div>
        )}

        {/* Content */}
        {!loading && !error && deck && (
          <>
            {/* Tabs + regenerate */}
            <div className="flex items-center gap-2">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-black/40 border border-white/10 text-xs font-mono flex-1">
                <button
                  type="button"
                  onClick={() => {
                    cyberAudio.playTab();
                    setTab('cards');
                  }}
                  className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg transition-all cursor-pointer ${
                    tab === 'cards' ? colors.badgeBg : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Flashcards ({cards.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    cyberAudio.playTab();
                    setTab('quiz');
                  }}
                  className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg transition-all cursor-pointer ${
                    tab === 'quiz' ? colors.badgeBg : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>Quiz ({quizItems.length})</span>
                </button>
              </div>
              {sourceContent.trim().length >= 25 && (
                <button
                  type="button"
                  onClick={() => void generateDeck(sourceContent)}
                  className="p-2 rounded-xl border border-white/15 bg-black/35 hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0"
                  title="Gerar novos cartões"
                >
                  <Sparkles className="w-4 h-4" />
                </button>
              )}
            </div>

            {tab === 'cards' && currentCard && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                  <span>
                    Cartão {cardIndex + 1} de {cards.length}
                  </span>
                  <span className="text-emerald-300">
                    Dominados: {masteredIds.length}/{cards.length}
                  </span>
                </div>

                {/* Progress bar */}
                <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-400 to-cyan-400 transition-all duration-300"
                    style={{ width: `${cards.length ? ((cardIndex + 1) / cards.length) * 100 : 0}%` }}
                  />
                </div>

                {/* Flip card */}
                <button
                  type="button"
                  onClick={() => {
                    cyberAudio.playClick();
                    setFlipped((v) => !v);
                  }}
                  className={`w-full min-h-[180px] p-5 rounded-2xl border text-left flex flex-col justify-between transition-all cursor-pointer ${
                    flipped
                      ? 'bg-emerald-950/25 border-emerald-400/45 shadow-[0_8px_24px_rgba(16,185,129,0.14)]'
                      : 'bg-black/45 border-white/15 hover:border-white/30'
                  }`}
                >
                  <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    {flipped ? 'Resposta · toque para voltar' : 'Pergunta · toque para virar'}
                  </span>
                  <p className="text-sm sm:text-base text-white leading-relaxed my-3">
                    {flipped ? currentCard.back : currentCard.front}
                  </p>
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                    <span>{masteredIds.includes(cardIndex) ? 'Marcado como dominado' : 'Em revisão'}</span>
                    <span>↻ Virar</span>
                  </div>
                </button>

                {/* Controls */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={cardIndex === 0}
                    onClick={() => {
                      cyberAudio.playClick();
                      setCardIndex((i) => Math.max(0, i - 1));
                      setFlipped(false);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-white/15 bg-black/35 hover:bg-white/10 text-xs font-mono text-slate-200 disabled:opacity-35 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Anterior</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={toggleMastered}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-mono cursor-pointer transition-colors ${
                        masteredIds.includes(cardIndex)
                          ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200'
                          : 'bg-black/35 border-white/15 text-slate-300 hover:text-white'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{masteredIds.includes(cardIndex) ? 'Dominei' : 'Marcar'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleShuffleCards}
                      className="p-1.5 rounded-lg border border-white/15 bg-black/35 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                      title="Embaralhar cartões"
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={cardIndex + 1 >= cards.length}
                    onClick={() => {
                      cyberAudio.playClick();
                      setCardIndex((i) => Math.min(cards.length - 1, i + 1));
                      setFlipped(false);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-white/15 bg-black/35 hover:bg-white/10 text-xs font-mono text-slate-200 disabled:opacity-35 cursor-pointer"
                  >
                    <span>Próximo</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {tab === 'quiz' && quizItems.length > 0 && (
              <div className="space-y-3">
                {quizFinished ? (
                  <div className="p-6 rounded-2xl bg-black/40 border border-white/15 text-center space-y-3">
                    <CheckCircle2 className="w-9 h-9 text-emerald-400 mx-auto" />
                    <p className="text-lg font-['Space_Grotesk'] font-bold text-white">
                      Você acertou {quizScore} de {quizItems.length}!
                    </p>
                    <p className="text-xs font-mono text-slate-400">
                      {quizScore === quizItems.length
                        ? 'Mandou muito bem! Domínio total do assunto.'
                        : quizScore >= Math.ceil(quizItems.length / 2)
                        ? 'Bom resultado! Revise os flashcards para cravar 100%.'
                        : 'Vale dar mais uma volta nos flashcards e tentar de novo.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        cyberAudio.playClick();
                        setQuizIndex(0);
                        setSelectedOption(null);
                        setQuizScore(0);
                        setQuizFinished(false);
                      }}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border text-xs font-mono font-semibold cursor-pointer ${colors.badgeBg}`}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Refazer quiz</span>
                    </button>
                  </div>
                ) : (
                  currentQuestion && (
                    <>
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                        <span>
                          Pergunta {quizIndex + 1} de {quizItems.length}
                        </span>
                        <span className="text-emerald-300">Acertos: {quizScore}</span>
                      </div>

                      <div className="p-4 rounded-2xl bg-black/45 border border-white/15 space-y-3">
                        <p className="text-sm font-medium text-white leading-relaxed">
                          {currentQuestion.question}
                        </p>

                        <div className="space-y-2">
                          {currentQuestion.options.map((opt, idx) => {
                            const isPicked = selectedOption === idx;
                            const isRight = idx === currentQuestion.answerIndex;
                            const answered = selectedOption !== null;
                            let optClass =
                              'bg-white/[0.04] border-white/10 text-slate-200 hover:bg-white/[0.09] hover:border-white/25';
                            if (answered) {
                              if (isRight) {
                                optClass = 'bg-emerald-950/60 border-emerald-400/70 text-emerald-100';
                              } else if (isPicked) {
                                optClass = 'bg-rose-950/60 border-rose-400/70 text-rose-100';
                              } else {
                                optClass = 'bg-black/25 border-white/5 text-slate-500';
                              }
                            }
                            return (
                              <button
                                key={idx}
                                type="button"
                                disabled={answered}
                                onClick={() => handleAnswerQuiz(idx)}
                                className={`w-full text-left px-3 py-2.5 rounded-xl border text-xs sm:text-[13px] transition-all flex items-center justify-between gap-2 ${
                                  answered ? 'cursor-default' : 'cursor-pointer'
                                } ${optClass}`}
                              >
                                <span>{opt}</span>
                                {answered && isRight && <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />}
                                {answered && isPicked && !isRight && <XCircle className="w-4 h-4 text-rose-300 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>

                        {selectedOption !== null && currentQuestion.explanation && (
                          <p className="text-[11px] font-mono text-slate-300 pt-2 border-t border-white/10 leading-relaxed">
                            {currentQuestion.explanation}
                          </p>
                        )}
                      </div>

                      {selectedOption !== null && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={handleNextQuiz}
                            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-mono font-bold cursor-pointer ${colors.sendBtn}`}
                          >
                            <span>{quizIndex + 1 >= quizItems.length ? 'Ver resultado' : 'Próxima pergunta'}</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </>
                  )
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
