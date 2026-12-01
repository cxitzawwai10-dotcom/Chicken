import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  X,
} from 'lucide-react';
import {
  STUDIO_MODAL_CLASSES,
  computeAutoExpandTextareaMetrics,
  getStudioButtonClasses,
  getStudioCardClasses,
  getStudioInputClasses,
  getStudioSelectionChipClasses,
  getStudioStatusClasses,
  getStudioTextareaClasses,
  type StudioButtonSize,
  type StudioButtonVariant,
  type StudioCardVariant,
  type StudioInputSize,
  type StudioStatusTone,
} from '../../core/uiTokens';

export interface StudioButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: StudioButtonVariant;
  size?: StudioButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export const StudioButton: React.FC<StudioButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled = false,
  leftIcon,
  rightIcon,
  className = '',
  type = 'button',
  children,
  ...rest
}) => {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={getStudioButtonClasses(variant, size, className)}
      {...rest}
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.75} />
      ) : (
        leftIcon
      )}
      {children}
      {!loading ? rightIcon : null}
    </button>
  );
};

export interface StudioCardProps extends React.HTMLAttributes<HTMLElement> {
  variant?: StudioCardVariant;
  as?: 'div' | 'section' | 'article' | 'footer';
}

export const StudioCard: React.FC<StudioCardProps> = ({
  variant = 'surface',
  as = 'div',
  className = '',
  children,
  ...rest
}) => {
  const Component = as;
  return (
    <Component className={getStudioCardClasses(variant, className)} {...rest}>
      {children}
    </Component>
  );
};

export const StudioViewfinderCorners: React.FC<{
  tone?: 'gold' | 'subtle';
  size?: 'sm' | 'md';
}> = ({ tone = 'gold', size = 'md' }) => {
  const borderColor = tone === 'gold' ? 'border-[#DFC070]/60' : 'border-white/25';
  const tl = size === 'sm' ? 'top-2 left-2 w-2.5 h-2.5' : 'top-2.5 left-2.5 w-3.5 h-3.5';
  const tr = size === 'sm' ? 'top-2 right-2 w-2.5 h-2.5' : 'top-2.5 right-2.5 w-3.5 h-3.5';
  const bl = size === 'sm' ? 'bottom-2 left-2 w-2.5 h-2.5' : 'bottom-2.5 left-2.5 w-3.5 h-3.5';
  const br = size === 'sm' ? 'bottom-2 right-2 w-2.5 h-2.5' : 'bottom-2.5 right-2.5 w-3.5 h-3.5';
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10">
      <span className={`absolute ${tl} border-t border-l ${borderColor} rounded-tl-[2px]`} />
      <span className={`absolute ${tr} border-t border-r ${borderColor} rounded-tr-[2px]`} />
      <span className={`absolute ${bl} border-b border-l ${borderColor} rounded-bl-[2px]`} />
      <span className={`absolute ${br} border-b border-r ${borderColor} rounded-br-[2px]`} />
    </div>
  );
};

export interface StudioAtmosphereImageProps {
  src: string;
  alt: string;
  className?: string;
}

export const StudioAtmosphereImage: React.FC<StudioAtmosphereImageProps> = ({
  src,
  alt,
  className = 'object-cover object-center',
}) => {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div
        aria-hidden="true"
        className="absolute inset-0 studio-stage-backdrop"
      />
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      decoding="async"
      onError={() => setFailed(true)}
      className={`absolute inset-0 w-full h-full ${className}`}
    />
  );
};

export interface StudioStatusBadgeProps {
  tone: StudioStatusTone;
  icon?: React.ReactNode;
  label: string;
  className?: string;
}

