import React, { useState } from 'react';
import { Shield, Play, Square } from 'lucide-react';
import { Button, Card, Chip, Input, Label, ListBox, Select, TextField } from '@heroui/react';
import { UDSScanResult } from '../types';

type UDSScanType = 'ReadByID' | 'SessionCtrl' | 'ECUReset' | 'SecurityAccess' | 'TesterPresent';

const SCAN_SERVICES: { id: UDSScanType; label: string }[] = [
  { id: 'SessionCtrl', label: 'Diagnostic Session Control (0x10)' },
  { id: 'ReadByID', label: 'Read Data By Identifier (0x22)' },
  { id: 'ECUReset', label: 'ECU Reset (0x11)' },
  { id: 'SecurityAccess', label: 'Security Access (0x27)' },
  { id: 'TesterPresent', label: 'Tester Present (0x3E)' },
];

export const UDSScannerView: React.FC = () => {
  const [startId, setStartId] = useState('0x7E0');
  const [endId, setEndId] = useState('0x7E7');
  const [scanType, setScanType] = useState<UDSScanType>('SessionCtrl');
  const [isScanning, setIsScanning] = useState(false);
  const [results, setResults] = useState<UDSScanResult[]>([
    { id: '0x7E0', requestHex: '10 03', responseHex: '50 03 00 32 01 F4', serviceName: 'Diagnostic Session Control (0x10)', status: 'Supported', latencyMs: 14 },
    { id: '0x7E0', requestHex: '3E 00', responseHex: '7E 00', serviceName: 'Tester Present (0x3E)', status: 'Supported', latencyMs: 8 },
    { id: '0x7E0', requestHex: '22 F1 90', responseHex: '62 F1 90 4E 69 73 73 61', serviceName: 'Read Data By Identifier (0x22 VIN)', status: 'Supported', latencyMs: 22 },
    { id: '0x7E1', requestHex: '10 03', responseHex: '', serviceName: 'Diagnostic Session Control (0x10)', status: 'No Reply', latencyMs: 50 },
  ]);

  const handleStartScan = () => {
    setIsScanning(true);
    setTimeout(() => {
      setIsScanning(false);
      setResults(prev => [
        { id: '0x7E2', requestHex: '10 02', responseHex: '50 02', serviceName: 'Programming Session (0x10)', status: 'Supported', latencyMs: 19 },
        ...prev
      ]);
    }, 1500);
  };

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-background p-6 text-foreground">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <Shield className="size-5 text-accent" />
              <span>UDS Node Scanner & Diagnostic Fuzzing</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted">Discover Unified Diagnostic Services (ISO 14229) compliant ECUs, read VINs, and test security access states</p>
          </div>

          <Button
            size="sm"
            variant={isScanning ? 'danger' : 'primary'}
            onPress={isScanning ? () => setIsScanning(false) : handleStartScan}
          >
            {isScanning ? <Square className="size-4" /> : <Play className="size-4" />}
            {isScanning ? 'Stop UDS Scan' : 'Start UDS Scan'}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card className="space-y-4 p-5">
            <h3 className="text-xs font-semibold text-foreground">Scan Parameters</h3>

            <div className="grid grid-cols-2 gap-3">
              <TextField fullWidth value={startId} onChange={setStartId}>
                <Label>Start ID</Label>
                <Input className="font-mono" />
              </TextField>
              <TextField fullWidth value={endId} onChange={setEndId}>
                <Label>End ID</Label>
                <Input className="font-mono" />
              </TextField>
            </div>

            <Select
              className="w-full"
              value={scanType}
              onChange={(key) => {
                if (key !== null) setScanType(String(key) as UDSScanType);
              }}
            >
              <Label>Scan Service Type</Label>
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {SCAN_SERVICES.map(opt => (
                    <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                      {opt.label}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>

            <div className="space-y-1 rounded-lg border border-border bg-background p-3 text-[11px] text-muted">
              <div className="font-medium text-foreground">UDS Protocol Standard</div>
              <div>Automatically listens for responses at Request ID + 8 (e.g. 0x7E0 → 0x7E8) with adaptive offset support.</div>
            </div>
          </Card>

          <Card className="flex flex-col p-5 lg:col-span-2">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">Scan Results ({results.length})</span>
              <span className="font-mono text-xs text-muted">Bus: can0</span>
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-border bg-background text-muted">
                  <tr>
                    <th className="px-3 py-2.5">ECU ID</th>
                    <th className="px-3 py-2.5">Service</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Response Hex</th>
                    <th className="px-3 py-2.5 text-right">Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator">
                  {results.map((res, i) => (
                    <tr key={i} className="hover:bg-background-secondary/40">
                      <td className="px-3 py-2.5 font-bold text-accent">{res.id}</td>
                      <td className="px-3 py-2.5 font-sans text-foreground">{res.serviceName}</td>
                      <td className="px-3 py-2.5">
                        <Chip size="sm" variant="soft" color={res.status === 'Supported' ? 'success' : 'danger'}>
                          <Chip.Label>{res.status}</Chip.Label>
                        </Chip>
                      </td>
                      <td className="px-3 py-2.5 text-foreground/80">{res.responseHex || '-'}</td>
                      <td className="px-3 py-2.5 text-right text-muted">{res.latencyMs}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
