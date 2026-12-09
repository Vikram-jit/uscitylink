import { apiSlice } from './apiSlice';

// Admin → Reports → Driver chat performance (GET /reports/driver-chat, admin only)

export type ReportGranularity = 'day' | 'week' | 'month';

export interface StaffShift {
  start: string;
  end: string;
  startMinute: number;
  endMinute: number;
  dispatchActive: boolean;
}

export interface DriverChatStaff {
  id: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  shift: StaffShift | null;
  channels: { id: string; name: string }[];
  drivers: number; // drivers they replied to directly
  replies: number;
  inShift: number;
  outsideShift: number;
  noShift: number;
  medianResponseSec: number | null;
  series: { key: string; label: string; driverMessages: number; replies: number }[];
  hours: { hour: number; replies: number; inShift: number }[];
  replyTypes: { type: string; label: string; replies: number }[];
}

export interface DriverChatReport {
  timezone: string;
  from: string;
  to: string;
  granularity: ReportGranularity;
  staffMember: { id: string; name: string; email: string } | null;
  people: { id: string; name: string; email: string }[];
  totals: {
    driverMessages: number;
    drivers: number;
    replies: number;
    byType: { type: string; label: string; replies: number }[];
    inShift: number;
    outsideShift: number;
    noShift: number;
    medianResponseSec: number | null;
    staffReplying: number;
    waiting: number | null;
  };
  series: { key: string; label: string; driverMessages: number; replies: number }[];
  hours: { hour: number; driverMessages: number; replies: number; inShift: number }[];
  channels: { id: string; name: string; driverMessages: number; replies: number; staff: number }[];
  staff: DriverChatStaff[];
  yard: { error: string | null; matched: number };
}

export interface DriverChatReportArgs {
  from: string;
  to: string;
  granularity: ReportGranularity;
  userId?: string;
}

export const ReportApiSlice = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getDriverChatReport: builder.query<{ status: boolean; message: string; data: DriverChatReport }, DriverChatReportArgs>({
      query: ({ from, to, granularity, userId }) => ({
        url: 'reports/driver-chat',
        params: { from, to, granularity, ...(userId ? { userId } : {}) },
      }),
      keepUnusedDataFor: 120,
    }),
  }),
});

export const { useGetDriverChatReportQuery } = ReportApiSlice;
