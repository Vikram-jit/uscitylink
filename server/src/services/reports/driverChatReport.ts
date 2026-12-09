// Reports → Driver chat performance: per staff member, how many drivers they answered, how many replies
// they sent (direct chats, truck groups, groups), how fast they answered a driver's direct message, and
// whether each reply was sent during their shift.
//
// Shifts come from the yard-management system (yard_management.dispatches on the secondary connection),
// matched to staff by email. From dispatches only email, name, starting_time, leaving_time, status and
// deleted_at are read — never the password, SSN, salary or document columns that table also holds.
// From messages only direction/type/sender/driver/channel/time are read — never the text.
//
// messages.messageDirection: "R" = driver → staff, "S" = staff → driver (senderId = the staff profile,
// userProfileId = the driver). Not counted: private staff-to-staff chats, automated, broadcast and call
// messages.

import { QueryTypes } from "sequelize";
import { primarySequelize, secondarySequelize } from "../../sequelize";

export const TIMEZONE = process.env.REPORT_TIMEZONE || "America/Los_Angeles";
const MAX_DAYS = 400;
/** A reply only counts toward response time when it comes within this long of the driver's message. */
const MAX_RESPONSE_SEC = 30 * 86_400;

export class ReportError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

// ---- Time zone helpers ----------------------------------------------------------------------

export interface Local {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  hourCycle: "h23",
});

export function local(at: Date): Local {
  const parts = fmt.formatToParts(at);
  const get = (t: string) => +(parts.find((p) => p.type === t)?.value ?? "0");
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") % 24, minute: get("minute") };
}

// UTC instant of local midnight on a calendar date (DST-safe: re-checks the offset).
export function localMidnightUtc(year: number, month: number, day: number): Date {
  const target = Date.UTC(year, month - 1, day);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const l = local(new Date(guess));
    guess += target - Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute);
  }
  return new Date(guess);
}

const pad = (n: number) => String(n).padStart(2, "0");
const dateKey = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

function parseDate(s: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || "");
  if (!m) throw new ReportError(400, "Dates must look like 2026-12-01.");
  return { year: +m[1], month: +m[2], day: +m[3] };
}

function addDays(d: { year: number; month: number; day: number }, n: number) {
  const t = new Date(Date.UTC(d.year, d.month - 1, d.day + n));
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}

export type Granularity = "day" | "week" | "month";

export function bucketOf(l: { year: number; month: number; day: number }, g: Granularity): string {
  if (g === "month") return `${l.year}-${pad(l.month)}`;
  if (g === "week") {
    // Weeks start on Monday.
    const wd = new Date(Date.UTC(l.year, l.month - 1, l.day)).getUTCDay();
    const monday = addDays(l, -((wd + 6) % 7));
    return dateKey(monday.year, monday.month, monday.day);
  }
  return dateKey(l.year, l.month, l.day);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function bucketLabel(key: string, g: Granularity): string {
  const [y, m, d] = key.split("-").map(Number);
  if (g === "month") return `${MONTHS[m - 1]} ${y}`;
  if (g === "week") return `Week of ${MONTHS[m - 1]} ${d}`;
  return `${MONTHS[m - 1]} ${d}`;
}

export function reportRange(q: { from: string; to: string; granularity: Granularity }) {
  const fromD = parseDate(q.from);
  const toD = parseDate(q.to);
  const start = localMidnightUtc(fromD.year, fromD.month, fromD.day);
  const endDay = addDays(toD, 1);
  const end = localMidnightUtc(endDay.year, endDay.month, endDay.day);
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  if (days < 1) throw new ReportError(400, "The end date must be on or after the start date.");
  if (days > MAX_DAYS) throw new ReportError(400, `Pick a range of at most ${MAX_DAYS} days.`);
  const bucketKeys: string[] = [];
  for (let d = fromD; ; d = addDays(d, 1)) {
    const k = bucketOf(d, q.granularity);
    if (bucketKeys[bucketKeys.length - 1] !== k) bucketKeys.push(k);
    if (d.year === toD.year && d.month === toD.month && d.day === toD.day) break;
  }
  return { start, end, bucketKeys, bucketIndex: new Map(bucketKeys.map((k, i) => [k, i])) };
}

// ---- Shifts ---------------------------------------------------------------------------------

export function minutesOf(hhmm: string | null): number | null {
  const m = hhmm ? /^(\d{1,2}):(\d{2})/.exec(String(hhmm).trim()) : null;
  if (!m) return null;
  const h = +m[1];
  const min = +m[2];
  return h < 24 && min < 60 ? h * 60 + min : null;
}

// Inside [start, end) — an overnight shift (end before start) wraps past midnight.
export function inShift(minuteOfDay: number, start: number, end: number): boolean {
  if (start === end) return true;
  return start < end ? minuteOfDay >= start && minuteOfDay < end : minuteOfDay >= start || minuteOfDay < end;
}

interface Dispatch {
  email: string;
  name: string | null;
  starting_time: string | null;
  leaving_time: string | null;
  status: string | number | null;
}

async function dispatchesFor(emails: string[]): Promise<{ rows: Map<string, Dispatch>; error: string | null }> {
  if (!emails.length) return { rows: new Map(), error: null };
  try {
    const rows = await secondarySequelize.query<Dispatch>(
      `SELECT LOWER(TRIM(email)) AS email, name, starting_time, leaving_time, status
       FROM dispatches WHERE deleted_at IS NULL AND LOWER(TRIM(email)) IN (:emails)`,
      { replacements: { emails }, type: QueryTypes.SELECT, logging: false },
    );
    return { rows: new Map(rows.map((r) => [r.email, r])), error: null };
  } catch (err) {
    console.error("[reports] reading dispatches failed", err);
    return { rows: new Map(), error: "Couldn't read shifts from the yard-management system." };
  }
}

export const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
};

