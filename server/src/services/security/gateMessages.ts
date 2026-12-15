import { Op, QueryTypes } from "sequelize";
import moment from "moment-timezone";
import { Message } from "../../models/Message";
import { UserProfile } from "../../models/UserProfile";
import User from "../../models/User";
import { MessageStaff } from "../../models/MessageStaff";
import { secondarySequelize } from "../../sequelize";

/**
 * Gate system messages ("Truck #34065 has arrived at U S CITYLINK CORP
 * (12/14/2026 08:25 PM). Security: please log the gate entry…") are tasks for
 * security. They are done once a matching gate entry/exit exists in Yard-M:
 *  - security submits the entry/exit form → open messages for that truck close;
 *  - staff tap "Mark Read" → each unread open message is checked against Yard-M
 *    and closed when its gate log is there.
 */

const TZ = "America/Los_Angeles";

/** Same match the manual "Complete" button uses. */
export function parseGateMessage(body?: string | null): {
  truckNumber: string | null;
  status: "arrived" | "departed" | null;
  dateTime: string | null;
} {
  const match = body?.match(
    /Truck #(\S+) has (arrived|departed).*?\((\d{2}\/\d{2}\/\d{4} \d{1,2}:\d{2} [AP]M)\)/i
  );
  return {
    truckNumber: match ? match[1] : null,
    status: match ? (match[2].toLowerCase() as "arrived" | "departed") : null,
    dateTime: match ? match[3] : null,
  };
}

let systemProfileId: string | null | undefined;

/** The "system001" sender that posts the gate messages (looked up once). */
export async function getSystemProfileId(): Promise<string | null> {
  if (systemProfileId !== undefined) return systemProfileId;
  const profile = await UserProfile.findOne({
    attributes: ["id"],
    include: [
      {
        model: User,
        as: "user",
        attributes: [],
        where: { user_type: "driver", driver_number: "system001" },
        required: true,
      },
    ],
  });
  systemProfileId = profile?.id ?? null;
  return systemProfileId;
}

function likeSafe(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Security just saved a gate entry/exit for this truck: close the open gate
 * messages for the same truck and direction from the last 24 hours.
 * Returns how many messages were closed.
 */
export async function completeGateMessagesForEntry(opts: {
  truckNumber: string;
  status: "entry" | "depart";
  entryId: number;
  staffId?: string | null;
}): Promise<number> {
  const systemId = await getSystemProfileId();
  const verb = opts.status === "entry" ? "arrived" : "departed";
  const cutoff = moment.tz(TZ).subtract(24, "hours").toDate();

  const open = await Message.findAll({
    attributes: ["id", "body"],
    where: {
      ...(systemId ? { userProfileId: systemId } : {}),
      body: { [Op.like]: `%Truck #${likeSafe(opts.truckNumber)} has ${verb}%` },
      isCompleted: false,
      createdAt: { [Op.gte]: cutoff },
    },
  });
  // Exact truck + direction check (LIKE alone would let #340 match #34065).
  const ids = open
    .filter((m) => {
      const p = parseGateMessage(m.body);
      return p.truckNumber === opts.truckNumber && p.status === verb;
    })
    .map((m) => m.id);
  if (ids.length === 0) return 0;

  await Message.update(
    {
      isCompleted: true,
      completedBy: opts.staffId ?? null,
      note: `Completed by Security Guard By Mobile App (gate ${opts.status === "entry" ? "entry" : "exit"} #${opts.entryId})`,
    },
    { where: { id: { [Op.in]: ids }, isCompleted: false } }
  );
  return ids.length;
}

/**
 * The gate entry/exit in Yard-M that answers this message: same truck and
 * direction, logged from 30 minutes before the message time until now (the
 * same window the manual "Complete" button checks). Null when none.
 */
export async function findGateEntryForMessage(
  body: string | null | undefined,
  truckIdCache: Map<string, number | null> = new Map()
): Promise<number | null> {
  const { truckNumber, status, dateTime } = parseGateMessage(body);
  if (!truckNumber || !status || !dateTime) return null;

  let truckId = truckIdCache.get(truckNumber);
  if (truckId === undefined) {
    const rows = await secondarySequelize.query<{ id: number }>(
      `SELECT id FROM trucks WHERE number = :truckNumber LIMIT 1`,
      { type: QueryTypes.SELECT, replacements: { truckNumber } }
    );
    truckId = rows[0]?.id ?? null;
    truckIdCache.set(truckNumber, truckId);
  }
  if (truckId == null) return null;

  const eventTime = moment.tz(dateTime, "MM/DD/YYYY hh:mm A", TZ);
  const windowStart = eventTime.clone().subtract(30, "minutes").format("YYYY-MM-DD HH:mm:ss");
  const windowEnd = moment.tz(TZ).format("YYYY-MM-DD HH:mm:ss");

  const rows = await secondarySequelize.query<{ id: number }>(
    `SELECT id FROM daily_vehicle_entries
     WHERE truck_id = :truckId AND status = :status
       AND created_at BETWEEN :windowStart AND :windowEnd
     ORDER BY id ASC LIMIT 1`,
    {
      type: QueryTypes.SELECT,
      replacements: {
        truckId,
        status: status === "arrived" ? "entry" : "depart",
        windowStart,
        windowEnd,
      },
    }
  );
  return rows[0]?.id ?? null;
}

/**
 * "Mark Read": first close every unread open gate message whose gate log now
 * exists in Yard-M, then mark all completed unread messages as read for this
 * staff member. Messages with no gate log stay unread and open.
 */
export async function markGateMessagesRead(staffId: string): Promise<{
  autoCompleted: number;
  markedRead: number;
  stillOpen: number;
}> {
  const unread = await MessageStaff.findAll({
    attributes: ["messageId"],
    where: { staffId, status: "un-read", type: "system" },
  });
  const messageIds = unread.map((e: any) => e.messageId);
  if (messageIds.length === 0) return { autoCompleted: 0, markedRead: 0, stillOpen: 0 };

  const messages = await Message.findAll({
    attributes: ["id", "body", "isCompleted"],
    where: { id: { [Op.in]: messageIds } },
  });

  const truckIdCache = new Map<string, number | null>();
  const completedIds: string[] = [];
  let autoCompleted = 0;
  let stillOpen = 0;
  for (const m of messages) {
    if (m.isCompleted) {
      completedIds.push(m.id);
      continue;
    }
    const entryId = await findGateEntryForMessage(m.body, truckIdCache);
    if (entryId == null) {
      stillOpen++;
      continue;
    }
    await Message.update(
      {
        isCompleted: true,
        completedBy: staffId,
        note: `Completed on Mark Read: gate log #${entryId} found in yard management`,
      },
      { where: { id: m.id, isCompleted: false } }
    );
    completedIds.push(m.id);
    autoCompleted++;
  }

  if (completedIds.length > 0) {
    await MessageStaff.update(
      { status: "read" },
      { where: { messageId: { [Op.in]: completedIds }, staffId } }
    );
  }
  return { autoCompleted, markedRead: completedIds.length, stillOpen };
}
