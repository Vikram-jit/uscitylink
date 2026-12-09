'use client';

import * as React from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Collapse,
  GlobalStyles,
  IconButton,
  LinearProgress,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { Close, Download, PictureAsPdf, TableChart } from '@mui/icons-material';
import type { ApexOptions } from 'apexcharts';

import { Chart } from '@/components/core/chart';
import { useGetDriverChatReportQuery } from '@/redux/ReportApiSlice';
import type { DriverChatReport as Report, DriverChatStaff, ReportGranularity, StaffShift } from '@/redux/ReportApiSlice';

// ---- Dates (Pacific, like the report) -----------------------------------------------------------

const TZ = 'America/Los_Angeles';
function pacificToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function shiftDate(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function firstOfMonth(ymd: string, monthsBack = 0): string {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 - monthsBack, 1)).toISOString().slice(0, 10);
}
function lastOfMonth(firstYmd: string): string {
  const [y, m] = firstYmd.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
function longDate(ymd: string): string {
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

// ---- Formatting ---------------------------------------------------------------------------------

function duration(seconds: number | null): string {
  if (seconds === null) return '—';
  if (seconds < 60) return `${seconds}s`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}
const num = (n: number) => n.toLocaleString('en-US');
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');
function hourLabel(h: number): string {
  const hh = h % 12 || 12;
  return `${hh}${h < 12 ? 'a' : 'p'}`;
}
function clock(minute: number): string {
  const h = Math.floor(minute / 60) % 24;
  const m = minute % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
const shiftText = (s: StaffShift | null) => (s ? `${clock(s.startMinute)} – ${clock(s.endMinute)}` : 'No shift on file');
function initials(name: string): string {
  return name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function exportCsv(data: Report) {
  const header = ['Staff', 'Email', 'Shift (Pacific)', 'Channels', 'Drivers replied to', 'Replies', 'In shift', 'Outside shift', 'No shift on file', 'Median first response'];
  const rows = data.staff.map((t) => [
    t.name,
    t.email,
    t.shift ? `${t.shift.start}-${t.shift.end}` : '',
    t.channels.map((c) => c.name).join('; '),
    t.drivers,
    t.replies,
    t.inShift,
    t.outsideShift,
    t.noShift,
    duration(t.medianResponseSec),
  ]);
  const csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  const who = data.staffMember ? `-${data.staffMember.name.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}` : '';
  a.download = `driver-chat-performance${who}-${data.from}-to-${data.to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ---- Building blocks ----------------------------------------------------------------------------

function Kpi({ label, value, hint, color }: { label: string; value: React.ReactNode; hint?: React.ReactNode; color?: string }) {
  return (
    <Card variant="outlined" sx={{ height: '100%', breakInside: 'avoid' }}>
      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
        <Typography variant="overline" color="text.secondary" sx={{ lineHeight: 1.4 }}>
          {label}
        </Typography>
        <Typography variant="h5" sx={{ fontWeight: 700, color }}>
          {value}
        </Typography>
        {hint ? (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>
            {hint}
          </Typography>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Panel({ title, subtitle, action, children }: { title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card variant="outlined" sx={{ breakInside: 'avoid' }}>
      <CardContent>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ justifyContent: 'space-between', alignItems: { sm: 'flex-start' }, mb: 1.5 }}>
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {title}
            </Typography>
            {subtitle ? (
              <Typography variant="body2" color="text.secondary">
                {subtitle}
              </Typography>
            ) : null}
          </Box>
          {action}
        </Stack>
        {children}
      </CardContent>
    </Card>
  );
}

function TableToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <Tooltip title={on ? 'Show chart' : 'Show as table'}>
      <IconButton size="small" onClick={onToggle} className="no-print" aria-pressed={on} color={on ? 'primary' : 'default'}>
        <TableChart fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}

function MiniTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <Box sx={{ maxHeight: 360, overflow: 'auto' }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            {head.map((h, i) => (
              <TableCell key={h} align={i ? 'right' : 'left'}>
                {h}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r, ri) => (
            <TableRow key={ri}>
              {r.map((c, i) => (
                <TableCell key={i} align={i ? 'right' : 'left'} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {typeof c === 'number' ? num(c) : c}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}

// A4 landscape with 10mm margins is ~1047 CSS px; the print style adds 16px padding each side.
const PRINT_WIDTH = 1015;
// The channel column only fits next to the sidebar on wide screens; the detail panel lists channels anyway.
const wideOnly = { display: 'none', '@media (min-width: 1600px)': { display: 'table-cell' } } as const;

function useColors() {
  const theme = useTheme();
  return {
    messages: theme.palette.primary.main,
    replies: theme.palette.success.main,
    outside: theme.palette.warning.main,
    none: theme.palette.grey[400],
    base: (extra: ApexOptions = {}): ApexOptions => ({
      chart: { background: 'transparent', toolbar: { show: false }, zoom: { enabled: false }, fontFamily: 'inherit', animations: { enabled: false } },
      grid: { borderColor: theme.palette.divider, strokeDashArray: 2 },
      dataLabels: { enabled: false },
      legend: { show: true, position: 'top', horizontalAlign: 'right', labels: { colors: theme.palette.text.secondary } },
      xaxis: { labels: { style: { colors: theme.palette.text.secondary } }, axisBorder: { show: false }, axisTicks: { show: false } },
      yaxis: { labels: { style: { colors: theme.palette.text.secondary }, formatter: (v: number | string) => (typeof v === 'number' ? num(Math.round(v)) : String(v)) } },
      tooltip: { theme: theme.palette.mode },
      ...extra,
    }),
  };
}

function VolumeChart({ data, height = 280, arrivedName = 'Driver messages' }: { data: { label: string; driverMessages: number; replies: number }[]; height?: number; arrivedName?: string }) {
  const c = useColors();
  const options = c.base({
    colors: [c.messages, c.replies],
    stroke: { curve: 'smooth', width: 2 },
    fill: { type: 'gradient', gradient: { opacityFrom: 0.25, opacityTo: 0 } },
    markers: { size: data.length <= 31 ? 3 : 0, strokeWidth: 0 },
    xaxis: { ...c.base().xaxis, categories: data.map((d) => d.label), tickAmount: Math.min(height < 250 ? 6 : 12, data.length), labels: { ...c.base().xaxis?.labels, rotate: 0, hideOverlappingLabels: true } },
  });
  return (
    <Chart
      type="area"
      height={height}
      width="100%"
      options={options}
      series={[
        { name: arrivedName, data: data.map((d) => d.driverMessages) },
        { name: 'Staff replies', data: data.map((d) => d.replies) },
      ]}
    />
  );
}

function HoursChart({ data, showMessages, height = 260 }: { data: { hour: number; driverMessages?: number; replies: number; inShift: number }[]; showMessages: boolean; height?: number }) {
  const c = useColors();
  const series = [
    ...(showMessages ? [{ name: 'Driver messages', data: data.map((d) => d.driverMessages ?? 0) }] : []),
    { name: 'Replies in shift', data: data.map((d) => d.inShift) },
    { name: 'Replies outside shift', data: data.map((d) => d.replies - d.inShift) },
  ];
  const options = c.base({
    colors: [...(showMessages ? [c.messages] : []), c.replies, c.outside],
    plotOptions: { bar: { columnWidth: '70%', borderRadius: 2 } },
    xaxis: { ...c.base().xaxis, categories: data.map((d) => hourLabel(d.hour)), labels: { ...c.base().xaxis?.labels, rotate: 0, hideOverlappingLabels: true } },
  });
  return <Chart type="bar" height={height} width="100%" options={options} series={series} />;
}

function ShiftSplit({ t }: { t: Pick<DriverChatStaff, 'inShift' | 'outsideShift' | 'noShift' | 'replies'> }) {
  const c = useColors();
  if (!t.replies) return <Typography variant="caption" color="text.secondary">—</Typography>;
  const part = (n: number, color: string) => (n ? <Box sx={{ width: `${(n / t.replies) * 100}%`, bgcolor: color }} /> : null);
  return (
    <Box sx={{ display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', bgcolor: 'action.hover' }}>
      {part(t.inShift, c.replies)}
      {part(t.outsideShift, c.outside)}
      {part(t.noShift, c.none)}
    </Box>
  );
}

function Sparkline({ data }: { data: { replies: number }[] }) {
  const c = useColors();
  return (
    <Chart
      type="line"
      height={32}
      width={110}
      options={{ chart: { sparkline: { enabled: true }, animations: { enabled: false } }, stroke: { width: 1.5, curve: 'smooth' }, colors: [c.replies], tooltip: { enabled: false } }}
      series={[{ name: 'Replies', data: data.map((d) => d.replies) }]}
    />
  );
}

function StaffDetail({ t, onClose }: { t: DriverChatStaff; onClose: () => void }) {
  const c = useColors();
  return (
    <Box sx={{ p: 2, borderLeft: 3, borderColor: 'primary.main', bgcolor: (th) => alpha(th.palette.primary.main, 0.04) }}>
      <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'flex-start', mb: 2 }}>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
          <Avatar sx={{ bgcolor: (th) => alpha(th.palette.primary.main, 0.12), color: 'primary.main', fontWeight: 600 }}>{initials(t.name)}</Avatar>
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {t.name}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {t.email} · {shiftText(t.shift)}
              {t.shift && !t.shift.dispatchActive ? ' (inactive in dispatch)' : ''}
            </Typography>
          </Box>
        </Stack>
        <Button size="small" startIcon={<Close />} onClick={onClose} className="no-print">
          Close
        </Button>
      </Stack>

      <Box className="print-cols-5" sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(5, 1fr)' }, mb: 2 }}>
        <Kpi label="Drivers helped" value={num(t.drivers)} />
        <Kpi label="Replies" value={num(t.replies)} />
        <Kpi label="In shift" value={t.shift ? pct(t.inShift, t.inShift + t.outsideShift) : '—'} hint={t.shift ? `${num(t.inShift)} replies` : 'no shift on file'} />
        <Kpi label="Outside shift" value={t.shift ? num(t.outsideShift) : '—'} />
        <Kpi label="Median first response" value={duration(t.medianResponseSec)} />
      </Box>

      <Box className="print-cols-2" sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' } }}>
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
            Driver messages vs their replies
          </Typography>
          <VolumeChart data={t.series} height={220} />
        </Box>
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
            Replies by hour {t.shift ? <Typography component="span" variant="caption" color="text.secondary">· shift {shiftText(t.shift)}</Typography> : null}
          </Typography>
          <HoursChart data={t.hours} showMessages={false} height={220} />
        </Box>
      </Box>

      <Box className="print-cols-2" sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, mt: 2 }}>
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            Channels
          </Typography>
          {t.channels.length ? (
            <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.75 }}>
              {t.channels.map((ch) => (
                <Chip key={ch.id} size="small" variant="outlined" label={ch.name} />
              ))}
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              No replies in any channel in this range.
            </Typography>
          )}
        </Box>
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            Reply types
          </Typography>
          {t.replyTypes.length ? (
            <Stack spacing={1}>
              {t.replyTypes.map((r) => (
                <Stack key={r.type} direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
                  <Typography variant="body2" color="text.secondary" sx={{ width: 110 }}>
                    {r.label}
                  </Typography>
                  <LinearProgress
                    variant="determinate"
                    value={(r.replies / t.replies) * 100}
                    sx={{ flex: 1, height: 8, borderRadius: 4, '& .MuiLinearProgress-bar': { bgcolor: c.replies } }}
                  />
                  <Typography variant="body2" sx={{ width: 48, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    {num(r.replies)}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              No replies in this range.
            </Typography>
          )}
        </Box>
      </Box>
    </Box>
  );
}

// ---- The report ---------------------------------------------------------------------------------

type Preset = '7d' | '30d' | '90d' | 'month' | 'lastMonth' | 'custom';
type Sort = 'replies' | 'drivers' | 'outside' | 'response' | 'name';

export function DriverChatReport(): React.JSX.Element {
  const c = useColors();
  const today = React.useState(pacificToday)[0];
  const [preset, setPreset] = React.useState<Preset>('30d');
  const [customFrom, setCustomFrom] = React.useState(() => shiftDate(today, -29));
  const [customTo, setCustomTo] = React.useState(today);
  const [granularity, setGranularity] = React.useState<ReportGranularity>('day');
  const [personId, setPersonId] = React.useState('all');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [sort, setSort] = React.useState<Sort>('replies');
  // "PDF report": lay the report out at paper width first so the charts redraw to fit, then print.
  const [printing, setPrinting] = React.useState(false);
  React.useEffect(() => {
    if (!printing) return undefined;
    const done = (): void => { setPrinting(false); };
    window.addEventListener('afterprint', done);
    const timer = window.setTimeout(() => { window.print(); }, 800);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', done);
    };
  }, [printing]);
  const [volumeTable, setVolumeTable] = React.useState(false);
  const [hoursTable, setHoursTable] = React.useState(false);
  const [channelTable, setChannelTable] = React.useState(false);

  const [from, to] = React.useMemo<[string, string]>(() => {
    switch (preset) {
      case '7d':
        return [shiftDate(today, -6), today];
      case '30d':
        return [shiftDate(today, -29), today];
      case '90d':
        return [shiftDate(today, -89), today];
      case 'month':
        return [firstOfMonth(today), today];
      case 'lastMonth': {
        const f = firstOfMonth(today, 1);
        return [f, lastOfMonth(f)];
      }
      default:
        return [customFrom, customTo];
    }
  }, [preset, today, customFrom, customTo]);

  const { data: res, isLoading, isFetching, error } = useGetDriverChatReportQuery(
    { from, to, granularity, userId: personId === 'all' ? undefined : personId },
    { skip: !from || !to || from > to }
  );
  const data = res?.data;

  // Keep the staff list from the whole-team view so it doesn't shrink while one person is picked
  const [people, setPeople] = React.useState<{ id: string; name: string; email: string }[]>([]);
  if (data?.people && data.people.length > people.length) setPeople(data.people);

  const staff = React.useMemo(() => {
    const list = [...(data?.staff ?? [])];
    const by: Record<Sort, (a: DriverChatStaff, b: DriverChatStaff) => number> = {
      replies: (a, b) => b.replies - a.replies || b.drivers - a.drivers,
      drivers: (a, b) => b.drivers - a.drivers,
      outside: (a, b) => b.outsideShift - a.outsideShift,
      response: (a, b) => (a.medianResponseSec ?? Infinity) - (b.medianResponseSec ?? Infinity),
      name: (a, b) => a.name.localeCompare(b.name),
    };
    return list.sort(by[sort]);
  }, [data, sort]);

  // With one staff member picked, their detail is always open
  const selected = data?.staff.find((s) => s.id === (data.staffMember?.id ?? selectedId)) ?? null;
  const t = data?.totals;
  const typeCount = (type: string) => t?.byType.find((x) => x.type === type)?.replies ?? 0;
  const errorMessage = error ? ((error as { data?: { message?: string } }).data?.message ?? "Couldn't load the driver chat report.") : null;

  const repliers = staff.filter((s) => s.replies > 0).slice(0, 12);
  const repliersOptions = c.base({
    chart: { ...c.base().chart, stacked: true },
    colors: [c.replies, c.outside, c.none],
    plotOptions: { bar: { horizontal: true, barHeight: '65%', borderRadius: 2 } },
    xaxis: { ...c.base().xaxis, categories: repliers.map((s) => (s.name.length > 20 ? `${s.name.slice(0, 19)}…` : s.name)) },
  });
  const channels = [...(data?.channels ?? [])].sort((a, b) => b.driverMessages - a.driverMessages);
  const channelOptions = c.base({
    colors: [c.messages, c.replies],
    plotOptions: { bar: { horizontal: true, barHeight: '60%', borderRadius: 2 } },
    xaxis: { ...c.base().xaxis, categories: channels.map((ch) => ch.name) },
  });

  return (
    <Stack spacing={2.5} id="driver-chat-report" className={printing ? 'printing' : undefined} sx={printing ? { width: PRINT_WIDTH, boxSizing: 'content-box' } : undefined}>
      {/* "PDF report" prints only the report (browser → Save as PDF), always light */}
      <GlobalStyles
        styles={{
          '@media print': {
            'body *': { visibility: 'hidden' },
            '#driver-chat-report, #driver-chat-report *': { visibility: 'visible' },
            '#driver-chat-report': { position: 'absolute', left: 0, top: 0, width: '100% !important', padding: 16, boxSizing: 'border-box' },
            '#driver-chat-report .MuiCard-root, #driver-chat-report tr': { breakInside: 'avoid' },
            '#driver-chat-report .no-print': { display: 'none !important' },
            '@page': { size: 'A4 landscape', margin: '10mm' },
          },
          '#driver-chat-report.printing .print-cols-2': { gridTemplateColumns: '1fr 1fr !important' },
          '#driver-chat-report.printing .print-cols-5': { gridTemplateColumns: 'repeat(5, 1fr) !important' },
          '#driver-chat-report.printing .MuiTable-root': { minWidth: '0 !important' },
        }}
      />

      {/* Header + actions */}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ justifyContent: 'space-between', alignItems: { md: 'flex-end' } }}>
        <Box>
          <Typography variant="h4">Driver chat performance</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Messages drivers send in the chat app, the replies staff send, how fast, and whether staff reply during their shift.
            {data ? ` ${longDate(data.from)} – ${longDate(data.to)} · Pacific time` : ''}
          </Typography>
          {data?.staffMember ? (
            <Chip sx={{ mt: 1 }} color="primary" variant="outlined" label={`Showing only ${data.staffMember.name}`} onDelete={() => { setPersonId('all'); }} />
          ) : null}
        </Box>
        <Stack direction="row" spacing={1} className="no-print">
          <Button variant="outlined" startIcon={<Download />} onClick={() => {
              if (data) exportCsv(data);
            }} disabled={!data?.staff.length}>
            Export CSV
          </Button>
          <Button variant="contained" startIcon={<PictureAsPdf />} onClick={() => { setPrinting(true); }} disabled={!data || isFetching || printing}>
            PDF report
          </Button>
        </Stack>
      </Stack>

      {/* Filters */}
      <Stack direction="row" className="no-print" sx={{ flexWrap: 'wrap', gap: 1.5, alignItems: 'center' }}>
        <ToggleButtonGroup size="small" exclusive value={preset} onChange={(_, v: Preset | null) => {
            if (v) setPreset(v);
          }} aria-label="Date range">
          <ToggleButton value="7d">7 days</ToggleButton>
          <ToggleButton value="30d">30 days</ToggleButton>
          <ToggleButton value="90d">90 days</ToggleButton>
          <ToggleButton value="month">This month</ToggleButton>
          <ToggleButton value="lastMonth">Last month</ToggleButton>
          <ToggleButton value="custom">Custom</ToggleButton>
        </ToggleButtonGroup>
        {preset === 'custom' ? (
          <>
            <TextField size="small" type="date" label="From" value={customFrom} onChange={(e) => { setCustomFrom(e.target.value); }} inputProps={{ max: customTo }} InputLabelProps={{ shrink: true }} />
            <TextField size="small" type="date" label="To" value={customTo} onChange={(e) => { setCustomTo(e.target.value); }} inputProps={{ min: customFrom, max: today }} InputLabelProps={{ shrink: true }} />
          </>
        ) : null}
        <ToggleButtonGroup size="small" exclusive value={granularity} onChange={(_, v: ReportGranularity | null) => {
            if (v) setGranularity(v);
          }} aria-label="Group by">
          <ToggleButton value="day">Daily</ToggleButton>
          <ToggleButton value="week">Weekly</ToggleButton>
          <ToggleButton value="month">Monthly</ToggleButton>
        </ToggleButtonGroup>
        <TextField
          select
          size="small"
          label="Staff"
          value={personId}
          onChange={(e) => {
            setPersonId(e.target.value);
            setSelectedId(null);
          }}
          sx={{ minWidth: 220 }}
        >
          <MenuItem value="all">All staff</MenuItem>
          {[...people]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((p) => (
              <MenuItem key={p.id} value={p.id}>
                {p.name}
              </MenuItem>
            ))}
        </TextField>
        {isFetching && data ? <CircularProgress size={18} /> : null}
      </Stack>

      {errorMessage ? <Alert severity="error">{errorMessage}</Alert> : null}
      {data?.yard.error ? <Alert severity="warning">{data.yard.error} Replies are shown without the in-shift / outside-shift split.</Alert> : null}
      {data && !data.yard.error && data.yard.matched === 0 ? (
        <Alert severity="info">No staff emails matched a dispatcher in the yard-management system, so no shifts are known yet. Replies show as “no shift on file”.</Alert>
      ) : null}

      {isLoading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 12 }}>
          <CircularProgress />
        </Box>
      ) : null}

      {data && t ? (
        <>
          {/* KPIs */}
          <Box className="print-cols-5" sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)', xl: 'repeat(5, 1fr)' } }}>
            <Kpi label="Driver messages" value={num(t.driverMessages)} hint={`${num(t.drivers)} drivers`} color={c.messages} />
            <Kpi
              label="Staff replies"
              value={num(t.replies)}
              hint={`${num(typeCount('default'))} direct · ${num(typeCount('truck_group'))} truck groups · ${num(typeCount('group'))} groups`}
              color={c.replies}
            />
            <Kpi label="Replied in shift" value={pct(t.inShift, t.inShift + t.outsideShift)} hint={`${num(t.inShift)} of ${num(t.inShift + t.outsideShift)} with a known shift`} />
            <Kpi label="Replied outside shift" value={num(t.outsideShift)} hint={t.noShift ? `${num(t.noShift)} more with no shift on file` : 'before or after hours'} color={c.outside} />
            <Kpi label="Median first response" value={duration(t.medianResponseSec)} hint="driver message → first staff reply" />
          </Box>
          {t.waiting !== null ? (
            <Typography variant="body2" color="text.secondary">
              <b>{num(t.waiting)}</b> driver{t.waiting === 1 ? ' is' : 's are'} waiting: their latest direct message at the end of this period had no staff reply yet.
            </Typography>
          ) : null}

          {/* Volume over time */}
          <Panel
            title="Driver messages vs staff replies"
            subtitle={`${granularity === 'day' ? 'Per day' : granularity === 'week' ? 'Per week (Mon–Sun)' : 'Per month'} · ${data.series[0]?.label ?? ''} – ${data.series[data.series.length - 1]?.label ?? ''}`}
            action={<TableToggle on={volumeTable} onToggle={() => { setVolumeTable((v) => !v); }} />}
          >
            {volumeTable ? (
              <MiniTable head={['Period', 'Driver messages', 'Staff replies']} rows={data.series.map((s) => [s.label, s.driverMessages, s.replies])} />
            ) : (
              <VolumeChart data={data.series} />
            )}
          </Panel>

          <Box className="print-cols-2" sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', xl: '1fr 1fr' } }}>
            <Panel title="Replies by staff member" subtitle="Split by whether the reply was sent during the staff member's shift">
              {repliers.length ? (
                <Chart
                  type="bar"
                  width="100%"
                  height={Math.max(180, repliers.length * 34 + 60)}
                  options={repliersOptions}
                  series={[
                    { name: 'In shift', data: repliers.map((s) => s.inShift) },
                    { name: 'Outside shift', data: repliers.map((s) => s.outsideShift) },
                    { name: 'No shift on file', data: repliers.map((s) => s.noShift) },
                  ]}
                />
              ) : (
                <Typography color="text.secondary" sx={{ py: 6, textAlign: 'center' }}>
                  No replies in this range.
                </Typography>
              )}
            </Panel>
            <Panel title="When drivers write and staff reply" subtitle="Hour of day, Pacific time" action={<TableToggle on={hoursTable} onToggle={() => { setHoursTable((v) => !v); }} />}>
              {hoursTable ? (
                <MiniTable
                  head={['Hour', 'Driver messages', 'Replies', 'In shift', 'Outside shift']}
                  rows={data.hours.map((h) => [`${hourLabel(h.hour)} – ${hourLabel((h.hour + 1) % 24)}`, h.driverMessages, h.replies, h.inShift, h.replies - h.inShift])}
                />
              ) : (
                <HoursChart data={data.hours} showMessages />
              )}
            </Panel>
          </Box>

          {/* Channels */}
          <Panel
            title="Chat channels"
            subtitle="Driver messages and staff replies per channel, with how many staff replied there"
            action={<TableToggle on={channelTable} onToggle={() => { setChannelTable((v) => !v); }} />}
          >
            {channelTable || !channels.length ? (
              <MiniTable head={['Channel', 'Staff', 'Driver messages', 'Staff replies']} rows={channels.map((ch) => [ch.name, ch.staff, ch.driverMessages, ch.replies])} />
            ) : (
              <Chart
                type="bar"
                width="100%"
                height={Math.max(160, channels.length * 48 + 60)}
                options={channelOptions}
                series={[
                  { name: 'Driver messages', data: channels.map((ch) => ch.driverMessages) },
                  { name: 'Staff replies', data: channels.map((ch) => ch.replies) },
                ]}
              />
            )}
          </Panel>

          {/* Staff table */}
          <Panel
            title="Staff"
            subtitle="Click a staff member for their own charts. Shifts come from the yard-management dispatch records, matched by email."
            action={
              <TextField select size="small" label="Sort by" value={sort} onChange={(e) => { setSort(e.target.value as Sort); }} sx={{ minWidth: 180 }} className="no-print">
                <MenuItem value="replies">Most replies</MenuItem>
                <MenuItem value="drivers">Most drivers</MenuItem>
                <MenuItem value="outside">Most outside shift</MenuItem>
                <MenuItem value="response">Fastest response</MenuItem>
                <MenuItem value="name">Name</MenuItem>
              </TextField>
            }
          >
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" sx={{ minWidth: 860 }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Staff</TableCell>
                    <TableCell>Shift (Pacific)</TableCell>
                    <TableCell sx={wideOnly}>Channels</TableCell>
                    <TableCell align="right">Drivers</TableCell>
                    <TableCell align="right">Replies</TableCell>
                    <TableCell sx={{ width: 170 }}>In / outside shift</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Median reply</TableCell>
                    <TableCell className="no-print">Replies trend</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {staff.map((s) => {
                    const open = selected?.id === s.id;
                    return (
                      <React.Fragment key={s.id}>
                        <TableRow
                          hover
                          tabIndex={0}
                          selected={open}
                          onClick={() => { setSelectedId(selectedId === s.id ? null : s.id); }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedId(selectedId === s.id ? null : s.id);
                            }
                          }}
                          sx={{ cursor: 'pointer', '& > td': { borderBottom: open ? 'none' : undefined } }}
                        >
                          <TableCell>
                            <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
                              <Avatar sx={{ width: 30, height: 30, fontSize: 12, fontWeight: 600, bgcolor: (th) => alpha(th.palette.primary.main, 0.12), color: 'primary.main' }}>
                                {initials(s.name)}
                              </Avatar>
                              <Box sx={{ minWidth: 0 }}>
                                <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                                  {s.name}
                                  {!s.isActive ? (
                                    <Typography component="span" variant="caption" color="text.secondary">
                                      {' '}
                                      (deactivated)
                                    </Typography>
                                  ) : null}
                                </Typography>
                                <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                                  {s.email}
                                </Typography>
                              </Box>
                            </Stack>
                          </TableCell>
                          <TableCell>
                            {s.shift ? <Chip size="small" label={shiftText(s.shift)} /> : <Typography variant="caption" color="text.secondary">No shift on file</Typography>}
                          </TableCell>
                          <TableCell sx={wideOnly}>
                            {s.channels.length ? (
                              <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 0.5, maxWidth: 240 }}>
                                {s.channels.slice(0, 3).map((ch) => (
                                  <Chip key={ch.id} size="small" variant="outlined" label={ch.name} />
                                ))}
                                {s.channels.length > 3 ? <Chip size="small" label={`+${s.channels.length - 3}`} /> : null}
                              </Stack>
                            ) : (
                              <Typography variant="caption" color="text.secondary">
                                No replies
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                            {num(s.drivers)}
                          </TableCell>
                          <TableCell align="right" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                            {num(s.replies)}
                          </TableCell>
                          <TableCell>
                            <ShiftSplit t={s} />
                            <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                              {s.shift ? `${s.inShift} in · ${s.outsideShift} outside` : s.replies ? `${s.noShift} no shift` : '—'}
                            </Typography>
                          </TableCell>
                          <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            {duration(s.medianResponseSec)}
                          </TableCell>
                          <TableCell className="no-print">
                            <Sparkline data={s.series} />
                          </TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell colSpan={8} sx={{ p: 0, borderBottom: open ? undefined : 'none' }}>
                            <Collapse in={open} unmountOnExit>
                              {selected ? <StaffDetail t={selected} onClose={() => { data.staffMember ? setPersonId('all') : setSelectedId(null); }} /> : null}
                            </Collapse>
                          </TableCell>
                        </TableRow>
                      </React.Fragment>
                    );
                  })}
                  {!staff.length ? (
                    <TableRow>
                      <TableCell colSpan={8} align="center" sx={{ py: 6, color: 'text.secondary' }}>
                        No staff yet.
                      </TableCell>
                    </TableRow>
                  ) : null}
                </TableBody>
              </Table>
            </Box>
          </Panel>

          <Typography variant="caption" color="text.secondary">
            Driver messages are what drivers send in the chat app; staff replies include direct chats, truck groups and groups. Automated, broadcast, call and private staff-to-staff messages aren&apos;t
            counted. A staff member&apos;s &ldquo;drivers&rdquo; is how many drivers they replied to directly. Response time is from a driver&apos;s latest direct message to the first staff reply.
          </Typography>
        </>
      ) : null}
    </Stack>
  );
}
