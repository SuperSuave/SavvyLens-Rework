import React, { useState, useRef } from 'react';
import {
  X, Upload, FileText, Database, CheckCircle, AlertCircle,
  Layers, RefreshCw, FileCode, ArrowRight, Sparkles
} from 'lucide-react';
import { Alert, Button, Chip } from '@heroui/react';
import { CANFrame, DBCMessage } from '../types';
import { parseCanFile, ParseResult } from '../utils/logParser';

interface ImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportFrames: (frames: CANFrame[], replace: boolean) => void;
  onImportDbc: (messages: DBCMessage[], replace: boolean) => void;
  activeFrameCount: number;
}

const IMPORT_FORMATS = ['.csv (SavvyCAN)', '.trc (PCAN)', '.log (candump)', '.asc (Vector)', '.dbc (Database)', '.json'];

export const ImportModal: React.FC<ImportModalProps> = ({
  isOpen,
  onClose,
  onImportFrames,
  onImportDbc,
  activeFrameCount
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileSize, setFileSize] = useState<string | null>(null);
  const [parseResult, setParseResult] = useState<ParseResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replaceMode, setReplaceMode] = useState<boolean>(true);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleProcessFile = (file: File) => {
    setError(null);
    setParseResult(null);
    setFileName(file.name);
    setFileSize((file.size / 1024).toFixed(1) + ' KB');

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target?.result as string;
        if (!text || text.trim().length === 0) {
          throw new Error('Selected file is empty.');
        }
        const result = parseCanFile(file.name, text);
        setParseResult(result);
      } catch (err: any) {
        setError(err.message || 'Failed to parse file. Please verify the CAN format.');
      }
    };
    reader.onerror = () => {
      setError('Error reading file from disk.');
    };
    reader.readAsText(file);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      handleProcessFile(e.target.files[0]);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleProcessFile(e.dataTransfer.files[0]);
    }
  };

  const handleApplyImport = () => {
    if (!parseResult) return;

    if (parseResult.frames && parseResult.frames.length > 0) {
      onImportFrames(parseResult.frames, replaceMode);
    }
    if (parseResult.dbcMessages && parseResult.dbcMessages.length > 0) {
      onImportDbc(parseResult.dbcMessages, replaceMode);
    }
    onClose();
  };

  // Preset sample loaders for immediate testing
  const handleLoadSample = (sampleType: 'candump' | 'canfd' | 'csv' | 'dbc') => {
    setError(null);
    if (sampleType === 'candump') {
      const sampleText = `(120.450123) can0 201#0F08B01E00021055
(120.454200) can0 156#7800240000000088
(120.457890) can0 320#23232323010000DB
(120.462340) can0 0A0#01FF8000000000AA
(120.468900) can0 1F5#040200000000001F
(120.472100) can0 480#0410000000000000
(120.475600) can0 201#0009B01E00021055
(120.480000) can0 320#24242424010000DC`;
      setFileName('sample_wican_candump.log');
      setFileSize('0.4 KB');
      setParseResult(parseCanFile('sample_wican_candump.log', sampleText));
    } else if (sampleType === 'canfd') {
      const sampleFd = `(200.100000) can0 201#0F08B01E00021055
(200.120000) can0 2A0##101053C001201900201057800F401001A
(200.145000) can0 7E8##1001462F1904B4D384B35334147385055303031323334AAAA
(200.170000) can0 2A0##102053E001201920201057A00F601001C
(200.195000) can0 380##3112233445566778899AABBCCDDEEFF00112233445566778899AABBCCDDEEFF`;
      setFileName('sample_canfd_trace.log');
      setFileSize('0.5 KB');
      setParseResult(parseCanFile('sample_canfd_trace.log', sampleFd));
    } else if (sampleType === 'csv') {
      const sampleCsv = `Timestamp,Bus,Direction,ID,Name,DLC,Data
121.010,0,RX,0x201,ECM_Engine_Status,8,12 180 30 0 0 2 16 85
121.025,0,RX,0x156,SAS_Steering_Angle,8,120 0 36 0 0 0 0 136
121.040,0,RX,0x320,ABS_Wheel_Speeds,8,35 35 35 35 1 0 0 220
121.055,0,TX,0x123,Diag_Tester_Present,8,2 62 0 0 0 0 0 0
121.070,0,RX,0x1F5,TCM_Transmission_State,8,4 2 0 0 0 0 0 31`;
      setFileName('savvycan_trace_export.csv');
      setFileSize('0.3 KB');
      setParseResult(parseCanFile('savvycan_trace_export.csv', sampleCsv));
    } else if (sampleType === 'dbc') {
      const sampleDbc = `VERSION ""
NS_ :
BS_:
BU_: ECM ABS BCM ADAS

BO_ 513 ECM_Engine_Status: 8 ECM
 SG_ Alive_Counter : 0|4@1+ (1,0) [0|15] "cnt" All
 SG_ Engine_RPM : 8|16@1+ (0.25,0) [0|8000] "rpm" All
 SG_ Throttle_Pos : 24|8@1+ (0.392,0) [0|100] "%" All

BO_ 672 ADAS_Radar_Targets_FD: 16 ADAS
 SG_ Target1_Distance : 16|16@1+ (0.05,0) [0|250] "m" All
 SG_ Target2_Distance : 72|16@1+ (0.05,0) [0|250] "m" All
 SG_ Lane_Curvature : 103|16@0- (0.0001,0) [-3.2|3.2] "1/m" All

BA_ "VFrameFormat" BO_ 672 14;`;
      setFileName('automotive_canfd.dbc');
      setFileSize('0.7 KB');
      setParseResult(parseCanFile('automotive_canfd.dbc', sampleDbc));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop p-4 backdrop-blur-sm">
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border bg-surface text-foreground shadow-overlay"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-separator bg-background/70 p-4">
          <div className="flex items-center gap-3">
            <div className="rounded-lg border border-accent/30 bg-accent-soft p-2 text-accent">
              <Upload className="size-5" />
            </div>
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-foreground">
                <span>Import CAN Data & Databases</span>
                <Chip size="sm" variant="soft" color="accent">
                  <Chip.Label className="font-semibold">SavvyLens I/O</Chip.Label>
                </Chip>
              </h2>
              <p className="text-xs text-muted">
                Load CAN bus traces (.csv, .trc, .log, .asc) or Vector DBC databases (.dbc, .json)
              </p>
            </div>
          </div>
          <span title="Close" className="inline-flex">
            <Button isIconOnly size="sm" variant="ghost" aria-label="Close" onPress={onClose}>
              <X className="size-5" />
            </Button>
          </span>
        </div>

        {/* Content */}
        <div className="space-y-4 overflow-y-auto p-5">
          {/* Drag & Drop Zone */}
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 text-center transition-colors ${
              isDragging
                ? 'border-accent bg-accent-soft'
                : 'border-border bg-background hover:border-border-secondary hover:bg-surface-secondary/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.trc,.log,.asc,.txt,.dbc,.json"
              className="hidden"
              onChange={handleFileSelect}
            />

            <div className="mb-3 flex size-12 items-center justify-center rounded-lg border border-accent/30 bg-accent-soft text-accent">
              <FileCode className="size-6" />
            </div>

            <p className="mb-1 text-sm font-semibold text-foreground">
              Drag & drop CAN trace or DBC file here
            </p>
            <p className="mb-3 text-xs text-muted">
              or <span className="text-accent underline underline-offset-2">browse from your computer</span>
            </p>

            <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-muted">
              {IMPORT_FORMATS.map(format => (
                <Chip key={format} size="sm" variant="secondary">
                  <Chip.Label className="font-mono">{format}</Chip.Label>
                </Chip>
              ))}
            </div>
          </div>

          {/* Quick Presets */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-3">
            <div className="flex items-center gap-2 text-xs text-foreground">
              <Sparkles className="size-4 text-warning" />
              <span>Or test with real-world sample data:</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button type="button" size="sm" variant="secondary" onPress={() => handleLoadSample('candump')}>
                candump Log
              </Button>
              <Button type="button" size="sm" variant="secondary" onPress={() => handleLoadSample('canfd')}>
                CAN FD Log
              </Button>
              <Button type="button" size="sm" variant="secondary" onPress={() => handleLoadSample('csv')}>
                CSV Trace
              </Button>
              <Button type="button" size="sm" variant="secondary" onPress={() => handleLoadSample('dbc')}>
                Vector DBC
              </Button>
            </div>
          </div>

          {/* Error Banner */}
          {error && (
            <Alert status="danger">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>Parse Error</Alert.Title>
                <Alert.Description>{error}</Alert.Description>
              </Alert.Content>
            </Alert>
          )}

          {/* Parsed Result Preview */}
          {parseResult && (
            <div className="space-y-3 rounded-lg border border-border bg-background p-4">
              <div className="flex items-center justify-between border-b border-separator pb-2">
                <div className="flex items-center gap-2">
                  <CheckCircle className="size-4 text-success" />
                  <span className="text-xs font-bold text-foreground">{fileName}</span>
                  <span className="text-[10px] text-muted">({fileSize})</span>
                </div>
                <Chip size="sm" variant="soft" color="success">
                  <Chip.Label className="font-semibold">Valid CAN Data</Chip.Label>
                </Chip>
              </div>

              <div className="text-xs text-foreground">
                <p className="mb-1 font-medium text-success">{parseResult.summary}</p>
              </div>

              {/* Frames Details */}
              {parseResult.frames && parseResult.frames.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-muted">
                    <span>Parsed frames preview:</span>
                    <span>Total: <strong className="font-mono text-foreground">{parseResult.frames.length}</strong></span>
                  </div>

                  <div className="max-h-32 space-y-1 overflow-y-auto rounded-md border border-border bg-surface p-2 font-mono text-[11px]">
                    {parseResult.frames.slice(0, 5).map((f, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 border-b border-separator pb-1 text-foreground last:border-0 last:pb-0">
                        <span className="shrink-0 text-muted">{f.timestamp.toFixed(3)}s</span>
                        <span className="flex shrink-0 items-center gap-1">
                          <span className="font-bold text-accent">{f.id}</span>
                          {(f.isFd || f.data.length > 8) && (
                            <span className="rounded border border-accent/40 bg-accent-soft px-1 text-[9px] font-bold text-accent-soft-foreground">
                              FD{f.brs ? '/BRS' : ''}
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 text-muted">{f.data.length}B</span>
                        <span className="truncate text-foreground">[{f.data.map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ')}]</span>
                      </div>
                    ))}
                    {parseResult.frames.length > 5 && (
                      <p className="pt-1 text-center text-[10px] italic text-muted">
                        ...and {parseResult.frames.length - 5} more frames
                      </p>
                    )}
                  </div>

                  {/* Mode Option */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
                    <span className="text-muted">Buffer Action:</span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={replaceMode ? 'primary' : 'secondary'}
                        onPress={() => setReplaceMode(true)}
                        className="text-xs font-medium"
                      >
                        Replace Feed ({activeFrameCount} active)
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={!replaceMode ? 'primary' : 'secondary'}
                        onPress={() => setReplaceMode(false)}
                        className="text-xs font-medium"
                      >
                        Append to Feed
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {/* DBC Details */}
              {parseResult.dbcMessages && parseResult.dbcMessages.length > 0 && (
                <div className="space-y-2 border-t border-separator pt-1">
                  <div className="flex items-center justify-between text-xs text-muted">
                    <span className="flex items-center gap-1.5">
                      <Database className="size-3.5 text-accent" />
                      <span>DBC Messages Defined:</span>
                    </span>
                    <span className="font-mono text-foreground">{parseResult.dbcMessages.length} Messages</span>
                  </div>

                  <div className="max-h-28 space-y-1 overflow-y-auto rounded-md border border-border bg-surface p-2 text-xs">
                    {parseResult.dbcMessages.map((m) => (
                      <div key={m.id} className="flex items-center justify-between gap-2 text-foreground">
                        <span className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-accent">{m.hexId}</span>
                          {m.isFd && (
                            <span className="rounded border border-accent/40 bg-accent-soft px-1 font-mono text-[9px] font-bold text-accent-soft-foreground">
                              FD
                            </span>
                          )}
                        </span>
                        <span className="font-medium text-foreground">{m.name}</span>
                        <span className="rounded bg-surface-secondary px-1.5 text-[10px] text-muted">{m.dlc}B • {m.signals.length} sigs</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-separator bg-background/70 p-4">
          <Button size="sm" variant="secondary" onPress={onClose} className="text-xs font-semibold">
            Cancel
          </Button>

          <Button
            size="sm"
            variant="primary"
            isDisabled={!parseResult}
            onPress={handleApplyImport}
            className="gap-2 text-xs font-bold"
          >
            <span>Confirm & Load into SavvyLens</span>
            <ArrowRight className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
};
