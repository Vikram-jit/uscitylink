import { STAFF_ROLES } from "../middleware/requireRole";
import { Request, Response } from "express";
import { Message } from "../models/Message";
import { Op, Sequelize } from "sequelize";
import { UserProfile } from "../models/UserProfile";
import Group from "../models/Group";
import GroupChannel from "../models/GroupChannel";
import moment from "moment";
import { getSocketInstance } from "../sockets/socket";
import SocketEvents from "../sockets/socketEvents";
import UserChannel from "../models/UserChannel";
import GroupUser from "../models/GroupUser";
import { sendNotificationToDevice } from "../utils/fcmService";
import Channel from "../models/Channel";
import User from "../models/User";
import { MessageStaff } from "../models/MessageStaff";
import Role from "../models/Role";
import retry from "async-retry";
import { messageToDriver } from "../sockets/messageHandler";
import { getSystemProfileId } from "../services/security/gateMessages";

export const getMessagesV2 = async (
  req: Request,
  res: Response
): Promise<any> => {
  try {

    const { channelId } = req.params;
    const driverPin = req.query.driverPin;


    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 50;

    const offset = (page - 1) * pageSize;


    const messages = await Message.findAndCountAll({
      where: {
        ...(driverPin == "1" && { driverPin: "1" }),
        channelId: channelId,
        userProfileId: req.user?.id,
        type: {
          [Op.ne]: "group",
        },
      },
      include: [
        {
          model: Message,
          as: "r_message",
          include: [
            {
              model: UserProfile,
              as: "sender",
              attributes: ["id", "username", "isOnline"],
            },
          ],
        },
        {
          model: UserProfile,
          as: "sender",
          attributes: ["id", "username", "isOnline"],
        },
      ],
      order: [["messageTimestampUtc", "DESC"]],
      limit: pageSize,
      offset: offset,
    });

    const totalMessages = messages.count;
    const totalPages = Math.ceil(totalMessages / pageSize);

    const modifiedMessage = await Promise.all(
      messages.rows.map(async (e) => {
        let group = null;
        if (e.type == "truck_group") {
          group = await Group.findOne({
            where: {
              id: e?.groupId!,
            },
            include: [
              {
                model: GroupChannel,
                as: "group_channel",
              },
            ],
          });
        }
        return { ...e.dataValues, group };
      })
    );

    return res.status(200).json({
      status: true,
      message: `Fetch message successfully`,
      data: {
        messages:modifiedMessage,
        pagination: {
          currentPage: page,
          pageSize: pageSize,
          total: totalMessages,
          totalPages,
        },
      },
    });
  } catch (err: any) {
    return res
      .status(400)
      .json({ status: false, message: err.message || "Internal Server Error" });
  }
};

// ---- POST /messageV2/send-message ------------------------------------------------------------------
//
// Body: { driver_number, body, messageDirection? }
//   messageDirection "R" (or empty) → the driver writes to dispatch (saved as sent by the driver)
//   messageDirection "S"            → dispatch writes to the driver, sent by the staff user
//                                     system@uscitylinkcorp.com ("System Generated")
// Same delivery rule both ways: a recipient who has THIS chat open sees it live with no notification;
// everyone else gets a notification (staff: toast, driver: push).

/** The driver chat channel the API posts to (as before). */
const QUICK_MESSAGE_CHANNEL = "1cb8a91e-921f-40fc-873f-af30d2ee3da0";
const SYSTEM_STAFF_EMAIL = "system@uscitylinkcorp.com";

let systemStaffId: string | null = null;
/** Profile of the "System Generated" staff user (looked up once). */
async function systemStaffProfileId(): Promise<string | null> {
  if (systemStaffId) return systemStaffId;
  const profile = await UserProfile.findOne({
    include: [{ model: User, as: "user", where: { email: SYSTEM_STAFF_EMAIL, user_type: "staff" }, required: true }],
  });
  systemStaffId = profile?.id || null;
  return systemStaffId;
}

class BadRequest extends Error {}

const deadlockRetry = {
  retries: 3,
  onRetry: (err: unknown) => {
    if (err instanceof Error && (err as any).original?.code === "ER_LOCK_DEADLOCK") {
      console.warn("Deadlock detected, retrying...");
    } else {
      throw err;
    }
  },
};

export const quickMessage = async (req: Request, res: Response): Promise<any> => {
  try {
    const { driver_number, body, messageDirection } = req.body;
    const direction = String(messageDirection ?? "").trim().toUpperCase() || "R";
    if (direction !== "R" && direction !== "S") {
      throw new BadRequest("messageDirection must be R (from driver) or S (from staff)");
    }

    const isUserId = await User.findOne({ where: { driver_number: driver_number } });
    if (!isUserId) throw new BadRequest("User Not found");
    const userProfile = await UserProfile.findOne({ where: { userId: isUserId.id } });
    if (!userProfile) throw new BadRequest("Driver profile not found");
    const driverId = userProfile.id;
    const channelId = QUICK_MESSAGE_CHANNEL;

    let messageId: string | undefined;
    if (direction === "S") {
      const systemId = await systemStaffProfileId();
      if (!systemId) throw new BadRequest(`System staff user ${SYSTEM_STAFF_EMAIL} not found`);
      // The normal staff → driver send: driver has this chat open → live + "seen", no push; otherwise push
      const sent = await messageToDriver(
        getSocketInstance(),
        { user: { id: systemId } } as any,
        driverId,
        body,
        "S",
        null,
        null,
        null,
        undefined,
        false,
        { channelId },
      );
      messageId = sent?.id;
    } else {
      messageId = await driverMessageToStaff(driverId, channelId, body);
    }

    return res.status(201).json({
      status: true,
      message: `Message sent successfully`,
      data: { id: messageId, direction },
    });
  } catch (err: any) {
    return res
      .status(400)
      .json({ status: false, message: err.message || "Internal Server Error" });
  }
};