export const StudioStatusBadge: React.FC<StudioStatusBadgeProps> = ({
  tone,
  icon,
  label,
  className = '',
}) => {
  const styles = getStudioStatusClasses(tone);
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-semibold rounded border ${styles.badge} ${className}`}
    >
      {icon}
      <span>{label}</span>
    </span>
  );
};

export interface StudioInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  inputSize?: StudioInputSize;
}

export const StudioInput: React.FC<StudioInputProps> = ({
  inputSize = 'md',
  className = '',
  ...rest
}) => {
  return <input className={getStudioInputClasses(inputSize, className)} {...rest} />;
};

export interface StudioSelectOptionItem {
  value: string;
  label: string;
  disabled?: boolean;
  group?: string;
}

function flattenReactText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenReactText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return flattenReactText(node.props.children);
  }
  return '';
}

function extractStudioSelectOptions(
  children: React.ReactNode,
  currentGroup?: string
): StudioSelectOptionItem[] {
  const items: StudioSelectOptionItem[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      items.push(
        ...extractStudioSelectOptions(
          (child.props as { children?: React.ReactNode }).children,
          currentGroup
        )
      );
      return;
    }
    if (child.type === 'optgroup') {
      const props = child.props as React.OptgroupHTMLAttributes<HTMLOptGroupElement> & {
        children?: React.ReactNode;
      };
      items.push(...extractStudioSelectOptions(props.children, props.label ?? currentGroup));
      return;
    }
    if (child.type === 'option') {
      const props = child.props as React.OptionHTMLAttributes<HTMLOptionElement> & {
        children?: React.ReactNode;
      };
      const label = flattenReactText(props.children).trim();
      const value =
        props.value !== undefined && props.value !== null ? String(props.value) : label;
      items.push({
        value,
        label: label || value,
        disabled: Boolean(props.disabled),
        group: currentGroup,
      });
    }
  });
  return items;
}

export interface StudioSelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  selectSize?: StudioInputSize;
}

export const StudioSelect: React.FC<StudioSelectProps> = ({
  selectSize = 'md',
  className = '',
  children,
  value,
  defaultValue,
  onChange,
  disabled = false,
  id,
  name,
  style,
  title,
  'aria-label': ariaLabel,
  onBlur,
  onFocus,
  required: _required,
  multiple: _multiple,
  autoComplete: _autoComplete,
  form: _form,
  ...rest
}) => {
  const autoId = useId();
  const listboxId = `${id || autoId}-listbox`;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const options = useMemo(() => extractStudioSelectOptions(children), [children]);

  const isControlled = value !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = useState<string>(() =>
    defaultValue !== undefined && defaultValue !== null
      ? String(defaultValue)
      : options[0]?.value ?? ''
  );
  const selectedValue = isControlled
    ? value !== null
      ? String(value)
      : ''
    : uncontrolledValue;

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === selectedValue) ?? options[0] ?? null,
    [options, selectedValue]
  );

  const [open, setOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [resolvedHeading, setResolvedHeading] = useState<string>('');
  const [highlightedIndex, setHighlightedIndex] = useState<number>(0);
  const [popoverRect, setPopoverRect] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    openUpward: boolean;
  } | null>(null);

  const updateViewportAndPosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const mobile = window.innerWidth < 640;
    setIsMobileViewport(mobile);

    if (mobile || !triggerRef.current) {
      setPopoverRect(null);
      return;
    }

    const rect = triggerRef.current.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(160, Math.min(320, openUpward ? spaceAbove : spaceBelow));
    const width = Math.max(rect.width, 196);
    const left = Math.max(12, Math.min(rect.left, viewportW - width - 12));
    const top = openUpward ? Math.max(12, rect.top - 6) : Math.min(viewportH - 12, rect.bottom + 6);

    setPopoverRect({ top, left, width, maxHeight, openUpward });
  }, []);

  useEffect(() => {
    if (!open) return;
    if (typeof document !== 'undefined') {
      const explicitLabel = ariaLabel?.trim() || title?.trim() || '';
      if (explicitLabel) {
        setResolvedHeading(explicitLabel);
      } else if (id) {
        const labelEl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        setResolvedHeading(labelEl?.textContent?.trim() || '');
      } else {
        setResolvedHeading('');
      }
    }

    const selectedIdx = options.findIndex((opt) => opt.value === selectedValue && !opt.disabled);
    const firstEnabledIdx = options.findIndex((opt) => !opt.disabled);
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : Math.max(0, firstEnabledIdx));

    updateViewportAndPosition();
    window.addEventListener('resize', updateViewportAndPosition);
    window.addEventListener('scroll', updateViewportAndPosition, true);
    return () => {
      window.removeEventListener('resize', updateViewportAndPosition);
      window.removeEventListener('scroll', updateViewportAndPosition, true);
    };
  }, [open, ariaLabel, title, id, options, selectedValue, updateViewportAndPosition]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setHighlightedIndex((prev) => {
          for (let i = 1; i <= options.length; i += 1) {
            const idx = (prev + i) % options.length;
            if (!options[idx]?.disabled) return idx;
          }
          return prev;
        });
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setHighlightedIndex((prev) => {
          for (let i = 1; i <= options.length; i += 1) {
            const idx = (prev - i + options.length) % options.length;
            if (!options[idx]?.disabled) return idx;
          }
          return prev;
        });
      } else if (event.key === 'Enter' || event.key === ' ') {
        const target = options[highlightedIndex];
        if (target && !target.disabled) {
          event.preventDefault();
          if (!isControlled) setUncontrolledValue(target.value);
          onChange?.({
            target: { value: target.value, name },
            currentTarget: { value: target.value, name },
          } as unknown as React.ChangeEvent<HTMLSelectElement>);
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, options, highlightedIndex, isControlled, onChange, name]);

  const commitOption = (opt: StudioSelectOptionItem) => {
    if (opt.disabled) return;
    if (!isControlled) {
      setUncontrolledValue(opt.value);
    }
    if (onChange) {
      onChange({
        target: { value: opt.value, name },
        currentTarget: { value: opt.value, name },
      } as unknown as React.ChangeEvent<HTMLSelectElement>);
    }
    setOpen(false);
  };

  const buttonClass = getStudioInputClasses(
    selectSize,
    `pr-8 text-left flex items-center justify-between gap-2 cursor-pointer ${
      open ? 'border-[#C9A24D] ring-1 ring-[#C9A24D]/35' : ''
    } ${className}`
  );

  const renderOptionsList = (mobileSheet: boolean) => (
    <div
      role="listbox"
      id={listboxId}
      aria-label={resolvedHeading || ariaLabel || 'Options'}
      className="divide-y divide-white/[0.06]"
    >
      {options.map((opt, idx) => {
        const isSelected = opt.value === selectedValue;
        const isHighlighted = idx === highlightedIndex;
        const showGroupHeader =
          Boolean(opt.group) && (idx === 0 || options[idx - 1]?.group !== opt.group);

        return (
          <React.Fragment key={`${opt.value}-${idx}`}>
            {showGroupHeader && (
              <div className="px-3.5 py-1.5 text-[10px] font-mono uppercase tracking-wider text-[#9CA3AF] bg-[#120A07]">
                {opt.group}
              </div>
            )}
            <button
              type="button"
              role="option"
              aria-selected={isSelected}
              disabled={opt.disabled}
              onMouseEnter={() => setHighlightedIndex(idx)}
              onClick={() => commitOption(opt)}
              className={`w-full text-left flex items-center justify-between gap-3 transition-colors focus:outline-none ${
                mobileSheet ? 'px-4 py-3.5 text-[15px]' : 'px-3 py-2 text-xs'
              } ${
                opt.disabled
                  ? 'opacity-40 cursor-not-allowed text-[#71717A]'
                  : isSelected
                  ? 'bg-[#1A150B] text-[#F3DA94] font-medium'
                  : isHighlighted
                  ? 'bg-[#261811] text-[#F6F1E7]'
                  : 'bg-[#19100B] text-[#E4E4E7] hover:bg-[#261811] hover:text-[#F6F1E7]'
              }`}
            >
              <span className="min-w-0 flex-1 break-words leading-snug">{opt.label}</span>
              <span
                aria-hidden="true"
                className={`shrink-0 rounded-full flex items-center justify-center border transition-colors ${
                  mobileSheet ? 'w-5 h-5' : 'w-4 h-4'
                } ${
                  isSelected
                    ? 'border-[#C9A24D] bg-[#C9A24D]/15'
                    : 'border-white/25 bg-transparent'
                }`}
              >
                {isSelected && (
                  <span
                    className={`rounded-full bg-[#DFC070] ${
                      mobileSheet ? 'w-2.5 h-2.5' : 'w-2 h-2'
                    }`}
                  />
                )}
              </span>
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        id={id}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        disabled={disabled || options.length === 0}
        title={title}
        style={style}
        onBlur={onBlur as unknown as React.FocusEventHandler<HTMLButtonElement>}
        onFocus={onFocus as unknown as React.FocusEventHandler<HTMLButtonElement>}
        onClick={() => {
          if (!disabled && options.length > 0) {
            setOpen((prev) => !prev);
          }
        }}
        className={buttonClass}
        {...(rest as React.ButtonHTMLAttributes<HTMLButtonElement>)}
      >
        <span className="truncate block min-w-0 flex-1">
          {selectedOption?.label ?? ''}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`w-4 h-4 text-[#A1A1AA] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-[#DFC070]' : ''
          }`}
          strokeWidth={1.75}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          isMobileViewport ? (
            <div
              className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/75"
              onClick={(e) => {
                if (e.target === e.currentTarget) setOpen(false);
              }}
            >
              <div
                ref={menuRef}
                data-testid={id ? `${id}-menu` : undefined}
                className="w-full max-w-[360px] rounded-2xl bg-[#19100B] border border-[#C9A24D]/45 shadow-[0_24px_64px_rgba(0,0,0,0.95)] overflow-hidden"
              >
                {resolvedHeading && (
                  <div className="px-4 py-3 border-b border-white/[0.1] bg-[#120B08] flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#E6C775] truncate">
                      {resolvedHeading}
                    </span>
                    <button
                      type="button"
                      aria-label="ပိတ်မည်"
                      onClick={() => setOpen(false)}
                      className="w-7 h-7 rounded-lg text-[#A1A1AA] hover:text-[#F6F1E7] hover:bg-white/[0.06] flex items-center justify-center shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}
                <div className="max-h-[65vh] overflow-y-auto studio-custom-scroll bg-[#19100B]">
                  {renderOptionsList(true)}
                </div>
              </div>
            </div>
          ) : popoverRect ? (
            <div
              ref={menuRef}
              data-testid={id ? `${id}-menu` : undefined}
              style={{
                position: 'fixed',
                left: popoverRect.left,
                top: popoverRect.top,
                width: popoverRect.width,
                maxHeight: popoverRect.maxHeight,
                transform: popoverRect.openUpward ? 'translateY(-100%)' : undefined,
              }}
              className="z-[75] rounded-xl bg-[#19100B] border border-[#C9A24D]/45 shadow-[0_20px_54px_rgba(0,0,0,0.95)] overflow-y-auto studio-custom-scroll"
            >
              {renderOptionsList(false)}
            </div>
          ) : null,
          document.body
        )}
    </div>
  );
};

export interface StudioTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  autoExpand?: boolean;
  maxAutoHeight?: number;
}

export const StudioTextarea = React.forwardRef<HTMLTextAreaElement, StudioTextareaProps>(
  ({ className = '', autoExpand = false, maxAutoHeight, style, onInput, ...rest }, forwardedRef) => {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);
    const lastWidthRef = useRef<number>(-1);

    const setRefs = useCallback(
      (node: HTMLTextAreaElement | null) => {
        innerRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef]
    );

    const syncHeight = useCallback(() => {
      const el = innerRef.current;
      if (!el || !autoExpand) return;
      el.style.height = 'auto';
      const cs = window.getComputedStyle(el);
      const metrics = computeAutoExpandTextareaMetrics({
        hasContent: el.value.length > 0,
        scrollHeight: el.scrollHeight,
        borderTopWidth: parseFloat(cs.borderTopWidth) || 0,
        borderBottomWidth: parseFloat(cs.borderBottomWidth) || 0,
        maxHeight: maxAutoHeight,
      });
      el.style.height = metrics.heightPx !== null ? `${metrics.heightPx}px` : '';
      el.style.overflowY = metrics.overflowY;
    }, [autoExpand, maxAutoHeight]);

    useLayoutEffect(() => {
      syncHeight();
    }, [syncHeight, rest.value, rest.defaultValue]);

    useEffect(() => {
      if (!autoExpand || typeof ResizeObserver === 'undefined') return;
      const el = innerRef.current;
      if (!el) return;
      const ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.round(entry.contentRect.width);
        if (w !== lastWidthRef.current) {
          lastWidthRef.current = w;
          syncHeight();
        }
      });
      ro.observe(el);
      return () => ro.disconnect();
    }, [autoExpand, syncHeight]);

    return (
      <textarea
        ref={setRefs}
        style={style}
        onInput={(e) => {
          if (autoExpand) syncHeight();
          onInput?.(e);
        }}
        className={getStudioTextareaClasses(className)}
        {...rest}
      />
    );
  }
);
StudioTextarea.displayName = 'StudioTextarea';

export interface StudioCollapsibleProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  summaryText?: React.ReactNode;
  icon?: React.ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  variant?: 'surface' | 'well' | 'flush';
  testId?: string;
  toggleTestId?: string;
  className?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}

export const StudioCollapsible: React.FC<StudioCollapsibleProps> = ({
  title,
  subtitle,
  summaryText,
  icon,
  defaultOpen = false,
  open,
  onOpenChange,
  variant = 'well',
  testId,
  toggleTestId,
  className = '',
  bodyClassName = 'px-4 pb-4 pt-2 border-t border-white/[0.06]',
  children,
}) => {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : internalOpen;

  const handleToggle = () => {
    const next = !isOpen;
    if (!isControlled) setInternalOpen(next);
    onOpenChange?.(next);
  };

  const containerClass =
    variant === 'flush'
      ? 'bg-transparent'
      : variant === 'surface'
      ? 'rounded-xl bg-[#19100B] border border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_10px_28px_rgba(0,0,0,0.38)]'
      : 'rounded-xl bg-[#120A07]/90 border border-white/[0.06]';

  return (
    <div data-testid={testId} className={`${containerClass} overflow-hidden ${className}`}>
      <button
        type="button"
        data-testid={toggleTestId}
        aria-expanded={isOpen}
        onClick={handleToggle}
        className={`w-full min-h-[44px] ${
          variant === 'flush' ? 'px-4 sm:px-5 py-3' : 'px-3.5 sm:px-4 py-2.5'
        } flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#C9A24D] transition-colors`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {icon && (
            <span className="w-7 h-7 rounded-lg bg-[#241710] border border-[#C9A24D]/25 flex items-center justify-center text-[#DFC070] shrink-0">
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-xs sm:text-[13px] font-medium text-[#F6F1E7]">{title}</span>
              {summaryText && (
                <span className="text-[11px] font-mono text-[#A4A19A] tabular-nums">{summaryText}</span>
              )}
            </div>
            {subtitle && (
              <p className="text-[11px] text-[#8E8B83] leading-snug truncate">{subtitle}</p>
            )}
          </div>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#A4A19A] shrink-0 whitespace-nowrap">
          <span className="hidden sm:inline">{isOpen ? 'ပိတ်ရန်' : 'ဖွင့်ကြည့်ရန်'}</span>
          <ChevronRight
            className={`w-4 h-4 transition-transform duration-200 ease-out ${
              isOpen ? 'rotate-90 text-[#DFC070]' : 'text-[#7D7A73]'
            }`}
            strokeWidth={1.75}
          />
        </span>
      </button>
      {isOpen && (
        <div className={`${bodyClassName} studio-expand-reveal studio-motion-safe`}>
          {children}
        </div>
      )}
    </div>
  );
};

