export const STUDIO_PALETTE = {
  bgDeep: '#100906',
  bgWell: '#130C08',
  bgSubWell: '#170F0A',
  bgSurface: '#1C120D',
  bgInteractive: '#261811',
  bgInteractiveHover: '#322016',
  accentGold: '#C9A24D',
  accentGoldHover: '#D8B45E',
  accentGoldText: '#E6C775',
  textPrimary: '#F7EFE2',
  textSecondary: '#C8B9A6',
  textMuted: '#9E8B76',
  borderSubtle: 'rgba(232, 198, 134, 0.11)',
  borderControl: 'rgba(232, 198, 134, 0.14)',
  success: '#4ADE80',
  warning: '#F59E0B',
  error: '#FCA5A5',
} as const;

export type StudioButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'tertiary'
  | 'danger'
  | 'ghost';

export type StudioButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export type StudioCardVariant = 'surface' | 'well' | 'interactive' | 'accent';

export type StudioStatusTone =
  | 'success'
  | 'warning'
  | 'error'
  | 'active'
  | 'neutral';

export type StudioInputSize = 'sm' | 'md';

const BUTTON_LAYOUT =
  'items-center justify-center gap-1.5 font-semibold whitespace-nowrap transition-all duration-200 ease-out active:scale-[0.988] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] disabled:opacity-45 disabled:pointer-events-none select-none';

const BUTTON_VARIANT_MAP: Record<StudioButtonVariant, string> = {
  primary:
    'studio-cta-sheen studio-motion-safe bg-gradient-to-b from-[#E5C878] via-[#CFA94E] to-[#B78F37] hover:from-[#EFD58D] hover:to-[#C59B3E] text-[#120A07] border border-[#F3DA94]/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_28px_rgba(201,162,77,0.20)]',
  secondary:
    'bg-[#241710] hover:bg-[#2E1E15] text-[#F7EFE2] border border-[#E8C88A]/[0.12] hover:border-[#E8C88A]/[0.20] font-medium shadow-[inset_0_1px_0_rgba(255,244,218,0.04)]',
  outline:
    'bg-[#1D130D] hover:bg-[#291A12] text-[#ECCE82] border border-[#C9A24D]/35 hover:border-[#C9A24D]/65',
  tertiary:
    'bg-transparent hover:bg-[#E8C88A]/[0.05] text-[#D8CBB8] hover:text-[#F7EFE2] border border-[#E8C88A]/[0.10] font-medium',
  danger:
    'bg-[#EF4444]/10 hover:bg-[#EF4444]/20 text-[#FCA5A5] border border-[#EF4444]/35',
  ghost:
    'bg-transparent hover:bg-[#E8C88A]/[0.05] text-[#B7A691] hover:text-[#F7EFE2] border border-transparent font-medium',
};

const BUTTON_SIZE_MAP: Record<StudioButtonSize, string> = {
  sm: 'min-h-[40px] sm:min-h-[36px] px-3 py-1.5 text-xs rounded-lg',
  md: 'min-h-[44px] sm:min-h-[40px] px-4 py-2 text-xs rounded-lg',
  lg: 'min-h-[46px] px-5 py-2.5 text-xs sm:text-sm rounded-xl',
  icon: 'min-w-[44px] min-h-[44px] p-2 rounded-lg',
};

export function getStudioButtonClasses(
  variant: StudioButtonVariant = 'secondary',
  size: StudioButtonSize = 'md',
  extraClassName = ''
): string {
  const hasDisplayOverride = /(?:^|\s)(?:hidden|block|flex|grid)(?:\s|$)/.test(extraClassName);
  const displayClass = hasDisplayOverride ? '' : 'inline-flex';
  return [displayClass, BUTTON_LAYOUT, BUTTON_VARIANT_MAP[variant], BUTTON_SIZE_MAP[size], extraClassName]
    .filter(Boolean)
    .join(' ');
}

const CARD_VARIANT_MAP: Record<StudioCardVariant, string> = {
  surface:
    'rounded-xl bg-[#19100B] border border-[#E8C88A]/[0.11] shadow-[inset_0_1px_0_rgba(255,236,196,0.04),0_10px_28px_rgba(8,4,2,0.42)]',
  well: 'rounded-xl bg-[#120A07] border border-[#E8C88A]/[0.08]',
  interactive:
    'rounded-xl bg-[#19100B] border border-[#E8C88A]/[0.11] hover:border-[#C9A24D]/50 transition-colors duration-150 shadow-[0_8px_22px_rgba(8,4,2,0.38)]',
  accent:
    'rounded-xl bg-[#1B110C] bg-gradient-to-br from-[#28180E] via-[#1C120D] to-[#140C08] border border-[#C9A24D]/35 shadow-[inset_0_1px_0_rgba(230,199,117,0.14),0_12px_32px_rgba(8,4,2,0.48)]',
};

export function getStudioCardClasses(
  variant: StudioCardVariant = 'surface',
  extraClassName = ''
): string {
  return [CARD_VARIANT_MAP[variant], extraClassName].filter(Boolean).join(' ');
}

const STATUS_TONE_MAP: Record<
  StudioStatusTone,
  { badge: string; text: string; border: string }