/**
 * Post a System Message (as the system001 profile, to staff) — the same thing
 * POST /messageV2/send-message does for driver_number=system001. Returns its id.
 */
export async function sendSystemMessage(body: string): Promise<string | null> {
  const systemId = await getSystemProfileId();
  if (!systemId) return null;
  return driverMessageToStaff(systemId, QUICK_MESSAGE_CHANNEL, body);
}

/** "R": the message is saved as the driver's and delivered to staff. Returns its id. */
async function driverMessageToStaff(userProfileId: string, channelId: string, body: string): Promise<string> {
  const messageSave = await Message.create({
    channelId: channelId,
    userProfileId: userProfileId,
    groupId: null,
    body,
    messageDirection: "R",
    deliveryStatus: "sent",
    messageTimestampUtc: new Date(),
    senderId: userProfileId,
    isRead: false,
    status: "sent",
    url: null,
    thumbnail: null,
    reply_message_id: null,
    url_upload_type: "with-out-media",
  });
  const message = await Message.findOne({
    where: { id: messageSave.id },
    include: [
      {
        model: Message,
        as: "r_message",
        include: [
          {
            model: UserProfile,
            as: "sender",
            attributes: ["id", "username", "isOnline"],
            include: [{ model: User, as: "user" }],
          },
        ],
      },
      {
        model: UserProfile,
        as: "sender",
        attributes: ["id", "username", "isOnline"],
        include: [{ model: User, as: "user" }],
      },
    ],
  });
  if (!message) return messageSave.id;
  const io = getSocketInstance();

  // 1. Staff who have THIS driver's chat open: live in the chat, read for them, no notification
  const openStaffIds = new Set<string>();
  for (const [staffId, e] of Object.entries(global.staffOpenChat)) {
    if (e.channelId === channelId && e.userId === userProfileId && global.userSockets[staffId]) {
      openStaffIds.add(staffId);
    }
  }
  for (const staffId of openStaffIds) {
    await retry(async () => {
      await MessageStaff.create({
        messageId: messageSave.id,
        staffId: staffId,
        driverId: userProfileId,
        status: "read",
        type: "chat",
      });
    }, deadlockRetry);
    io.to(global.userSockets[staffId].id).emit(SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL, message);
  }
  if (openStaffIds.size) {
    await message.update({ deliveryStatus: "seen" });
  } else {
    // Nobody is reading it yet: the driver's row shows one more unread message
    await UserChannel.update(
      { sent_message_count: Sequelize.literal("sent_message_count + 1") },
      { where: { userProfileId: userProfileId, channelId: channelId } },
    );
  }

  // 2. Every active staff member who hasn't read it gets it as unread
  const allActiveStaff = await UserProfile.findAll({
    include: [{ model: User, as: "user", where: { status: "active", user_type: "staff" }, required: true }],
  });
  await Promise.all(
    allActiveStaff.map((staffProfile) =>
      retry(async () => {
        await MessageStaff.findOrCreate({
          where: { messageId: messageSave.id, staffId: staffProfile.id, driverId: userProfileId },
          defaults: {
            messageId: messageSave.id,
            staffId: staffProfile.id,
            driverId: userProfileId,
            status: "un-read",
            type: "chat",
          },
        });
      }, deadlockRetry),
    ),
  );

  await UserChannel.update(
    { last_message_id: message.id, last_message_utc: moment.utc().toDate() },
    { where: { userProfileId: userProfileId, channelId: channelId } },
  );

  // 3. Online staff: everyone's driver list is refreshed; those without the chat open get the notification
  const roleId = await Role.findAll({ where: { name: STAFF_ROLES } });
  const users = await UserProfile.findAll({ where: { role_id: roleId.map((r) => r.id) } });
  const userDriver = await UserChannel.findOne({
    where: { userProfileId: userProfileId, channelId: channelId },
    include: [
      {
        model: UserProfile,
        attributes: { exclude: ["password"] },
        include: [{ model: User, as: "user", where: { status: "active" } }],
      },
      { model: Message, as: "last_message" },
    ],
  });
  const trucks = userDriver
    ? (
        (await GroupUser.findAll({
          where: { userProfileId: userProfileId, status: "active" },
          include: [{ model: Group, where: { type: "truck" } }],
        })) as any[]
      )
        .map((e) => e.Group.name)
        .join(",")
    : "";

  await Promise.all(
    users.map(async (user) => {
      const isSocket = global.userSockets[user.id];
      if (!isSocket) return;
      const socketId = isSocket.id;
      if (!openStaffIds.has(user.id)) {
        io.to(socketId).emit(
          "notification_new_message",
          `New Message received by ${message.dataValues.sender?.username ?? "driver"}`,
        );
        io.to(socketId).emit("notification_user_id", `${userProfileId}`);
      }
      if (userDriver) {
        const unreadCount = await MessageStaff.count({
          where: { driverId: userDriver.userProfileId, status: "un-read", type: "chat", staffId: user.id },
        });
        io.to(socketId).emit("notification_new_message_with_user", {
          ...userDriver.dataValues,
          unreadCount: unreadCount,
          assginTrucks: trucks,
        });
      }
      io.to(socketId).emit("new_message_count_update_staff", {
        channelId: message.channelId,
        userId: message.userProfileId,
        message,
        sent_message_count: 1,
      });
    }),
  );

  return messageSave.id;
}