export interface StudioWorkflowGuideBarProps {
  whereAmI: string;
  whatYouCanDo: string;
  recommendedActionLabel?: string;
  whatHappensNext?: string;
  afterThatLabel?: string;
  actionButtonLabel?: string;
  actionVariant?: 'primary' | 'outline';
  onAction?: () => void;
  actionDisabled?: boolean;
  actionTestId?: string;
  isLocked?: boolean;
  lockReason?: string | null;
  testId?: string;
}

export const StudioWorkflowGuideBar: React.FC<StudioWorkflowGuideBarProps> = ({
  whereAmI,
  whatYouCanDo,
  recommendedActionLabel,
  whatHappensNext,
  afterThatLabel,
  actionButtonLabel,
  actionVariant = 'outline',
  onAction,
  actionDisabled = false,
  actionTestId,
  isLocked = false,
  lockReason = null,
  testId = 'workflow-guide-bar',
}) => {
  return (
    <div
      data-testid={testId}
      className={`rounded-xl border px-4 py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 ${
        isLocked
          ? 'bg-[#15110B] border-[#F59E0B]/35'
          : 'bg-[#19100B] border-white/[0.08]'
      }`}
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <span
            className={`font-semibold ${
              isLocked ? 'text-[#FDE68A]' : 'text-[#E6C775]'
            }`}
          >
            {whereAmI}
          </span>
          {recommendedActionLabel && (
            <>
              <span className="text-white/45" aria-hidden="true">
                ·
              </span>
              <span className="text-[#F4F4F5] font-medium">
                နောက်တစ်ဆင့်: {recommendedActionLabel}
              </span>
            </>
          )}
        </div>
        <p className="text-xs text-[#A1A1AA] leading-relaxed">
          {lockReason || whatYouCanDo}
        </p>
        {(whatHappensNext || afterThatLabel) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#8E8E98] leading-snug pt-0.5">
            {whatHappensNext ? (
              <span>
                <span className="text-[#A1A1AA] font-medium">ရလဒ်:</span> {whatHappensNext}
              </span>
            ) : null}
            {afterThatLabel ? (
              <span>
                <span className="text-[#A1A1AA] font-medium">ထို့နောက်:</span> {afterThatLabel}
              </span>
            ) : null}
          </div>
        )}
      </div>

      {onAction && actionButtonLabel && (
        <div className="shrink-0">
          <StudioButton
            variant={actionVariant}
            size="md"
            data-testid={actionTestId}
            disabled={actionDisabled}
            onClick={onAction}
            rightIcon={<ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />}
          >
            {actionButtonLabel}
          </StudioButton>
        </div>
      )}
    </div>
  );
};

