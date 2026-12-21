import React, { useState, useRef } from 'react';
import { GitCompare, FileText } from 'lucide-react';
import { Button, Card } from '@heroui/react';
import { FileComparisonResult, CANFrame } from '../types';
import { parseCanFile } from '../utils/logParser';

export const FileComparatorView: React.FC = () => {
  const [fileAName, setFileAName] = useState('');
  const [fileBName, setFileBName] = useState('');
  const [framesA, setFramesA] = useState<CANFrame[]>([]);
  const [framesB, setFramesB] = useState<CANFrame[]>([]);
  const fileAInputRef = useRef<HTMLInputElement>(null);
  const fileBInputRef = useRef<HTMLInputElement>(null);

  const [results, setResults] = useState<FileComparisonResult[]>([]);

  const computeDiff = (aList: CANFrame[], bList: CANFrame[]) => {
    const countsA: Record<string, { count: number; name?: string; lastData?: number[] }> = {};
    const countsB: Record<string, { count: number; name?: string; lastData?: number[] }> = {};

    aList.forEach(f => {
      if (!countsA[f.id]) countsA[f.id] = { count: 0, name: f.name, lastData: f.data };
      countsA[f.id].count++;
    });

    bList.forEach(f => {
      if (!countsB[f.id]) countsB[f.id] = { count: 0, name: f.name, lastData: f.data };
      countsB[f.id].count++;
    });

    const allIds = Array.from(new Set([...Object.keys(countsA), ...Object.keys(countsB)])).sort();
    const diffList: FileComparisonResult[] = allIds.map(id => {
      const recA = countsA[id];
      const recB = countsB[id];
      const countA = recA ? recA.count : 0;
      const countB = recB ? recB.count : 0;
      const name = recB?.name || recA?.name || 'CAN_Frame';

      let diffSummary = '';
      if (countA === 0 && countB > 0) {
        diffSummary = 'New stream (Only in File B)';
      } else if (countA > 0 && countB === 0) {
        diffSummary = 'Stopped stream (Only in File A)';
      } else if (countA === countB) {
        diffSummary = 'Matching frame count';
      } else {
        const pct = Math.round(((countB - countA) / countA) * 100);
        diffSummary = pct > 0 ? `Frequency rose by +${pct}%` : `Frequency dropped by ${pct}%`;
      }

      return {
        frameId: id,
        name,
        countA,
        countB,
        diffSummary
      };
    });

    setResults(diffList);
  };

  const handleLoadFileA = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileAName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const text = ev.target?.result as string;
        const res = parseCanFile(file.name, text);
        if (res.frames && res.frames.length > 0) {
          setFramesA(res.frames);
          computeDiff(res.frames, framesB);
        }
      } catch (err: any) {
        alert(err.message || 'Failed to parse file A');
      }
    };
    reader.readAsText(file);
  };

  const handleLoadFileB = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileBName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const text = ev.target?.result as string;
        const res = parseCanFile(file.name, text);
        if (res.frames && res.frames.length > 0) {
          setFramesB(res.frames);
          computeDiff(framesA, res.frames);
        }
      } catch (err: any) {
        alert(err.message || 'Failed to parse file B');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-background p-6 text-foreground">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <div className="flex items-center justify-between border-b border-separator pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <GitCompare className="size-5 text-accent" />
              <span>Log File Comparator (Diff Engine)</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted">Compare two CAN trace logs (e.g. before/after button press or ignition state) to isolate unique frames</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
            <input
              ref={fileAInputRef}
              type="file"
              accept=".csv,.trc,.log,.asc,.txt,.json"
              className="hidden"
              onChange={handleLoadFileA}
            />
            <div className="flex items-center gap-3">
              <div className="rounded-lg border border-accent/30 bg-accent-soft p-2.5 text-accent">
                <FileText className="size-5" />
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted">Trace File A (Baseline)</span>
                <div className="mt-0.5 text-sm font-bold text-foreground">{fileAName}</div>
                {framesA.length > 0 && <span className="font-mono text-[10px] text-accent">{framesA.length} frames parsed</span>}
              </div>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onPress={() => fileAInputRef.current?.click()}
            >
              Choose File A
            </Button>
          </Card>

          <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
            <input
              ref={fileBInputRef}
              type="file"
              accept=".csv,.trc,.log,.asc,.txt,.json"
              className="hidden"
              onChange={handleLoadFileB}
            />
            <div className="flex items-center gap-3">
              <div className="rounded-lg border border-success/30 bg-success-soft p-2.5 text-success">
                <FileText className="size-5" />
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted">Trace File B (Comparison)</span>
                <div className="mt-0.5 text-sm font-bold text-foreground">{fileBName}</div>
                {framesB.length > 0 && <span className="font-mono text-[10px] text-success">{framesB.length} frames parsed</span>}
              </div>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onPress={() => fileBInputRef.current?.click()}
            >
              Choose File B
            </Button>
          </Card>
        </div>

        <Card className="flex flex-col p-5">
          <h3 className="mb-3 text-sm font-bold text-foreground">Differential Analysis ({results.length} IDs Compared)</h3>

          <div className="overflow-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-border bg-background text-muted">
                <tr>
                  <th className="px-3 py-2.5">Frame ID</th>
                  <th className="px-3 py-2.5">Name</th>
                  <th className="px-3 py-2.5 text-right">Count A</th>
                  <th className="px-3 py-2.5 text-right">Count B</th>
                  <th className="px-3 py-2.5">Difference Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator">
                {results.map((r, i) => (
                  <tr key={i} className="hover:bg-background/40">
                    <td className="px-3 py-2.5 font-bold text-accent">{r.frameId}</td>
                    <td className="px-3 py-2.5 font-sans text-foreground">{r.name}</td>
                    <td className="px-3 py-2.5 text-right text-muted">{r.countA}</td>
                    <td className="px-3 py-2.5 text-right text-foreground">{r.countB}</td>
                    <td className="px-3 py-2.5 font-sans text-xs text-warning">{r.diffSummary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
};
