import React, { useState } from 'react';
import { Globe, ChevronDown, ChevronUp, ExternalLink, Search, Compass, Newspaper, ShieldCheck, AlertTriangle } from 'lucide-react';
import { GroundingSource, VerificationSummary } from '../types/chat';
import { cyberAudio } from '../utils/audio';

interface GroundingSourcesProps {
  sources: GroundingSource[];
  queries?: string[];
  verification?: VerificationSummary;
}

export const GroundingSources: React.FC<GroundingSourcesProps> = ({ sources, queries, verification }) => {
  // Open by default showing only the top most important sources
  const [expanded, setExpanded] = useState(true);

  if ((!sources || sources.length === 0) && (!queries || queries.length === 0)) {
    return null;
  }

  // Deduplicate sources by URI and show only the top 4 most important sources
  const uniqueSources = (sources || [])
    .filter((src, index, self) => index === self.findIndex((s) => s.uri === src.uri))
    .slice(0, 4);

  const mainQuery = queries && queries.length > 0 ? queries[0] : '';

  return (
    <div className="mt-4 pt-3.5 border-t border-cyan-500/25 text-xs">
      <button
        onClick={() => {
          cyberAudio.playTab();
          setExpanded(!expanded);
        }}
        className="flex items-center justify-between w-full text-left text-cyan-400 hover:text-cyan-300 py-1 transition-colors group"
      >
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-cyan-400 group-hover:rotate-45 transition-transform" />
          <span className="font-mono font-semibold tracking-wide text-xs">
            Fontes Principais ({uniqueSources.length})
          </span>
          {verification && verification.ran && verification.verdict !== 'skipped' && (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono border ${
                verification.verdict === 'verified'
                  ? 'bg-emerald-950/70 border-emerald-500/35 text-emerald-300'
                  : verification.verdict === 'revised'
                  ? 'bg-cyan-950/70 border-cyan-500/35 text-cyan-200'
                  : 'bg-amber-950/70 border-amber-500/35 text-amber-200'
              }`}
              title={
                verification.issuesFound?.length
                  ? verification.issuesFound.join(' | ')
                  : `${verification.claimsChecked} afirmações conferidas`
              }
            >
              {verification.verdict === 'verified' || verification.verdict === 'revised' ? (
                <ShieldCheck className="w-3 h-3 shrink-0" />
              ) : (
                <AlertTriangle className="w-3 h-3 shrink-0" />
              )}
              {verification.verdict === 'verified'
                ? 'Verificado'
                : verification.verdict === 'revised'
                ? 'Revisado'
                : verification.verdict === 'false_premise'
                ? 'Premissa corrigida'
                : 'Incerteza sinalizada'}
            </span>
          )}
          {queries && queries.length > 0 && (
            <span className="hidden sm:inline-block px-2 py-0.5 rounded text-[10px] font-mono bg-cyan-950/80 border border-cyan-500/30 text-cyan-300">
              {queries.length} {queries.length === 1 ? 'consulta' : 'consultas'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-cyan-400/80 group-hover:text-cyan-300 font-mono text-[11px]">
          <span>{expanded ? 'Ocultar' : 'Ver fontes'}</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </div>
      </button>

      {expanded && (
        <div className="mt-3 space-y-3 animate-fadeIn">
          {/* Query tags and instant Google Search link */}
          {queries && queries.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl bg-[#061427]/80 border border-cyan-500/25">
              <div className="flex items-center flex-wrap gap-1.5">
                <span className="text-[11px] font-mono text-cyan-400/90 flex items-center gap-1 font-semibold">
                  <Search className="w-3 h-3 text-cyan-400" /> Consultas:
                </span>
                {queries.map((q, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-0.5 rounded-md bg-cyan-950 text-cyan-200 border border-cyan-500/30 text-[11px] font-mono"
                  >
                    "{q}"
                  </span>
                ))}
              </div>

              {mainQuery && (
                <div className="flex flex-wrap items-center gap-1.5 shrink-0 pt-1 sm:pt-0">
                  <a
                    href={`https://www.google.com/search?q=${encodeURIComponent(mainQuery)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-950/90 hover:bg-cyan-900 border border-cyan-500/30 hover:border-cyan-400 text-cyan-300 hover:text-cyan-100 text-[11px] font-mono transition-all shadow-sm"
                  >
                    <Compass className="w-3 h-3 text-cyan-400" />
                    <span>Google</span>
                    <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                  </a>

                  <a
                    href={`https://news.google.com/search?q=${encodeURIComponent(mainQuery)}&hl=pt-BR&gl=BR&ceid=BR%3Apt-419`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-950/90 hover:bg-cyan-900 border border-cyan-500/30 hover:border-cyan-400 text-cyan-300 hover:text-cyan-100 text-[11px] font-mono transition-all shadow-sm"
                  >
                    <Newspaper className="w-3 h-3 text-cyan-400" />
                    <span>Notícias</span>
                    <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                  </a>

                  <a
                    href={`https://www.youtube.com/results?search_query=${encodeURIComponent(mainQuery)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-950/90 hover:bg-cyan-900 border border-cyan-500/30 hover:border-cyan-400 text-cyan-300 hover:text-cyan-100 text-[11px] font-mono transition-all shadow-sm"
                  >
                    <span>YouTube</span>
                    <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                  </a>

                  <a
                    href={`https://www.reddit.com/search/?q=${encodeURIComponent(mainQuery)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-950/90 hover:bg-cyan-900 border border-cyan-500/30 hover:border-cyan-400 text-cyan-300 hover:text-cyan-100 text-[11px] font-mono transition-all shadow-sm"
                  >
                    <span>Reddit</span>
                    <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                  </a>

                  <a
                    href={`https://x.com/search?q=${encodeURIComponent(mainQuery)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-950/90 hover:bg-cyan-900 border border-cyan-500/30 hover:border-cyan-400 text-cyan-300 hover:text-cyan-100 text-[11px] font-mono transition-all shadow-sm"
                  >
                    <span>X</span>
                    <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                  </a>
                </div>
              )}
            </div>
          )}

          {/* Grid of verified sources & sites */}
          {uniqueSources.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {uniqueSources.map((source, idx) => {
                let domain = '';
                try {
                  domain = new URL(source.uri).hostname.replace('www.', '');
                } catch {
                  domain = source.uri;
                }

                // Favicon via Google service
                const faviconUrl = `https://www.google.com/s2/favicons?domain=${domain}&sz=32`;

                return (
                  <a
                    key={idx}
                    href={source.uri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-[#061224] hover:bg-[#0a203d] border border-cyan-500/20 hover:border-cyan-400/60 transition-all text-slate-200 hover:text-cyan-100 group/item shadow-sm hover:shadow-[0_0_15px_rgba(6,182,212,0.2)]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="relative w-7 h-7 rounded-lg bg-cyan-950/90 border border-cyan-500/30 flex items-center justify-center shrink-0 overflow-hidden">
                        <img
                          src={faviconUrl}
                          alt=""
                          className="w-4 h-4 object-contain"
                          onError={(e) => {
                            // Fallback to number if favicon fails
                            (e.target as HTMLElement).style.display = 'none';
                          }}
                        />
                        <span className="text-[10px] font-mono text-cyan-400 font-bold absolute">
                          {idx + 1}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-xs truncate group-hover/item:text-cyan-300 leading-snug">
                          {source.title || domain}
                        </p>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="text-[11px] text-cyan-400/70 font-mono truncate">{domain}</p>
                          {source.trustTier && source.trustTier !== 'general' && (
                            <span
                              className={`text-[9px] font-mono px-1 rounded shrink-0 ${
                                source.trustTier === 'official'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : source.trustTier === 'academic'
                                  ? 'bg-violet-500/15 text-violet-300'
                                  : 'bg-sky-500/15 text-sky-300'
                              }`}
                            >
                              {source.trustTier === 'official'
                                ? 'Oficial'
                                : source.trustTier === 'academic'
                                ? 'Científica'
                                : 'Independente'}
                            </span>
                          )}
                          {source.publishedDate && (
                            <span className="text-[9px] font-mono text-slate-400 shrink-0">
                              {source.publishedDate}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <ExternalLink className="w-3.5 h-3.5 text-cyan-400/60 group-hover/item:text-cyan-300 shrink-0 group-hover/item:translate-x-0.5 group-hover/item:-translate-y-0.5 transition-transform" />
                  </a>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