// ---- Response times -------------------------------------------------------------------------

export interface ChatRow {
  d: string; // "R" | "S"
  type: string | null;
  senderId: string | null;
  driverId: string;
  channelId: string | null;
  at: Date;
}

/**
 * Response times, from one pass over messages in time order (R before S on the same timestamp).
 * For each driver, the latest direct message not yet answered waits for a reply; the FIRST direct reply
 * from staff after it answers it (later replies don't count again). A reply inside [start, end) within
 * 30 days of the message records the gap for the staff member who sent it. Group and truck-group
 * messages never answer a direct chat. Also returns how many drivers are still waiting at the end.
 */
export function chatResponseTimes(rows: ChatRow[], start: Date, end: Date, isStaff: (id: string) => boolean) {
  const waitingSince = new Map<string, Date>();
  const byStaff = new Map<string, number[]>();
  for (const r of rows) {
    if (r.type !== "default") continue;
    if (r.d === "R") {
      waitingSince.set(r.driverId, r.at);
      continue;
    }
    if (r.d !== "S" || !r.senderId || !isStaff(r.senderId)) continue;
    const since = waitingSince.get(r.driverId);
    if (!since) continue;
    waitingSince.delete(r.driverId);
    if (r.at < start || r.at >= end) continue;
    const secs = Math.round((r.at.getTime() - since.getTime()) / 1000);
    if (secs < 0 || secs > MAX_RESPONSE_SEC) continue;
    let list = byStaff.get(r.senderId);
    if (!list) byStaff.set(r.senderId, (list = []));
    list.push(secs);
  }
  return { byStaff, waiting: waitingSince.size };
}

// ---- The report -----------------------------------------------------------------------------

const TYPE_LABELS: Record<string, string> = { default: "Direct chats", truck_group: "Truck groups", group: "Groups" };
const typeOf = (type: string | null) => (type && TYPE_LABELS[type] ? type : "other");
const typeLabel = (type: string) => TYPE_LABELS[type] ?? "Other";

interface StaffRow {
  id: string;
  username: string | null;
  email: string | null;
  role: string;
  profileStatus: string | null;
  userStatus: string | null;
}

async function readChat(start: Date, end: Date) {
  const [staff, channels, rows] = await Promise.all([
    primarySequelize.query<StaffRow>(
      `SELECT p.id, p.username, u.email, r.name AS role, p.status AS profileStatus, u.status AS userStatus
       FROM user_profiles p
       JOIN roles r ON r.id = p.role_id
       LEFT JOIN users u ON u.id = p.userId
       WHERE r.name IN ('staff', 'admin')`,
      { type: QueryTypes.SELECT, logging: false },
    ),
    primarySequelize.query<{ id: string; name: string | null }>(`SELECT id, name FROM channels ORDER BY name`, { type: QueryTypes.SELECT, logging: false }),
    primarySequelize.query<ChatRow>(
      `SELECT messageDirection AS d, type, senderId, userProfileId AS driverId, channelId, messageTimestampUtc AS at
       FROM messages
       WHERE messageTimestampUtc >= :from AND messageTimestampUtc < :end
         AND private_chat_id IS NULL AND COALESCE(is_automated, 0) = 0 AND COALESCE(isBroadcastMessage, 0) = 0
         AND call_id IS NULL AND messageDirection IN ('R', 'S')
       ORDER BY messageTimestampUtc, messageDirection`,
      { replacements: { from: new Date(start.getTime() - MAX_RESPONSE_SEC * 1000), end }, type: QueryTypes.SELECT, logging: false },
    ),
  ]);
  return { staff, channels, rows: rows.map((r) => ({ ...r, at: new Date(r.at) })) };
}

