import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { SceneRecord, ShotRecord } from '../core/types';
import { extractThreePromptBoxes } from '../core/twoStageProcess';
import { StageStatusBadge } from './StageStatusBadge';

interface ShotThreeBoxCardProps {
  shot: ShotRecord;
  scene?: SceneRecord;
  compact?: boolean;
  showCopyButtons?: boolean;
  testIdPrefix?: string;
}

async function copyPromptSafely(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export const ShotThreeBoxCard: React.FC<ShotThreeBoxCardProps> = ({
  shot,
  scene,
  compact = false,
  showCopyButtons = true,
  testIdPrefix = 'three-box-shot',
}) => {
  const [copiedBox, setCopiedBox] = useState<number | null>(null);
  const threeBoxes = extractThreePromptBoxes(shot, scene);

  const handleCopy = async (boxNumber: number, content: string) => {
    await copyPromptSafely(content);
    setCopiedBox(boxNumber);
    setTimeout(() => setCopiedBox((cur) => (cur === boxNumber ? null : cur)), 1600);
  };

  return (
    <article
      data-testid={`${testIdPrefix}-${shot.shot_id}`}
      data-prompt-box-count={threeBoxes.length}
      className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs sm:text-sm font-semibold text-[#E6C775]">
              {shot.shot_id}
            </span>
            <StageStatusBadge
              status={shot.approval_status || 'pending_user_approval'}
              showDemoTag={false}
            />
            {scene && (
              <span className="text-xs text-[#A1A1AA] font-mono truncate">
                {scene.scene_id} · {scene.interior_or_exterior}. {scene.location}
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#8E8E98] tabular-nums">
            Shot #{shot.shot_number} · {shot.shot_duration} · {shot.shot_type} · {shot.camera_movement} · 3 Prompt Boxes
          </p>
        </div>
      </div>

      {(shot.character_ids?.length || shot.character_identity_lock || shot.dialogue_character_ids?.length || shot.dialogue?.trim()) && (
        <details className="rounded-lg border border-[#C9A24D]/20 bg-[#130C08] p-3">
          <summary className="cursor-pointer list-none flex flex-wrap items-center justify-between gap-2 min-h-[32px]">
            <span className="text-xs font-semibold text-[#E6C775]">
              Character &amp; Voice Identity Lock
            </span>
            <span className="text-[10px] text-[#A1A1AA]">
              {shot.character_ids?.length ?? 0} Character ID(s) · {shot.character_identity_lock ? 'Lock attached' : 'Lock missing'}
            </span>
          </summary>
          {shot.character_ids && shot.character_ids.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {shot.character_ids.map((characterId) => (
                <span
                  key={characterId}
                  className="rounded-md border border-[#C9A24D]/25 px-2 py-1 text-[10px] font-mono text-[#E6C775]"
                >
                  {characterId}
                </span>
              ))}
            </div>
          )}
          {shot.dialogue?.trim() && (
            <div className="mt-3">
              <p className="text-[10px] uppercase tracking-wide text-[#A1A1AA]">Dialogue Voice ID(s)</p>
              {shot.dialogue_character_ids?.length ? (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {shot.dialogue_character_ids.map((speakerId) => (
                    <span key={speakerId} className="rounded-md border border-sky-400/25 px-2 py-1 text-[10px] font-mono text-sky-200">
                      {speakerId}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="mt-1 text-[11px] text-amber-200">
                  Dialogue Speaker ID မသတ်မှတ်ရသေးပါ။ အသံကို အလိုအလျောက် ခန့်မှန်းမည်မဟုတ်ပါ။
                </p>
              )}
            </div>
          )}
          {shot.character_identity_lock ? (
            <pre className="mt-2 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-[#D4D4D8]">
              {shot.character_identity_lock}
            </pre>
          ) : (
            <p className="mt-2 text-[11px] text-amber-200">
              Identity lock မရှိသေးပါ။ Final prompt မထုတ်မီ Character Identity စစ်ဆေးပါ။
            </p>
          )}
        </details>
      )}

      {/* Strictly 3 Prompt Boxes per Shot: Box 1 (Start Frame), Box 2 (End Frame), Box 3 (Motion & Cinematic) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {threeBoxes.map((box, idx) => {
          const roleTag =
            box.boxNumber === 1
              ? 'Start Frame'
              : box.boxNumber === 2
              ? 'End Frame'
              : 'Motion & Cinematic';

          const accentLabel =
            box.boxNumber === 1
              ? 'text-[#E6C775]'
              : box.boxNumber === 2
              ? 'text-[#93C5FD]'
              : 'text-[#C9A24D]';

          const boxBorder =
            box.boxNumber === 1
              ? 'border-[#C9A24D]/25'
              : box.boxNumber === 2
              ? 'border-[#60A5FA]/25'
              : 'border-white/[0.08]';

          return (
            <div
              key={box.boxKey}
              data-testid={`${testIdPrefix}-box-${box.boxNumber}-${shot.shot_id}`}
              className={`bg-[#130C08] border ${boxBorder} rounded-xl p-3.5 space-y-2.5 flex flex-col ${
                idx === 2 ? 'lg:col-span-2' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2 border-b border-white/[0.07] pb-2">
                <div className="min-w-0 space-y-0.5">
                  <p className={`text-[11px] font-mono font-semibold truncate ${accentLabel}`}>
                    BOX {box.boxNumber} · {roleTag.toUpperCase()}
                  </p>
                  {!compact && (
                    <p className="text-[11px] text-[#8E8E98] line-clamp-1">{box.subtitle}</p>
                  )}
                </div>
                {showCopyButtons && (
                  <button
                    type="button"
                    onClick={() => void handleCopy(box.boxNumber, box.content)}
                    className="min-h-[40px] sm:min-h-[36px] px-3 py-1.5 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg flex items-center gap-1.5 shrink-0 whitespace-nowrap transition-colors"
                  >
                    {copiedBox === box.boxNumber ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
                        <span className="text-[#4ADE80]">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#C9A24D]" />
                        <span>Copy Box {box.boxNumber}</span>
                      </>
                    )}
                  </button>
                )}
              </div>
              <pre
                className={`text-xs font-mono text-[#E4E4E7] whitespace-pre-wrap break-words leading-relaxed ${
                  compact ? 'line-clamp-4' : ''
                }`}
              >
                {box.content}
              </pre>
            </div>
          );
        })}
      </div>
    </article>
  );
};
