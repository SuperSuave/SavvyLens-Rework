import React, { useState, useEffect } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { LineChart as ChartIcon, Play, Pause } from 'lucide-react';
import { Button, Card } from '@heroui/react';
import { CANFrame, DBCMessage } from '../types';

interface GraphingViewProps {
  frames: CANFrame[];
  dbcMessages: DBCMessage[];
}

// Trace colors derived from the SavvyLens logo palette
const SERIES_COLORS = {
  speed: '#02C8D7',
  temp: '#3DDC97',
  voltage: '#9B8CFF',
  torque: '#F5B942',
};

const CHART_GRID = '#2B2B47';
const CHART_AXIS = '#8F8FB0';
const CHART_OVERLAY = '#0B0B17';

export const GraphingView: React.FC<GraphingViewProps> = ({ frames, dbcMessages }) => {
  const [dataPoints, setDataPoints] = useState<any[]>([]);
  const [isLive, setIsLive] = useState(true);

  // Generate chart data from incoming CAN frames
  useEffect(() => {
    if (!isLive || frames.length === 0) return;

    const latestFrame = frames[frames.length - 1];
    const timeLabel = '+' + latestFrame.timestamp.toFixed(2) + 's';

    // Extract values based on payload bytes if available
    const val1 = latestFrame.data.length >= 2 ? (latestFrame.data[0] | (latestFrame.data[1] << 8)) % 3000 : 1200;
    const val2 = latestFrame.data.length >= 3 ? latestFrame.data[2] : 45;
    const val3 = latestFrame.data.length >= 4 ? latestFrame.data[3] + 350 : 380;
    const val4 = latestFrame.data.length >= 5 ? latestFrame.data[4] : 150;

    const newPoint = {
      time: timeLabel,
      MotorSpeedRPM: val1,
      InverterTemp: val2,
      PackVoltage: val3,
      TorqueCommand: val4,
    };

    setDataPoints(prev => [...prev.slice(-25), newPoint]);
  }, [frames, isLive]);

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-background p-6 text-foreground">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
            <ChartIcon className="size-5 text-accent" />
            <span>Real-Time Signal Graphing & Temporal Analysis</span>
          </h2>
          <p className="mt-0.5 text-xs text-muted">Plot decoded CAN signals against time with adjustable ranges and export tools</p>
        </div>

        <div className="flex items-center gap-3">
          <Button
            size="sm"
            variant={isLive ? 'secondary' : 'primary'}
            onPress={() => setIsLive(!isLive)}
          >
            {isLive ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            {isLive ? 'Pause Plotting' : 'Resume Plotting'}
          </Button>
        </div>
      </div>

      <div className="grid flex-1 grid-cols-1 gap-6 lg:grid-cols-4">
        {/* Signal Selector Sidebar */}
        <Card className="space-y-4 p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-muted">Active Signals</div>
          <div className="space-y-2 text-xs">
            {[
              { name: 'MotorSpeedRPM', value: '1,340 RPM', color: SERIES_COLORS.speed },
              { name: 'InverterTemp', value: '46.2 °C', color: SERIES_COLORS.temp },
              { name: 'PackVoltage', value: '381.4 V', color: SERIES_COLORS.voltage },
              { name: 'TorqueCommand', value: '175 Nm', color: SERIES_COLORS.torque },
            ].map(signal => (
              <div key={signal.name} className="flex flex-col gap-1 rounded-lg border border-border bg-background p-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="inline-block size-3 shrink-0 rounded-full" style={{ backgroundColor: signal.color }} />
                  <span className="truncate font-medium text-foreground">{signal.name}</span>
                </div>
                <span className="font-mono text-sm font-semibold" style={{ color: signal.color }}>{signal.value}</span>
              </div>
            ))}
          </div>
        </Card>

        {/* Main Chart Area */}
        <Card className="flex flex-col p-4 lg:col-span-3">
          <div className="mb-4 flex items-center justify-between">
            <span className="text-sm font-bold text-foreground">Signal Trends over Time</span>
            <span className="font-mono text-xs text-muted">Sampling Rate: 1 Hz</span>
          </div>

          <div className="min-h-[350px] flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dataPoints}>
                <CartesianGrid strokeDasharray="3 3" stroke={CHART_GRID} />
                <XAxis dataKey="time" stroke={CHART_AXIS} fontSize={11} />
                <YAxis stroke={CHART_AXIS} fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: CHART_OVERLAY,
                    borderColor: CHART_GRID,
                    borderRadius: '6px',
                    fontSize: '12px',
                    color: '#E9EAF5',
                  }}
                  labelStyle={{ color: CHART_AXIS }}
                  itemStyle={{ color: '#E9EAF5' }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', color: CHART_AXIS }} />
                <Line type="monotone" dataKey="MotorSpeedRPM" stroke={SERIES_COLORS.speed} strokeWidth={2} dot={false} name="Motor Speed (RPM)" />
                <Line type="monotone" dataKey="InverterTemp" stroke={SERIES_COLORS.temp} strokeWidth={2} dot={false} name="Inverter Temp (°C)" />
                <Line type="monotone" dataKey="PackVoltage" stroke={SERIES_COLORS.voltage} strokeWidth={2} dot={false} name="Pack Voltage (V)" />
                <Line type="monotone" dataKey="TorqueCommand" stroke={SERIES_COLORS.torque} strokeWidth={2} dot={false} name="Torque (Nm)" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>
    </div>
  );
};
