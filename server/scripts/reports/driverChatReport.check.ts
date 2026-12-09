// Run: npx ts-node -T scripts/reports/driverChatReport.check.ts
// Reports → Driver chat performance. Part 1 tests the pure pieces (response-time walk, shifts, Pacific
// dates, buckets). Part 2 builds the real report read-only against the LOCAL databases (refuses anything
// else) for the busiest local months and checks the numbers hang together. Nothing is written.
import "dotenv/config";
import assert from "assert";
import {
  bucketOf,
  ChatRow,
  chatResponseTimes,
  driverChatReport,
  inShift,
  localMidnightUtc,
  minutesOf,
  ReportError,
} from "../../src/services/reports/driverChatReport";

const local = (h?: string) => !h || /^(localhost|127\.0\.0\.1)$/.test(h);
if (!local(process.env.DB_PRIMARY_HOST) || !local(process.env.DB_SECONDARY_HOST)) {
  console.error("Refusing to run: the databases in .env are not local");
  process.exit(2);
}

const results: string[] = [];
const test = async (name: string, fn: () => Promise<void> | void) => {
  try {
    await fn();
    results.push(`ok   ${name}`);
  } catch (e: any) {
    results.push(`FAIL ${name}: ${e.message}`);
  }
};

const start = new Date("2025-03-01T08:00:00Z");
const end = new Date("2025-04-01T07:00:00Z");
const R = (driverId: string, when: string, type = "default"): ChatRow => ({ d: "R", type, senderId: driverId, driverId, channelId: "c1", at: new Date(when) });
const S = (staffId: string, driverId: string, when: string, type = "default"): ChatRow => ({ d: "S", type, senderId: staffId, driverId, channelId: "c1", at: new Date(when) });
const walk = (rows: ChatRow[]) => chatResponseTimes(rows, start, end, (id) => id === "alice" || id === "bob");

