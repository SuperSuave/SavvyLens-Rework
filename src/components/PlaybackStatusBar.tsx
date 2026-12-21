import React from 'react';
import { Play, Pause, RotateCcw, FastForward, Rewind, Shield } from 'lucide-react';
import { Button } from '@heroui/react';
import { ConnectionConfig, CANFrame } from '../types';
import { formatBitrate } from '../utils/canFd';
import { buildGlobalBusMap, GlobalBusDescriptor } from '../utils/busManager';

interface PlaybackStatusBarProps {
  connections: ConnectionConfig[];
  globalBuses?: GlobalBusDescriptor[];
  onOpenConnections?: () => void;
  isCapturing: boolean;
  setIsCapturing: (val: boolean) => void;
  frameCount: number;
  uniqueIdCount?: number;
  frames?: CANFrame[];
  playbackTime?: number;
  setPlaybackTime?: (val: number | ((prev: number) => number)) => void;
  isPlaybackActive?: boolean;
  setIsPlaybackActive?: (val: boolean | ((prev: boolean) => boolean)) => void;
  playbackSpeed?: number;
  setPlaybackSpeed?: (spd: number) => void;
  onStepFrame?: (direction: 'forward' | 'backward') => void;
  onJumpToStart?: () => void;
  onJumpToEnd?: () => void;
}