export interface StudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  titleId: string;
  title: React.ReactNode;
  eyebrow?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  closeLabel?: string;
  closeTestId?: string;
  maxWidthClass?: string;
  maxHeightClass?: string;
  zIndexClass?: string;
  testId?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export const StudioModal: React.FC<StudioModalProps> = ({
  isOpen,
  onClose,
  titleId,
  title,
  eyebrow,
  subtitle,
  icon,
  closeLabel = 'ပိတ်ရန်',
  closeTestId,
  maxWidthClass = 'max-w-lg',
  maxHeightClass = 'max-h-[90dvh]',
  zIndexClass = 'z-50',
  testId,
  footer,
  children,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid={testId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={`${STUDIO_MODAL_CLASSES.backdrop.replace('z-50', zIndexClass)}`}
    >
      <div
        className={`${STUDIO_MODAL_CLASSES.panel} ${maxWidthClass} ${maxHeightClass} studio-modal-enter studio-motion-safe`}
      >
        <div className={STUDIO_MODAL_CLASSES.header}>
          <div className="flex items-center gap-2.5 min-w-0">
            {icon && <span className="shrink-0">{icon}</span>}
            <div className="min-w-0">
              {eyebrow && <p className={STUDIO_MODAL_CLASSES.eyebrow}>{eyebrow}</p>}
              <h2 id={titleId} className={STUDIO_MODAL_CLASSES.title}>
                {title}
              </h2>
              {subtitle && (
                <p className="text-xs text-[#A1A1AA] truncate mt-0.5">{subtitle}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            data-testid={closeTestId}
            aria-label={closeLabel}
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg bg-[#291A12] hover:bg-[#362319] border border-white/[0.08] text-[#A1A1AA] hover:text-[#F4F4F5] shrink-0 transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className={STUDIO_MODAL_CLASSES.body}>{children}</div>

        {footer && <div className={STUDIO_MODAL_CLASSES.footer}>{footer}</div>}
      </div>
    </div>
  );
};

export interface StudioSectionHeaderProps {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export const StudioSectionHeader: React.FC<StudioSectionHeaderProps> = ({
  eyebrow,
  title,
  subtitle,
  icon,
  badge,
  actions,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 pb-3 border-b border-white/[0.07] ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {icon && (
          <span className="w-8 h-8 rounded-lg bg-[#291A12] border border-[#C9A24D]/30 flex items-center justify-center text-[#E6C775] shrink-0 mt-0.5">
            {icon}
          </span>
        )}
        <div className="min-w-0 space-y-0.5">
          {eyebrow && (
            <p className="text-[11px] font-medium text-[#E6C775]">
              {eyebrow}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-[#F4F4F5] leading-snug">{title}</h3>
            {badge}
          </div>
          {subtitle && (
            <p className="text-xs text-[#A1A1AA] leading-relaxed">{subtitle}</p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
};

export interface StudioFormFieldProps {
  htmlFor?: string;
  label: React.ReactNode;
  requirement?: 'required' | 'optional';
  requirementLabel?: string;
  prominent?: boolean;
  helperText?: React.ReactNode;
  rightMeta?: React.ReactNode;
  error?: string | null;
  errorTestId?: string;
  className?: string;
  children: React.ReactNode;
}

export const StudioFormField: React.FC<StudioFormFieldProps> = ({
  htmlFor,
  label,
  requirement,
  requirementLabel,
  prominent = false,
  helperText,
  rightMeta,
  error,
  errorTestId,
  className = '',
  children,
}) => {
  return (
    <div className={`space-y-1.5 min-w-0 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor={htmlFor}
          className={`block leading-snug ${
            prominent
              ? 'text-sm font-semibold text-[#E6C775]'
              : 'text-xs font-medium text-[#E4E4E7]'
          }`}
        >
          {label}
        </label>
        <div className="flex items-center gap-2 shrink-0">
          {rightMeta}
          {requirement === 'required' && (
            <span className="text-[11px] font-medium text-[#E6C775]">
              {requirementLabel ?? 'မဖြစ်မနေ'}
            </span>
          )}
          {requirement === 'optional' && (
            <span className="text-[11px] text-[#8E8E98]">
              {requirementLabel ?? 'ရွေးချယ်ခွင့်'}
            </span>
          )}
        </div>
      </div>

      {children}

      {error ? (
        <p
          role="alert"
          data-testid={errorTestId}
          className="text-xs text-[#FCA5A5] flex items-center gap-1.5 leading-snug"
        >
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#EF4444] shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : helperText ? (
        <p className="text-[11px] text-[#8E8E98] leading-relaxed">{helperText}</p>
      ) : null}
    </div>
  );
};

export type StudioNoticeTone = 'info' | 'gold' | 'success' | 'warning' | 'error';

const NOTICE_STYLES: Record<StudioNoticeTone, string> = {
  info: 'bg-[#1C120D] border-white/[0.10] text-[#D4D4D8]',
  gold: 'bg-[#16130B] border-[#C9A24D]/35 text-[#FDE68A]',
  success: 'bg-[#0F1812] border-[#4ADE80]/35 text-[#86EFAC]',
  warning: 'bg-[#17130B] border-[#F59E0B]/40 text-[#FDE68A]',
  error: 'bg-[#1F1215] border-[#EF4444]/40 text-[#FCA5A5]',
};

export interface StudioNoticeProps {
  tone?: StudioNoticeTone;
  icon?: React.ReactNode;
  title?: React.ReactNode;
  role?: 'alert' | 'status';
  testId?: string;
  className?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export const StudioNotice: React.FC<StudioNoticeProps> = ({
  tone = 'info',
  icon,
  title,
  role,
  testId,
  className = '',
  actions,
  children,
}) => {
  return (
    <div
      role={role ?? (tone === 'error' ? 'alert' : undefined)}
      data-testid={testId}
      className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 leading-relaxed ${NOTICE_STYLES[tone]} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {icon && <span className="shrink-0 mt-0.5">{icon}</span>}
        <div className="min-w-0 space-y-0.5">
          {title && <p className="font-semibold">{title}</p>}
          <div>{children}</div>
        </div>
      </div>
      {actions && <div className="shrink-0 flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
};

export interface StudioEmptyStateProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description: React.ReactNode;
  action?: React.ReactNode;
  testId?: string;
  className?: string;
}

export const StudioEmptyState: React.FC<StudioEmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  testId,
  className = '',
}) => {
  return (
    <div
      data-testid={testId}
      className={`rounded-xl bg-[#1C120D] border border-dashed border-white/[0.12] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${className}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        {icon && (
          <span className="w-9 h-9 rounded-lg bg-[#291A12] border border-white/[0.08] flex items-center justify-center text-[#C9A24D] shrink-0">
            {icon}
          </span>
        )}
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs sm:text-sm font-medium text-[#F4F4F5]">{title}</p>
          <p className="text-xs text-[#A1A1AA] leading-relaxed">{description}</p>
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
};

export interface StudioLoadingStateProps {
  label: string;
  detail?: string;
  testId?: string;
  className?: string;
}

export const StudioLoadingState: React.FC<StudioLoadingStateProps> = ({
  label,
  detail,
  testId,
  className = '',
}) => {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={testId}
      className={`rounded-xl bg-[#16130B] border border-[#C9A24D]/40 px-4 py-3 flex items-center gap-3 text-xs ${className}`}
    >
      <Loader2 className="w-4 h-4 text-[#C9A24D] animate-spin shrink-0" strokeWidth={2} />
      <div className="min-w-0">
        <p className="font-semibold text-[#E6C775]">{label}</p>
        {detail && <p className="text-[#D4D4D8] mt-0.5">{detail}</p>}
      </div>
    </div>
  );
};

export interface StudioCheckboxCardProps {
  id: string;
  testId?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  className?: string;
}

export const StudioCheckboxCard: React.FC<StudioCheckboxCardProps> = ({
  id,
  testId,
  checked,
  disabled = false,
  onChange,
  title,
  description,
  className = '',
}) => {
  return (
    <label
      htmlFor={id}
      className={`relative min-h-[44px] rounded-xl border p-4 sm:p-5 flex items-start gap-3 transition-colors ${
        disabled ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'
      } ${
        checked
          ? 'bg-[#101815] border-[#4ADE80]/45'
          : 'bg-[#1C120D] border-white/[0.08] hover:border-[#C9A24D]/45'
      } ${className}`}
    >
      <input
        id={id}
        data-testid={testId}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="peer absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
      />
      <span
        aria-hidden="true"
        className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#C9A24D] ${
          checked
            ? 'bg-[#4ADE80] border-[#4ADE80] text-[#100906]'
            : 'bg-[#130C08] border-white/20 text-transparent'
        }`}
      >
        <Check className="w-3.5 h-3.5" strokeWidth={2.75} />
      </span>
      <div className="space-y-0.5 text-xs min-w-0">
        <p className="font-semibold text-[#F4F4F5] leading-snug">{title}</p>
        {description && (
          <p className="text-[#A1A1AA] leading-relaxed">{description}</p>
        )}
      </div>
    </label>
  );
};

export interface StudioToggleProps {
  id?: string;
  testId?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  className?: string;
}

export const StudioToggle: React.FC<StudioToggleProps> = ({
  id,
  testId,
  checked,
  disabled = false,
  onChange,
  label,
  description,
  className = '',
}) => {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      data-testid={testId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`min-h-[44px] w-full rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] disabled:opacity-50 disabled:cursor-not-allowed ${
        checked
          ? 'bg-[#291A12] border-[#C9A24D]/45'
          : 'bg-[#130C08] border-white/[0.10] hover:border-white/[0.18]'
      } ${className}`}
    >
      <div className="min-w-0 space-y-0.5">
        <span className="block text-xs font-semibold text-[#F4F4F5] leading-snug">
          {label}
        </span>
        {description && (
          <span className="block text-[11px] text-[#A1A1AA] leading-relaxed">
            {description}
          </span>
        )}
      </div>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? 'bg-[#C9A24D] border-[#C9A24D]'
            : 'bg-[#291A12] border-white/[0.16]'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full transition-transform ${
            checked ? 'translate-x-5 bg-[#130C08]' : 'translate-x-1 bg-[#A1A1AA]'
          }`}
        />
      </span>
    </button>
  );
};

export interface StudioSelectionChipProps {
  active: boolean;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
  showCheck?: boolean;
  className?: string;
}

export const StudioSelectionChip: React.FC<StudioSelectionChipProps> = ({
  active,
  label,
  onClick,
  disabled = false,
  testId,
  showCheck = false,
  className = '',
}) => (
  <button
    type="button"
    data-testid={testId}
    aria-pressed={active}
    disabled={disabled}
    onClick={onClick}
    className={getStudioSelectionChipClasses(active, className)}
  >
    {showCheck && active && (
      <Check className="w-3.5 h-3.5 text-[#E6C775] shrink-0" strokeWidth={2.5} />
    )}
    <span>{label}</span>
  </button>
);

export type StudioSourceKind = 'user' | 'ai' | 'imported' | 'auto_detected' | 'auto' | 'unset';

const SOURCE_BADGE_MAP: Record<
  Exclude<StudioSourceKind, 'unset'>,
  { label: string; className: string }
> = {
  user: {
    label: 'ကိုယ်တိုင်သတ်မှတ်',
    className: 'bg-[#19150C] border-[#C9A24D]/45 text-[#E6C775]',
  },
  ai: {
    label: 'AI ရွေးချယ်',
    className: 'bg-[#19100B] border-[#38BDF8]/35 text-[#7DD3FC]',
  },
  imported: {
    label: 'ChatGPT မှတင်သွင်း',
    className: 'bg-[#0F1812] border-[#4ADE80]/35 text-[#4ADE80]',
  },
  auto_detected: {
    label: 'အလိုအလျောက်စစ်ဆေး',
    className: 'bg-[#19100B] border-[#38BDF8]/35 text-[#7DD3FC]',
  },
  auto: {
    label: 'အလိုအလျောက်',
    className: 'bg-[#130C08] border-white/[0.10] text-[#A1A1AA]',
  },
};

export const StudioSourceBadge: React.FC<{
  source?: StudioSourceKind;
  className?: string;
}> = ({ source, className = '' }) => {
  if (!source || source === 'unset') return null;
  const cfg = SOURCE_BADGE_MAP[source] ?? SOURCE_BADGE_MAP.auto;
  return (
    <span
      data-source-badge={source}
      className={`inline-flex items-center px-2 py-0.5 rounded border text-[10.5px] font-medium whitespace-nowrap ${cfg.className} ${className}`}
    >
      {cfg.label}
    </span>
  );
};

export interface StudioConfirmDialogProps {
  isOpen: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
  titleId: string;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: 'primary' | 'danger';
  confirmTestId?: string;
  cancelTestId?: string;
  isBusy?: boolean;
}

export const StudioConfirmDialog: React.FC<StudioConfirmDialogProps> = ({
  isOpen,
  onCancel,
  onConfirm,
  titleId,
  title,
  description,
  confirmLabel = 'အတည်ပြုမည်',
  cancelLabel = 'မလုပ်တော့ပါ',
  confirmVariant = 'danger',
  confirmTestId,
  cancelTestId,
  isBusy = false,
}) => {
  return (
    <StudioModal
      isOpen={isOpen}
      onClose={onCancel}
      titleId={titleId}
      title={title}
      icon={<AlertTriangle className="w-5 h-5 text-[#F59E0B]" strokeWidth={1.75} />}
      maxWidthClass="max-w-md"
      closeLabel={`${title} ပိတ်ရန်`}
      footer={
        <>
          <StudioButton
            variant="secondary"
            size="md"
            data-testid={cancelTestId}
            onClick={onCancel}
            disabled={isBusy}
          >
            {cancelLabel}
          </StudioButton>
          <StudioButton
            variant={confirmVariant}
            size="md"
            loading={isBusy}
            data-testid={confirmTestId}
            onClick={() => void onConfirm()}
            disabled={isBusy}
          >
            {confirmLabel}
          </StudioButton>
        </>
      }
    >
      <div className="text-xs sm:text-sm text-[#D4D4D8] leading-relaxed">{description}</div>
    </StudioModal>
  );
};