(async () => {
  // ---- Part 1: pure pieces ----
  await test("only the first staff reply after the driver's latest message counts", () => {
    const { byStaff, waiting } = walk([
      R("d1", "2025-03-10T10:00:00Z"),
      S("alice", "d1", "2025-03-10T10:05:00Z"),
      S("bob", "d1", "2025-03-10T10:20:00Z"),
      S("alice", "d1", "2025-03-10T11:00:00Z"),
    ]);
    assert.deepEqual(byStaff.get("alice"), [300]);
    assert.equal(byStaff.get("bob"), undefined);
    assert.equal(waiting, 0);
  });
  await test("measured from the driver's latest message when they send several", () => {
    assert.deepEqual(walk([R("d1", "2025-03-10T10:00:00Z"), R("d1", "2025-03-10T10:30:00Z"), S("bob", "d1", "2025-03-10T10:31:00Z")]).byStaff.get("bob"), [60]);
  });
  await test("a reply exactly 30 days later counts; one second more doesn't", () => {
    assert.deepEqual(walk([R("d1", "2025-02-10T10:00:00Z"), S("alice", "d1", "2025-03-12T10:00:00Z")]).byStaff.get("alice"), [30 * 86_400]);
    assert.equal(walk([R("d1", "2025-02-10T10:00:00Z"), S("alice", "d1", "2025-03-12T10:00:01Z")]).byStaff.get("alice"), undefined);
  });
  await test("R before S on the same timestamp is a 0 s reply", () => {
    assert.deepEqual(walk([R("d1", "2025-03-10T10:00:00Z"), S("alice", "d1", "2025-03-10T10:00:00Z")]).byStaff.get("alice"), [0]);
  });
  await test("group / truck-group replies, non-staff and pre-range replies don't count", () => {
    const { byStaff, waiting } = walk([
      R("d1", "2025-03-10T10:00:00Z"),
      S("alice", "d1", "2025-03-10T10:01:00Z", "truck_group"),
      S("alice", "d1", "2025-03-10T10:02:00Z", "group"),
      S("stranger", "d1", "2025-03-10T10:03:00Z"),
      R("d2", "2025-02-20T10:00:00Z"),
      S("bob", "d2", "2025-02-20T10:10:00Z"),
    ]);
    assert.equal(byStaff.size, 0);
    assert.equal(waiting, 1);
  });
  await test("shift times, day and overnight shifts", () => {
    assert.equal(minutesOf("09:30"), 570);
    assert.equal(minutesOf("18:00:00"), 1080);
    assert.equal(minutesOf("25:00"), null);
    assert.equal(inShift(600, 540, 1080), true);
    assert.equal(inShift(1080, 540, 1080), false);
    assert.equal(inShift(120, 1320, 360), true);
    assert.equal(inShift(720, 1320, 360), false);
  });
  await test("Pacific midnight across DST; weeks start Monday", () => {
    assert.equal(localMidnightUtc(2026, 7, 1).toISOString(), "2026-07-01T07:00:00.000Z");
    assert.equal(localMidnightUtc(2026, 12, 1).toISOString(), "2026-12-01T08:00:00.000Z");
    assert.equal(bucketOf({ year: 2026, month: 12, day: 9 }, "week"), "2026-12-07");
    assert.equal(bucketOf({ year: 2026, month: 12, day: 6 }, "week"), "2026-11-30");
  });
  await test("bad input is a 400 with a clear message", async () => {
    await assert.rejects(driverChatReport({ from: "March 1", to: "2025-03-31", granularity: "day" }), (e: any) => e instanceof ReportError && e.status === 400);
    await assert.rejects(driverChatReport({ from: "2025-03-31", to: "2025-03-01", granularity: "day" }), /on or after/);
    await assert.rejects(driverChatReport({ from: "2025-03-01", to: "2025-03-31", granularity: "day", userId: "nobody" }), (e: any) => e.status === 404);
  });

  // ---- Part 2: the real report on local data (read-only) ----
  const range = { from: "2025-03-01", to: "2025-04-30" };
  let t0 = Date.now();
  const all = await driverChatReport({ ...range, granularity: "day" });
  const msAll = Date.now() - t0;
  await test(`whole team, 2 months daily (${msAll} ms): totals add up`, () => {
    const T = all.totals;
    assert.equal(all.series.length, 61);
    assert.equal(T.replies, T.inShift + T.outsideShift + T.noShift);
    assert.equal(T.replies, T.byType.reduce((s, x) => s + x.replies, 0));
    assert.equal(T.replies, all.staff.reduce((s, x) => s + x.replies, 0));
    assert.equal(T.driverMessages, all.hours.reduce((s, h) => s + h.driverMessages, 0));
    assert.ok(T.driverMessages > 0 && T.replies > 0 && T.drivers > 0);
    assert.ok(typeof T.waiting === "number");
    assert.ok(all.channels.every((c) => c.driverMessages + c.replies > 0), "empty channels hidden");
    assert.ok(msAll < 3000, "fast enough");
  });
  const top = [...all.staff].sort((a, b) => b.replies - a.replies)[0];
  t0 = Date.now();
  const one = await driverChatReport({ ...range, granularity: "week", userId: top.id });
  const msOne = Date.now() - t0;
  await test(`one staff member, weekly (${msOne} ms): narrows to them`, () => {
    assert.equal(one.staffMember?.id, top.id);
    assert.equal(one.staff.length, 1);
    assert.equal(one.totals.replies, top.replies);
    assert.equal(one.totals.staffReplying, 1);
    assert.equal(one.totals.waiting, null);
    assert.equal(one.series.length, 10);
  });

  console.log(results.join("\n"));
  console.log(
    `\nlocal ${range.from} → ${range.to}: ${all.totals.driverMessages} driver messages from ${all.totals.drivers} drivers, ` +
      `${all.totals.replies} staff replies (${all.totals.byType.map((x) => `${x.replies} ${x.label.toLowerCase()}`).join(", ")}), ` +
      `median first response ${all.totals.medianResponseSec}s, ${all.totals.waiting} drivers waiting, ${all.staff.length} staff listed, shifts matched ${all.yard.matched}`,
  );
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