export const PlaybackStatusBar: React.FC<PlaybackStatusBarProps> = ({
  connections,
  globalBuses,
  onOpenConnections,
  isCapturing,
  setIsCapturing,
  frameCount,
  uniqueIdCount,
  frames = [],
  playbackTime = 0,
  setPlaybackTime,
  isPlaybackActive = false,
  setIsPlaybackActive,
  playbackSpeed = 1,
  setPlaybackSpeed,
  onStepFrame,
  onJumpToStart,
  onJumpToEnd
}) => {
  const connectedConns = connections.filter(c => c.status === 'Connected');
  const activeConn = connectedConns[0] || connections[0];
  const isConnected = connectedConns.length > 0;
  const buses = globalBuses ?? buildGlobalBusMap(connections);
  const onlineBusCount = buses.filter(b => b.connectionStatus === 'Connected' && b.enabled).length;
  const compactBusSummary = buses
    .map(b =>
      b.canFdEnabled
        ? `can${b.globalBus}:FD ${formatBitrate(b.dataBitrate || 2000000).replace('bps', '')}`
        : `can${b.globalBus}:${formatBitrate(b.baudRate).replace('bps', '')}`
    )
    .join(' · ');

  const minTime = frames.length > 0 ? frames[0].timestamp : 0;
  const maxTime = frames.length > 0 ? frames[frames.length - 1].timestamp : 0;
  const displayCurrentTime = isCapturing ? maxTime : playbackTime;
  const playbackLocked = isCapturing || frames.length === 0;

  const handleTogglePlay = () => {
    if (isCapturing) return;
    if (setIsPlaybackActive) {
      setIsPlaybackActive(prev => !prev);
    }
  };

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isCapturing || !setPlaybackTime) return;
    const val = Number(e.target.value);
    setPlaybackTime(val);
  };

  return (
    <footer className="z-30 flex h-12 shrink-0 select-none items-center justify-between gap-3 border-t border-border bg-surface px-4 text-xs text-muted">
      {/* Left connection & status */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex shrink-0 items-center gap-2">
          <span className={`size-2.5 shrink-0 rounded-full ${isConnected ? 'bg-success' : 'bg-danger'}`} />
          <span className="max-w-[140px] truncate font-semibold text-foreground">
            {connectedConns.length > 1
              ? `${connectedConns.length} Interfaces`
              : activeConn
                ? activeConn.name
                : 'No Connection'}
          </span>
        </div>
        <span className="h-4 w-px shrink-0 bg-border" />
        <button
          type="button"
          onClick={onOpenConnections}
          className="flex min-w-0 cursor-pointer items-center gap-1.5 whitespace-nowrap font-mono text-muted hover:text-foreground"
          title={`${buses.map(b => `can${b.globalBus}: ${b.label} (${b.canFdEnabled ? `FD ${formatBitrate(b.baudRate)}/${formatBitrate(b.dataBitrate || 2000000)}` : formatBitrate(b.baudRate)})`).join('\n')}\nClick to configure buses`}
        >
          <span className="shrink-0">
            Buses:{' '}
            <span className="font-medium text-foreground">
              {onlineBusCount > 0 ? `${onlineBusCount} online` : `${buses.length} cfg`}
            </span>
          </span>
          {compactBusSummary && (
            <span className="truncate text-[10px] text-muted">({compactBusSummary})</span>
          )}
        </button>
        <span className="h-4 w-px shrink-0 bg-border" />
        <div className="shrink-0 whitespace-nowrap font-mono text-muted">
          Frames: <span className="font-medium text-foreground">{frameCount.toLocaleString()}</span>
          {uniqueIdCount !== undefined && (
            <>
              {' · '}IDs: <span className="font-medium text-foreground">{uniqueIdCount.toLocaleString()}</span>
            </>
          )}
        </div>
      </div>

      {/* Center Media Editing Scrubber / Playback Bar */}
      <div className="flex min-w-[200px] max-w-[520px] flex-1 items-center gap-3">
        {/* Jump to Start */}
        <span title={isCapturing ? 'Playback disabled while capturing' : 'Jump to Trace Start (0.00s)'} className="inline-flex">
          <Button
            isIconOnly
            size="sm"
            variant="ghost"
            aria-label={isCapturing ? 'Playback disabled while capturing' : 'Jump to Trace Start'}
            isDisabled={playbackLocked}
            onPress={() => onJumpToStart && onJumpToStart()}
          >
            <RotateCcw className="size-3.5" />
          </Button>
        </span>

        {/* Step Backward */}
        <span title={isCapturing ? 'Playback disabled while capturing' : 'Step Backward 1 Frame'} className="inline-flex">
          <Button
            isIconOnly
            size="sm"
            variant="ghost"
            aria-label={isCapturing ? 'Playback disabled while capturing' : 'Step Backward 1 Frame'}
            isDisabled={playbackLocked}
            onPress={() => onStepFrame && onStepFrame('backward')}
          >
            <Rewind className="size-3.5" />
          </Button>
        </span>

        {/* Play/Pause Button */}
        <span
          title={
            isCapturing
              ? 'Playback is disabled during live capture. Pause Capture to scrub or replay.'
              : isPlaybackActive
                ? 'Pause Replay'
                : 'Start Trace Replay (Read-only, no re-recording)'
          }
          className="inline-flex"
        >
          <Button
            isIconOnly
            size="sm"
            variant={isPlaybackActive ? 'secondary' : 'primary'}
            aria-label={
              isCapturing
                ? 'Playback is disabled during live capture'
                : isPlaybackActive
                  ? 'Pause Replay'
                  : 'Start Trace Replay'
            }
            isDisabled={playbackLocked}
            onPress={handleTogglePlay}
          >
            {isPlaybackActive ? (
              <Pause className="size-3.5" />
            ) : (
              <Play className="size-3.5" />
            )}
          </Button>
        </span>

        {/* Step Forward */}
        <span title={isCapturing ? 'Playback disabled while capturing' : 'Step Forward 1 Frame'} className="inline-flex">
          <Button
            isIconOnly
            size="sm"
            variant="ghost"
            aria-label={isCapturing ? 'Playback disabled while capturing' : 'Step Forward 1 Frame'}
            isDisabled={playbackLocked}
            onPress={() => onStepFrame && onStepFrame('forward')}
          >
            <FastForward className="size-3.5" />
          </Button>
        </span>

        {/* Scrubber Slider & Timing */}
        <div className="flex flex-1 flex-col gap-1">
          <div className="flex justify-between gap-2 font-mono text-[10px] text-muted">
            <span>+{displayCurrentTime.toFixed(2)}s</span>
            {isCapturing ? (
              <span className="flex items-center gap-1 font-medium text-warning" title="Live CAN bus capture is actively recording into the buffer">
                <span className="inline-block size-1.5 rounded-full bg-warning" />
                <span>Live Capture (Playback Locked)</span>
              </span>
            ) : (
              <span className={`font-bold ${isPlaybackActive ? 'text-accent' : 'text-muted'}`}>
                {isPlaybackActive ? `${playbackSpeed}x Replay (Read-only)` : 'Scrubber (Paused)'}
              </span>
            )}
            <span>+{maxTime.toFixed(2)}s</span>
          </div>
          <input
            type="range"
            min={minTime}
            max={maxTime || 1}
            step={0.01}
            disabled={playbackLocked}
            value={displayCurrentTime}
            onChange={handleSliderChange}
            className="h-1.5 w-full cursor-pointer accent-accent disabled:cursor-not-allowed disabled:opacity-50"
            title={isCapturing ? 'Pause Capture above to scrub the recorded trace' : 'Scrub through recorded CAN timeline'}
          />
        </div>

        {/* Speed Selector */}
        <div className="flex items-center gap-1">
          {[0.5, 1, 2, 5].map(spd => {
            const isActiveSpeed = playbackSpeed === spd;
            return (
              <span key={spd} title={`Set playback speed to ${spd}x`} className="inline-flex">
                <Button
                  size="sm"
                  variant="ghost"
                  isDisabled={playbackLocked}
                  onPress={() => setPlaybackSpeed && setPlaybackSpeed(spd)}
                  aria-pressed={isActiveSpeed}
                  className={`h-6 min-h-0 px-1.5 font-mono text-[10px] font-bold ${
                    isActiveSpeed ? 'bg-accent-soft text-accent hover:bg-accent-soft-hover' : ''
                  }`}
                >
                  {spd}x
                </Button>
              </span>
            );
          })}
        </div>
      </div>

      {/* Right system info & status */}
      <div className="flex items-center gap-4 font-mono text-[11px] text-muted">
        <div>
          Status:{' '}
          <span className={`font-medium ${isCapturing ? 'text-success' : 'text-warning'}`}>
            {isCapturing ? 'Recording' : 'Paused'}
          </span>
        </div>
        <span className="h-4 w-px bg-border" />
        <div className="flex items-center gap-1 text-success">
          <Shield className="size-3.5" />
          <span>Buffer OK</span>
        </div>
      </div>
    </footer>
  );
};
