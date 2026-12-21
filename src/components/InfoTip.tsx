import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { HelpCircle } from 'lucide-react';

interface InfoTipProps {
  text: string;
  label?: string;
}

interface PopoverCoords {
  top: number;
  left: number;
  placement: 'top' | 'bottom';
}

export function InfoTip({ text, label }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const tooltipId = useId();

  const updatePosition = useCallback(() => {
    const el = buttonRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const tooltipWidth = 264;
    const pad = 12;
    const center = rect.left + rect.width / 2;
    const left = Math.max(
      pad,
      Math.min(window.innerWidth - tooltipWidth - pad, center - tooltipWidth / 2),
    );
    const showBelow = rect.top < 110;
    const top = showBelow ? rect.bottom + 8 : rect.top - 8;
    setCoords({ top, left, placement: showBelow ? 'bottom' : 'top' });
  }, []);

  const show = useCallback(() => {
    updatePosition();
    setOpen(true);
  }, [updatePosition]);

  const hide = useCallback(() => {
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handleReposition = () => updatePosition();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const handleOutsideClick = (e: MouseEvent) => {
      if (buttonRef.current && !buttonRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [open, updatePosition]);

  return (
    <span className="inline-flex items-center align-middle">
      <button
        ref={buttonRef}
        type="button"
        aria-label={label ? `Explain ${label}` : 'More info'}
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (open) {
            hide();
          } else {
            show();
          }
        }}
        className="inline-flex items-center justify-center rounded text-slate-500 hover:text-sky-400 focus:outline-none focus-visible:text-sky-400 transition-colors p-0.5 cursor-help"
      >
        <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
      </button>

      {open && coords && (
        <span
          id={tooltipId}
          role="tooltip"
          style={{
            top: coords.top,
            left: coords.left,
            width: 264,
            transform: coords.placement === 'top' ? 'translateY(-100%)' : undefined,
          }}
          className="fixed z-50 pointer-events-none rounded-md bg-[#0b111c] border border-[#2d3d59] px-3 py-2 text-xs font-normal normal-case tracking-normal leading-relaxed text-slate-200 shadow-xl shadow-black/60"
        >
          {text}
        </span>
      )}
    </span>
  );
}