export interface DriverChatReportQuery {
  from: string;
  to: string;
  granularity: Granularity;
  /** One staff member (profile id): totals, charts and channels narrow to their work. */
  userId?: string;
}

export async function driverChatReport(q: DriverChatReportQuery) {
  const { start, end, bucketKeys, bucketIndex } = reportRange(q);
  const g = q.granularity;
  const chat = await readChat(start, end);

  const staffById = new Map(chat.staff.map((s) => [s.id, s]));
  const isStaff = (id: string) => staffById.has(id);
  const focus = q.userId ? staffById.get(q.userId) : undefined;
  if (q.userId && !focus) throw new ReportError(404, "That staff member wasn't found.");

  const emailOf = (s: StaffRow) => (s.email ?? "").trim().toLowerCase();
  const yard = await dispatchesFor([...new Set(chat.staff.map(emailOf).filter(Boolean))]);
  const shiftOf = new Map<string, { start: number; end: number; startText: string; endText: string; active: boolean } | null>();
  for (const s of chat.staff) {
    const d = yard.rows.get(emailOf(s));
    const a = minutesOf(d?.starting_time ?? null);
    const b = minutesOf(d?.leaving_time ?? null);
    shiftOf.set(
      s.id,
      d && a !== null && b !== null
        ? { start: a, end: b, startText: String(d.starting_time).trim(), endText: String(d.leaving_time).trim(), active: String(d.status) === "1" }
        : null,
    );
  }

  const { byStaff: responses, waiting } = chatResponseTimes(chat.rows, start, end, isStaff);
  const inRange = chat.rows.filter((r) => r.at >= start && r.at < end);

  // Drivers each staff member replied to directly ("Drivers", and the focused view's scope).
  const helped = new Map<string, Set<string>>();
  for (const r of inRange) {
    if (r.d !== "S" || r.type !== "default" || !r.senderId || !isStaff(r.senderId)) continue;
    let set = helped.get(r.senderId);
    if (!set) helped.set(r.senderId, (set = new Set()));
    set.add(r.driverId);
  }
  const focusDrivers = focus ? helped.get(focus.id) ?? new Set<string>() : null;
  const inScope = (driverId: string) => !focusDrivers || focusDrivers.has(driverId);

  const zeros = () => bucketKeys.map(() => 0);
  const arrived = zeros();
  const arrivedAll = zeros();
  const arrivedHours = new Array(24).fill(0);
  const arrivedByChannel = new Map<string, number>();
  const drivers = new Set<string>();

  interface Acc {
    replies: number[];
    inShift: number;
    outside: number;
    noShift: number;
    hours: number[];
    hoursIn: number[];
    channels: Set<string>;
    byType: Map<string, number>;
  }
  const acc = new Map<string, Acc>();
  const accFor = (id: string) => {
    let a = acc.get(id);
    if (!a) {
      a = { replies: zeros(), inShift: 0, outside: 0, noShift: 0, hours: new Array(24).fill(0), hoursIn: new Array(24).fill(0), channels: new Set(), byType: new Map() };
      acc.set(id, a);
    }
    return a;
  };
  const repliesByChannel = new Map<string, number>();
  const staffByChannel = new Map<string, Set<string>>();

  for (const r of inRange) {
    const l = local(r.at);
    const i = bucketIndex.get(bucketOf(l, g));
    if (i === undefined) continue;
    if (r.d === "R") {
      arrivedAll[i]++;
      if (!inScope(r.driverId)) continue;
      arrived[i]++;
      arrivedHours[l.hour]++;
      drivers.add(r.driverId);
      if (r.channelId) arrivedByChannel.set(r.channelId, (arrivedByChannel.get(r.channelId) ?? 0) + 1);
      continue;
    }
    if (!r.senderId || !isStaff(r.senderId)) continue;
    if (focus && r.senderId !== focus.id) continue;
    const a = accFor(r.senderId);
    a.replies[i]++;
    a.hours[l.hour]++;
    const type = typeOf(r.type);
    a.byType.set(type, (a.byType.get(type) ?? 0) + 1);
    if (r.channelId) {
      a.channels.add(r.channelId);
      repliesByChannel.set(r.channelId, (repliesByChannel.get(r.channelId) ?? 0) + 1);
      let set = staffByChannel.get(r.channelId);
      if (!set) staffByChannel.set(r.channelId, (set = new Set()));
      set.add(r.senderId);
    }
    const shift = shiftOf.get(r.senderId);
    if (!shift) a.noShift++;
    else if (inShift(l.hour * 60 + l.minute, shift.start, shift.end)) {
      a.inShift++;
      a.hoursIn[l.hour]++;
    } else a.outside++;
  }

  const channelName = new Map(chat.channels.map((c) => [c.id, c.name || "Channel"]));
  const isActive = (s: StaffRow) => s.profileStatus === "active" && s.userStatus === "active";
  const nameOf = (s: StaffRow) => {
    const n = (s.username ?? "").trim();
    if (n && !n.includes("@")) return n;
    return (n || s.email || "").split("@")[0] || "Staff";
  };
  const staff = chat.staff
    .map((s) => {
      const a = acc.get(s.id);
      const shift = shiftOf.get(s.id);
      return {
        id: s.id,
        name: nameOf(s),
        email: s.email ?? "",
        role: s.role,
        isActive: isActive(s),
        shift: shift ? { start: shift.startText, end: shift.endText, startMinute: shift.start, endMinute: shift.end, dispatchActive: shift.active } : null,
        channels: a ? [...a.channels].map((id) => ({ id, name: channelName.get(id) ?? "Channel" })) : [],
        drivers: helped.get(s.id)?.size ?? 0,
        replies: a ? a.replies.reduce((x, n) => x + n, 0) : 0,
        inShift: a?.inShift ?? 0,
        outsideShift: a?.outside ?? 0,
        noShift: a?.noShift ?? 0,
        medianResponseSec: median(responses.get(s.id) ?? []),
        series: bucketKeys.map((key, i) => ({ key, label: bucketLabel(key, g), driverMessages: arrivedAll[i], replies: a?.replies[i] ?? 0 })),
        hours: (a?.hours ?? new Array(24).fill(0)).map((n, h) => ({ hour: h, replies: n, inShift: a?.hoursIn[h] ?? 0 })),
        replyTypes: a ? [...a.byType].map(([type, n]) => ({ type, label: typeLabel(type), replies: n })).sort((x, y) => y.replies - x.replies) : [],
      };
    })
    // Active staff, plus anyone (since deactivated) who replied in the range.
    .filter((m) => (focus ? m.id === focus.id : m.isActive || m.replies > 0))
    .sort((x, y) => x.name.localeCompare(y.name));

  const sum = (f: (a: Acc) => number) => [...acc.values()].reduce((x, a) => x + f(a), 0);
  const series = bucketKeys.map((key, i) => ({ key, label: bucketLabel(key, g), driverMessages: arrived[i], replies: sum((a) => a.replies[i]) }));
  const byType = ["default", "truck_group", "group", "other"]
    .map((type) => ({ type, label: typeLabel(type), replies: sum((a) => a.byType.get(type) ?? 0) }))
    .filter((x) => x.type !== "other" || x.replies > 0);
  const allResponses = focus ? responses.get(focus.id) ?? [] : [...responses.values()].flat();

  return {
    timezone: TIMEZONE,
    from: q.from,
    to: q.to,
    granularity: g,
    staffMember: focus ? { id: focus.id, name: nameOf(focus), email: focus.email ?? "" } : null,
    // Everyone selectable in the staff filter (active, or replied in range).
    people: chat.staff
      .filter((s) => isActive(s) || acc.has(s.id) || s.id === focus?.id)
      .map((s) => ({ id: s.id, name: nameOf(s), email: s.email ?? "" }))
      .sort((x, y) => x.name.localeCompare(y.name)),
    totals: {
      driverMessages: series.reduce((x, b) => x + b.driverMessages, 0),
      drivers: drivers.size,
      replies: series.reduce((x, b) => x + b.replies, 0),
      byType,
      inShift: sum((a) => a.inShift),
      outsideShift: sum((a) => a.outside),
      noShift: sum((a) => a.noShift),
      medianResponseSec: median(allResponses),
      staffReplying: acc.size,
      waiting: focus ? null : waiting,
    },
    series,
    hours: arrivedHours.map((n, h) => ({ hour: h, driverMessages: n, replies: sum((a) => a.hours[h]), inShift: sum((a) => a.hoursIn[h]) })),
    // Only channels with chat in the period (the app also has a few empty test channels)
    channels: chat.channels
      .filter((c) => repliesByChannel.has(c.id) || arrivedByChannel.has(c.id))
      .map((c) => ({
        id: c.id,
        name: c.name || "Channel",
        driverMessages: arrivedByChannel.get(c.id) ?? 0,
        replies: repliesByChannel.get(c.id) ?? 0,
        staff: staffByChannel.get(c.id)?.size ?? 0,
      })),
    staff,
    yard: { error: yard.error, matched: yard.rows.size },
  };
}

export type DriverChatReport = Awaited<ReturnType<typeof driverChatReport>>;
