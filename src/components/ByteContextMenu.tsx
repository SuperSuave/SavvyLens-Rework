import React, { useEffect, useRef } from 'react';
import { VolumeX, ShieldOff, Filter, Sparkles, Crosshair } from 'lucide-react';
import { Separator } from '@heroui/react';
import { formatByteHex } from '../utils/canBehaviorFilter';

export interface ByteContextMenuState {
  x: number;
  y: number;
  canId: string;
  byteIndex: number; // 0-based (displays as D1..D64)
  currValue: number;
  prevValue?: number;
}

interface ByteContextMenuProps {
  menu: ByteContextMenuState | null;
  onClose: () => void;
  onMuteTransition: (canId: string, byteOneBased: number, fromHex: string, toHex: string) => void;
  onMuteExactValue: (canId: string, byteOneBased: number, valueHex: string) => void;
  onIgnoreCounterByte: (canId: string, byteOneBased: number) => void;
  onShowTransitionsToValue: (valueHex: string) => void;
  onIsolateCanId: (canId: string) => void;
}

export const ByteContextMenu: React.FC<ByteContextMenuProps> = ({
  menu,
  onClose,
  onMuteTransition,
  onMuteExactValue,
  onIgnoreCounterByte,
  onShowTransitionsToValue,
  onIsolateCanId,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleScroll = () => onClose();

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const byteOneBased = menu.byteIndex + 1;
  const currHex = formatByteHex(menu.currValue);
  const hasTransition = menu.prevValue !== undefined && menu.prevValue !== menu.currValue;
  const prevHex = menu.prevValue !== undefined ? formatByteHex(menu.prevValue) : undefined;

  // Clamp coordinates so menu stays inside viewport
  const menuWidth = 270;
  const menuHeight = hasTransition ? 245 : 210;
  const clampedX = Math.min(menu.x, Math.max(8, window.innerWidth - menuWidth - 12));
  const clampedY = Math.min(menu.y, Math.max(8, window.innerHeight - menuHeight - 12));

  const itemClass =
    'flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-surface-secondary focus-visible:bg-surface-secondary focus-visible:outline-none';

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: clampedX, top: clampedY }}
      className="fixed z-50 w-[270px] overflow-hidden rounded-lg border border-border bg-overlay py-1.5 text-xs text-overlay-foreground shadow-overlay select-none"
      onContextMenu={e => e.preventDefault()}
    >
      <div className="flex items-center justify-between border-b border-separator px-3 py-1.5 font-mono text-[11px]">
        <span className="font-semibold text-accent">
          {menu.canId} · D{byteOneBased}
        </span>
        <span className="text-muted">
          {hasTransition && prevHex ? `${prevHex} → ${currHex}` : `0x${currHex}`}
        </span>
      </div>

      <div className="py-1">
        {hasTransition && prevHex && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onMuteTransition(menu.canId, byteOneBased, prevHex, currHex);
              onClose();
            }}
            className={itemClass}
          >
            <VolumeX className="size-3.5 shrink-0 text-danger" />
            <span className="truncate">
              Mute transition{' '}
              <span className="font-mono text-danger">
                {menu.canId} D{byteOneBased}:{prevHex}-&gt;{currHex}
              </span>
            </span>
          </button>
        )}

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onMuteExactValue(menu.canId, byteOneBased, currHex);
            onClose();
          }}
          className={itemClass}
        >
          <Filter className="size-3.5 shrink-0 text-warning" />
          <span className="truncate">
            Mute value{' '}
            <span className="font-mono text-warning">
              {menu.canId} D{byteOneBased}:{currHex}
            </span>
          </span>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onIgnoreCounterByte(menu.canId, byteOneBased);
            onClose();
          }}
          className={itemClass}
        >
          <ShieldOff className="size-3.5 shrink-0 text-muted" />
          <span className="truncate">
            Ignore <span className="font-mono text-foreground">D{byteOneBased}</span> as counter / CRC
          </span>
        </button>

        <Separator className="my-1" />

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onShowTransitionsToValue(currHex);
            onClose();
          }}
          className={itemClass}
        >
          <Sparkles className="size-3.5 shrink-0 text-accent" />
          <span className="truncate">
            Show all bytes changing <span className="font-mono text-accent">*-&gt;{currHex}</span>
          </span>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onIsolateCanId(menu.canId);
            onClose();
          }}
          className={itemClass}
        >
          <Crosshair className="size-3.5 shrink-0 text-success" />
          <span className="truncate">
            Isolate CAN ID <span className="font-mono text-success">{menu.canId}</span>
          </span>
        </button>
      </div>
    </div>
  );
};
