import React, { useEffect, useRef } from 'react';
import { VolumeX, ShieldOff, Filter, Sparkles, Crosshair } from 'lucide-react';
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

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: clampedX, top: clampedY }}
      className="fixed z-50 w-[270px] bg-slate-900 border border-slate-700 rounded-xl shadow-2xl py-1.5 text-xs text-slate-200 select-none"
      onContextMenu={e => e.preventDefault()}
    >
      <div className="px-3 py-1.5 border-b border-slate-800 flex items-center justify-between font-mono text-[11px]">
        <span className="font-semibold text-blue-400">
          {menu.canId} · D{byteOneBased}
        </span>
        <span className="text-slate-400">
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
            className="w-full px-3 py-1.5 text-left hover:bg-slate-800 flex items-center space-x-2 transition cursor-pointer"
          >
            <VolumeX className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span className="truncate">
              Mute transition{' '}
              <span className="font-mono text-rose-300">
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
          className="w-full px-3 py-1.5 text-left hover:bg-slate-800 flex items-center space-x-2 transition cursor-pointer"
        >
          <Filter className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span className="truncate">
            Mute value{' '}
            <span className="font-mono text-amber-300">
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
          className="w-full px-3 py-1.5 text-left hover:bg-slate-800 flex items-center space-x-2 transition cursor-pointer"
        >
          <ShieldOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="truncate">
            Ignore <span className="font-mono text-slate-100">D{byteOneBased}</span> as counter / CRC
          </span>
        </button>

        <div className="my-1 border-t border-slate-800" />

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onShowTransitionsToValue(currHex);
            onClose();
          }}
          className="w-full px-3 py-1.5 text-left hover:bg-slate-800 flex items-center space-x-2 transition cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          <span className="truncate">
            Show all bytes changing <span className="font-mono text-blue-300">*-&gt;{currHex}</span>
          </span>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onIsolateCanId(menu.canId);
            onClose();
          }}
          className="w-full px-3 py-1.5 text-left hover:bg-slate-800 flex items-center space-x-2 transition cursor-pointer"
        >
          <Crosshair className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="truncate">
            Isolate CAN ID <span className="font-mono text-emerald-300">{menu.canId}</span>
          </span>
        </button>
      </div>
    </div>
  );
};