> = {
  success: {
    badge: 'bg-[#0F1812] text-[#4ADE80] border-[#4ADE80]/35',
    text: 'text-[#4ADE80]',
    border: 'border-[#4ADE80]/35',
  },
  warning: {
    badge: 'bg-[#17130B] text-[#FDE68A] border-[#F59E0B]/40',
    text: 'text-[#F59E0B]',
    border: 'border-[#F59E0B]/40',
  },
  error: {
    badge: 'bg-[#1A1014] text-[#FCA5A5] border-[#EF4444]/40',
    text: 'text-[#FCA5A5]',
    border: 'border-[#EF4444]/40',
  },
  active: {
    badge: 'bg-[#19150C] text-[#E6C775] border-[#C9A24D]/40',
    text: 'text-[#E6C775]',
    border: 'border-[#C9A24D]/40',
  },
  neutral: {
    badge: 'bg-[#130C08] text-[#C8B9A6] border-[#E8C88A]/[0.12]',
    text: 'text-[#C8B9A6]',
    border: 'border-[#E8C88A]/[0.12]',
  },
};

export function getStudioStatusClasses(tone: StudioStatusTone): {
  badge: string;
  text: string;
  border: string;
} {
  return STATUS_TONE_MAP[tone];
}

export function getStudioInputClasses(
  size: StudioInputSize = 'md',
  extraClassName = ''
): string {
  const heightClass =
    size === 'sm' ? 'min-h-[40px] py-1.5 text-xs' : 'min-h-[44px] py-2 text-xs sm:text-sm';
  return [
    'w-full rounded-lg bg-[#130C08] border border-[#E8C88A]/[0.14] focus:border-[#C9A24D] focus:ring-1 focus:ring-[#C9A24D]/35 focus:outline-none px-3.5 text-[#F7EFE2] placeholder:text-[#8E7B67] disabled:opacity-50 disabled:cursor-not-allowed transition-colors',
    heightClass,
    extraClassName,
  ]
    .filter(Boolean)
    .join(' ');
}

export function getStudioTextareaClasses(extraClassName = ''): string {
  return [
    'w-full rounded-lg bg-[#130C08] border border-[#E8C88A]/[0.14] focus:border-[#C9A24D] focus:ring-1 focus:ring-[#C9A24D]/35 focus:outline-none px-3.5 py-2.5 text-xs sm:text-sm text-[#F7EFE2] placeholder:text-[#8E7B67] disabled:opacity-50 disabled:cursor-not-allowed leading-relaxed transition-colors',
    extraClassName,
  ]
    .filter(Boolean)
    .join(' ');
}

export function getStudioSelectionChipClasses(
  active: boolean,
  extraClassName = ''
): string {
  return [
    'min-h-[44px] sm:min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors text-left break-words inline-flex items-center justify-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] disabled:opacity-45 disabled:pointer-events-none',
    active
      ? 'bg-[#291A10] text-[#E6C775] border-[#C9A24D]'
      : 'bg-[#130C08] text-[#C8B9A6] border-[#E8C88A]/[0.12] hover:border-[#C9A24D]/50 hover:text-[#F7EFE2]',
    extraClassName,
  ]
    .filter(Boolean)
    .join(' ');
}

export const STUDIO_MODAL_CLASSES = {
  backdrop:
    'fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#0A0503]/72',
  panel:
    'bg-[#1C120D] border border-[#E8C88A]/[0.14] rounded-2xl w-full flex flex-col overflow-hidden shadow-2xl',
  header:
    'shrink-0 px-4 sm:px-5 py-3.5 border-b border-[#E8C88A]/[0.10] bg-[#130C08] flex items-center justify-between gap-3',
  title: 'font-serif text-base sm:text-lg font-semibold text-[#F7EFE2] leading-snug break-words',
  eyebrow: 'text-[11px] font-mono uppercase tracking-wider text-[#C9A24D] truncate',
  body: 'flex-1 min-h-0 overflow-y-auto p-4 sm:p-5',
  footer:
    'shrink-0 px-4 sm:px-5 py-3.5 border-t border-[#E8C88A]/[0.10] bg-[#130C08] flex flex-wrap items-center justify-end gap-2.5',
} as const;

export const MOBILE_SAFE_BOTTOM_PADDING =
  'pb-[calc(84px+env(safe-area-inset-bottom,0px))]';

export interface AutoExpandTextareaMetrics {
  heightPx: number | null;
  overflowY: 'hidden' | 'auto';
}

export function computeAutoExpandTextareaMetrics(params: {
  hasContent: boolean;
  scrollHeight: number;
  borderTopWidth?: number;
  borderBottomWidth?: number;
  maxHeight?: number;
}): AutoExpandTextareaMetrics {
  if (!params.hasContent) {
    return { heightPx: null, overflowY: 'hidden' };
  }
  const borderTop = Number.isFinite(params.borderTopWidth) ? (params.borderTopWidth as number) : 0;
  const borderBottom = Number.isFinite(params.borderBottomWidth)
    ? (params.borderBottomWidth as number)
    : 0;
  const naturalHeight = Math.ceil(
    Math.max(0, params.scrollHeight) + Math.max(0, borderTop + borderBottom)
  );
  if (typeof params.maxHeight === 'number' && params.maxHeight > 0 && naturalHeight > params.maxHeight) {
    return { heightPx: params.maxHeight, overflowY: 'auto' };
  }
  return { heightPx: naturalHeight, overflowY: 'hidden' };
}
