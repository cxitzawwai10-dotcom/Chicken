import React, { useState } from 'react';
import {
  translatePlotToBurmese,
  type PlotTranslationResult,
  type TranslatePlotOptions,
} from '../core/burmesePlotTranslator';

export interface BurmesePlotReaderProps {
  ownerId: string;
  projectId: string;
  targetId: string;
  text: string;
  characterNames?: string[];
}

/** Read-only translation adapter; it never calls an AI generation client. */
export function translatePlotForReader(options: TranslatePlotOptions): Promise<PlotTranslationResult> {
  return translatePlotToBurmese(options);
}

export const BurmesePlotReader: React.FC<BurmesePlotReaderProps> = ({
  ownerId, projectId, targetId, text, characterNames = [],
}) => {
  const [expanded, setExpanded] = useState(false);
  const [translatedText, setTranslatedText] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'cached' | 'online' | 'offline' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  const loadTranslation = async () => {
    setStatus('loading');
    setError(null);
    try {
      const result = await translatePlotForReader({ ownerId, projectId, targetId, text, characterNames });
      setTranslatedText(result.translatedText);
      setStatus(result.source === 'cache' ? 'cached' : result.source === 'offline-glossary' ? 'offline' : 'online');
      if (result.warning) setError(result.warning);
    } catch (cause) {
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'ဘာသာပြန်ဖတ်ရှုမှု မအောင်မြင်ပါ။');
    }
  };

  const handleToggle = () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    if (!translatedText) void loadTranslation();
  };

  return (
    <section className="rounded-xl border border-emerald-400/20 bg-[#111B1A] p-3 sm:p-4" data-testid="burmese-plot-reader">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleToggle}
          aria-expanded={expanded}
          className="min-h-11 rounded-lg border border-emerald-300/30 bg-emerald-400/10 px-4 py-2 text-sm font-semibold text-emerald-100 transition-colors hover:bg-emerald-400/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300"
          data-testid="burmese-plot-reader-toggle"
        >
          {expanded ? 'မူရင်း English ကြည့်မည်' : 'ဇာတ်လမ်းအသွားအလာ မြန်မာလိုဖတ်မည် (0 Token)'}
        </button>
        {status === 'loading' && <span role="status" className="rounded-full bg-sky-400/10 px-2.5 py-1 text-xs text-sky-200">ဘာသာပြန်နေသည်…</span>}
        {status === 'cached' && <span className="rounded-full bg-emerald-400/10 px-2.5 py-1 text-xs text-emerald-200">Cache မှဖတ်နေသည်</span>}
        {status === 'online' && <span className="rounded-full bg-sky-400/10 px-2.5 py-1 text-xs text-sky-200">အခမဲ့ဘာသာပြန် · 0 Token</span>}
        {status === 'offline' && <span className="rounded-full bg-amber-400/10 px-2.5 py-1 text-xs text-amber-200">Offline Glossary</span>}
        {status === 'error' && <span className="rounded-full bg-rose-400/10 px-2.5 py-1 text-xs text-rose-200">ဖတ်ရှုမှု မအောင်မြင်ပါ</span>}
      </div>
      {expanded && (
        <div className="mt-3 border-t border-white/10 pt-3">
          {status === 'loading' && <p className="text-sm text-slate-300">မြန်မာဘာသာဖြင့် ဖတ်ရှုရန် ပြင်ဆင်နေသည်…</p>}
          {translatedText && <p className="whitespace-pre-wrap break-words text-sm leading-7 text-slate-100">{translatedText}</p>}
          {error && <p className="mt-2 text-xs text-amber-200">{error}</p>}
          {status === 'error' && <button type="button" onClick={() => void loadTranslation()} className="mt-2 text-xs text-emerald-200 underline">ထပ်မံကြိုးစားမည်</button>}
        </div>
      )}
    </section>
  );
};
