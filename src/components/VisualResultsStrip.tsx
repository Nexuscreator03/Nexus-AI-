import React, { useMemo, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { ThemeMode, VisualSearchItem } from '../types/chat';

interface VisualResultsStripProps {
  items: VisualSearchItem[];
  theme?: ThemeMode;
}

function getSafeHref(item: VisualSearchItem): string {
  const candidate = item.pageUrl || item.imageUrl || '';
  return /^https?:\/\//i.test(candidate) ? candidate : '';
}

function getSafeImgSrc(url?: string): string {
  if (!url) return '';
  return /^https:\/\//i.test(url) ? url : '';
}

function extractDomain(url?: string, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback.trim().slice(0, 26);
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export const VisualResultsStrip: React.FC<VisualResultsStripProps> = ({
  items,
  theme = 'cyber',
}) => {
  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());
  const scrollerRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{
    isDown: boolean;
    startX: number;
    startScrollLeft: number;
    didDrag: boolean;
  }>({ isDown: false, startX: 0, startScrollLeft: 0, didDrag: false });
  const [isDragging, setIsDragging] = useState(false);

  const validItems = useMemo(
    () =>
      (items || []).filter((item) => {
        const img = getSafeImgSrc(item.imageUrl);
        const href = getSafeHref(item);
        return Boolean(img && href && !failedUrls.has(img));
      }),
    [items, failedUrls]
  );

  if (validItems.length === 0) return null;

  const isMulti = validItems.length > 1;

  const cardThemeClass =
    theme === 'simple'
      ? 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.12] hover:border-white/30'
      : theme === 'nebula'
      ? 'bg-violet-950/40 hover:bg-fuchsia-950/55 border-fuchsia-400/20 hover:border-fuchsia-300/50'
      : theme === 'ultron'
      ? 'bg-[#1a0308]/85 hover:bg-red-950/65 border-red-500/25 hover:border-red-400/60'
      : 'bg-[#071529]/80 hover:bg-cyan-950/55 border-cyan-500/20 hover:border-cyan-400/50';

  const priceThemeClass =
    theme === 'simple'
      ? 'text-emerald-300'
      : theme === 'nebula'
      ? 'text-fuchsia-300'
      : theme === 'ultron'
      ? 'text-rose-300'
      : 'text-cyan-300';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isMulti || e.pointerType !== 'mouse') return;
    const el = scrollerRef.current;
    if (!el) return;
    dragStateRef.current = {
      isDown: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      didDrag: false,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isMulti || !dragStateRef.current.isDown || !scrollerRef.current) return;
    const dx = e.clientX - dragStateRef.current.startX;
    if (Math.abs(dx) > 5) {
      dragStateRef.current.didDrag = true;
    }
    scrollerRef.current.scrollLeft = dragStateRef.current.startScrollLeft - dx;
  };

  const handlePointerUpOrLeave = () => {
    if (!dragStateRef.current.isDown) return;
    dragStateRef.current.isDown = false;
    setIsDragging(false);
    window.setTimeout(() => {
      dragStateRef.current.didDrag = false;
    }, 60);
  };

  const handleMarkFailed = (url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const renderCard = (item: VisualSearchItem, idx: number) => {
    const imgSrc = getSafeImgSrc(item.imageUrl);
    const href = getSafeHref(item);
    const domain = extractDomain(href, item.source);

    const isCutout = /image\.zst\.com\.br/i.test(imgSrc);

    return (
      <a
        key={`${imgSrc}-${idx}`}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        draggable={false}
        onClick={(e) => {
          if (dragStateRef.current.didDrag) {
            e.preventDefault();
          }
        }}
        title={item.price ? `${item.title} — ${item.price} (${domain})` : `${item.title} (${domain})`}
        className={`group/vis relative flex flex-col w-32 sm:w-36 shrink-0 rounded-xl border overflow-hidden transition-all duration-150 select-none ${cardThemeClass} ${
          isMulti ? 'snap-start' : ''
        }`}
      >
        <div className={`relative h-20 w-full overflow-hidden ${isCutout ? 'bg-white' : 'bg-black/40'}`}>
          <img
            src={imgSrc}
            alt={item.title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            onError={() => handleMarkFailed(imgSrc)}
            className={`w-full h-full transition-transform duration-200 group-hover/vis:scale-105 ${
              isCutout ? 'object-contain p-1' : 'object-cover'
            }`}
          />
          <span className="absolute top-1 right-1 p-0.5 rounded bg-black/65 text-white/80 opacity-0 group-hover/vis:opacity-100 transition-opacity">
            <ExternalLink className="w-2.5 h-2.5" />
          </span>
        </div>

        <div className="px-2 py-1.5 flex flex-col gap-0.5 min-w-0">
          {item.price && (
            <span className={`text-[11px] font-mono font-bold truncate leading-tight ${priceThemeClass}`}>
              {item.price}
            </span>
          )}
          <span className="text-[10.5px] leading-tight text-slate-200 line-clamp-2">
            {item.title || 'Referência da web'}
          </span>
          {domain && (
            <span className="text-[9px] font-mono text-slate-400 truncate mt-0.5">
              {domain}
            </span>
          )}
        </div>
      </a>
    );
  };

  return (
    <div className="mb-3 pb-2.5 border-b border-white/[0.08]">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400/90">
          {isMulti ? `Referências visuais (${validItems.length})` : 'Referência visual'}
        </span>
        {isMulti && (
          <span className="text-[9.5px] font-mono text-slate-500">
            arraste para o lado →
          </span>
        )}
      </div>

      {isMulti ? (
        <div
          ref={scrollerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrLeave}
          onPointerLeave={handlePointerUpOrLeave}
          onPointerCancel={handlePointerUpOrLeave}
          className={`flex gap-2 overflow-x-auto pb-1.5 snap-x snap-mandatory scrollbar-thin ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          {validItems.map((item, idx) => renderCard(item, idx))}
        </div>
      ) : (
        <div className="inline-flex">{renderCard(validItems[0], 0)}</div>
      )}
    </div>
  );
};
