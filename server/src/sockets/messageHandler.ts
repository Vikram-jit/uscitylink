import { forgetMessage } from "../services/trips/messageLoads";
import { ActingSocket } from "./userConnections";
import { STAFF_ROLES } from "../middleware/requireRole";
//Message to channel

import { Server } from "socket.io";
import { Message } from "../models/Message";
import { CustomSocket } from "./socket";
import SocketEvents from "./socketEvents";
import UserChannel from "../models/UserChannel";
import { Op, Sequelize, where } from "sequelize";
import moment from "moment";
import Channel from "../models/Channel";
import { UserProfile } from "../models/UserProfile";
import { sendNotificationToDevice } from "../utils/fcmService";
import { isNotificationMuted, messageNotificationText, notificationText } from "../services/staffNotifications";
import GroupMessage from "../models/GroupMessage";
import GroupUser from "../models/GroupUser";
import Group from "../models/Group";
import Queue from "bull";
import Role from "../models/Role";
import User from "../models/User";
import { MessageStaff } from "../models/MessageStaff";
import PrivateChatMember from "../models/PrivateChatMember";
import dotenv from "dotenv";
import { channel } from "diagnostics_channel";
import GroupChannel from "../models/GroupChannel";
import retry from "async-retry";

import { primarySequelize } from "../sequelize";
import BroadcastMessage from "../models/BroadcastMessage";
import { BroadcastMessageLog } from "../models/Broadcastmessagelog";
import { redisHost, redisPassword, redisPort } from "../redis";
import { enqueueDocumentAnalysis } from "../queues/documentAnalysisQueue";
dotenv.config();
const notificationQueue = new Queue("jobQueue", {
  redis: {
    host: redisHost,
    port: redisPort,
    password: redisPassword,
    maxRetriesPerRequest: null, // prevents crash on Redis failure
    enableReadyCheck: false, // speeds up startup when Redis is slow
    retryStrategy: (times) => {
      // Exponential backoff, cap retry delay to 2s
      return Math.min(times * 50, 2000);
    },
  },
});

export const groupMessageQueue = new Queue("groupMessageQueue", {
  redis: {
    host: redisHost,
    port: redisPort,
    password: redisPassword,
    maxRetriesPerRequest: null, // prevents crash on Redis failure
    enableReadyCheck: false, // speeds up startup when Redis is slow
    retryStrategy: (times) => {
      // Exponential backoff, cap retry delay to 2s
      return Math.min(times * 50, 2000);
    },
  },
});

export const groupNotificationStaffQueue = new Queue(
  "groupNotificationStaffQueue",
  {
    redis: {
      host: redisHost,
      port: redisPort,
      password: redisPassword,
      maxRetriesPerRequest: null, // prevents crash on Redis failure
      enableReadyCheck: false, // speeds up startup when Redis is slow
    },
  },
);

groupNotificationStaffQueue.process(async (job) => {
  const { channelId, groupId, body, senderId } = job.data;

  const senderProfile = await UserProfile.findByPk(senderId);
  const groupProfile = await Group.findByPk(groupId);

  const roleId = await Role.findAll({ where: { name: STAFF_ROLES } });

  const users = await UserProfile.findAll({
    where: {
      role_id: roleId.map((r) => r.id),
      device_token: {
        [Op.ne]: null,
      },
    },
  });
  const staffIds: string[] = [];
  global.group_open_chat[groupId].map((item) => {
    if (item.channelId == channelId) {
      staffIds.push(item.userId);
    }
  });

  await Promise.all(
    users.map(async (user) => {
      if (user) {
        if (!staffIds.includes(user.id)) {
          const deviceToken = user.device_token;
          if (deviceToken && !isNotificationMuted(user)) {
            const isActiveChannel =
              global.staffActiveChannel[user?.id]?.channelId == channelId
                ? "1"
                : "0";
            await sendNotificationToDevice(deviceToken, {
              title:
                `${senderProfile?.username} (${groupProfile?.name} Group)` ||
                "",
              badge: 0,
              body: notificationText(body),
              data: {
                channelId: channelId,
                type: "GROUP NEW MESSAGE STAFF",
                title: groupProfile?.name,
                groupId: groupId,
                isActiveChannel,
              },
            });
          }
        }
      }
    }),
  );
});

groupMessageQueue.process(async (job: any) => {
  const { userId, title, device_token, body, data } = job.data;

  const messageCount = await UserChannel.sum("recieve_message_count", {
    where: {
      userProfileId: userId,
    },
  });

  const userGroupsCount = await GroupUser.sum("message_count", {
    where: { userProfileId: userId },
  });

  await sendNotificationToDevice(device_token, {
    title: title,
    badge: messageCount + userGroupsCount,
    body: body,
    data: data,
  });
});

notificationQueue.process(async (job: any) => {
  const { title, body, channel_id, userName, userId, staffId, messageId } =
    job.data;

  const roleId = await Role.findAll({ where: { name: STAFF_ROLES } });

  const staffIds = Object.entries(global.staffOpenChat).map(([key, value]) => {
    if (value.channelId == channel_id && value.userId == userId) {
      return key;
    }
  });

  const channel = await Channel.findByPk(channel_id);
  // userName is the channel's name at most call sites: show who actually wrote
  const sender = userId ? await UserProfile.findByPk(userId, { attributes: ["username"] }) : null;
  const driverName = sender?.username || userName || "Driver";
  const text = await messageNotificationText(messageId, body);

  const users = await UserProfile.findAll({
    where: {
      role_id: roleId.map((r) => r.id),
      // device_token: {
      //   [Op.ne]: null,
      // },
    },
  });

  await Promise.all(
    users.map(async (user) => {
      if (user) {
        if (!staffIds.includes(user.id)) {
          await retry(
            async () => {
              await MessageStaff.upsert({
                messageId,
                staffId: user.id,
                driverId: staffId,
                status: "un-read",
              });
            },
            {
              retries: 3,
              onRetry: (err) => {
                if (
                  err instanceof Error &&
                  (err as any).original?.code === "ER_LOCK_DEADLOCK"
                ) {
                  console.warn("Deadlock detected, retrying...");
                } else {
                  throw err;
                }
              },
            },
          );

          const deviceToken = user.device_token;
          if (deviceToken && !isNotificationMuted(user)) {
            const isActiveChannel =
              global.staffActiveChannel[user?.id]?.channelId == channel_id
                ? "1"
                : "0";

            await sendNotificationToDevice(deviceToken, {
              title: channel?.name ? `${driverName} (${channel.name})` : driverName,
              badge: 0,
              body: text,
              data: {
                channelId: channel_id,
                type: "DRIVER NEW MESSAGE",
                title: driverName,
                userId: userId,
                isActiveChannel,
              },
            });
          }
        }
      }
    }),
  );
});

// Optional: Handle failed jobs
notificationQueue.on("failed", (job, err) => {
  console.log(`Job failed: ${job.id}, Error: ${err}`);
});

groupMessageQueue.on("failed", (job, err) => {
  console.log(`Group User Notification failed: ${job.id}, Error: ${err}`);
});

groupNotificationStaffQueue.on("failed", (job, err) => {
  console.log(`Group Staff Notification failed: ${job.id}, Error: ${err}`);
});

export async function driverMessageQueueProcessWithoutSocket(
  io: Server,
  messageId: string,
  body: string,
  url: string | null,
  channelId: string,
  thumbnail: string | null,
  r_message_id: string | null,
  url_upload_type?: string,
  userId?: string,
  truckId?: string | null,
) {
  const messageSave = await Message.create({
    channelId: channelId,
    userProfileId: userId,
    groupId: truckId || null,
    body,
    messageDirection: "R",
    deliveryStatus: "sent",
    messageTimestampUtc: new Date(),
    senderId: userId,
    isRead: false,
    status: "queue",
    url: url,
    thumbnail: thumbnail || null,
    reply_message_id: r_message_id || null,
    url_upload_type: url_upload_type || "with-out-media",
    temp_id: messageId,
  });
  const message = await Message.findOne({
    where: {
      id: messageSave.id,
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
            include: [
              {
                model: User,
                as: "user",
              },
            ],
          },
        ],
      },
      {
        model: UserProfile,
        as: "sender",
        attributes: ["id", "username", "isOnline"],
        include: [
          {
            model: User,
            as: "user",
          },
        ],
      },
    ],
  });
  if (message) {
    const utcTime = moment.utc().toDate();
    const openStaffChatIds: string[] = [];
    //Find Active Driver With Channel
    let isCheckAnyStaffOpenChat = 0;

    const promises = Object.entries(global.staffOpenChat).map(
      async ([staffId, e]) => {
        const isSocket = global.userSockets[staffId];

        if (e.channelId === channelId && userId === e.userId) {
          if (isSocket) {
            await retry(
              async () => {
                await MessageStaff.create({
                  messageId: messageSave.id,
                  staffId: staffId,
                  driverId: userId,
                  status: "read",
                  type: "chat",
                });
              },
              {
                retries: 3,
                onRetry: (err) => {
                  if (
                    err instanceof Error &&
                    (err as any).original?.code === "ER_LOCK_DEADLOCK"
                  ) {
                    console.warn("Deadlock detected, retrying...");
                  } else {
                    throw err;
                  }
                },
              },
            );

            await message?.update(
              {
                deliveryStatus: "seen",
              },
              {
                where: {
                  id: messageSave.id,
                },
              },
            );

            isCheckAnyStaffOpenChat += 1;
            io.to(isSocket.id).emit(
              SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL,
              message,
            );
          }
        } else {
          if (e.channelId !== channelId) {
            if (isSocket) {
              const channel = await Channel.findByPk(message?.channelId);
              io.to(isSocket.id).emit(
                "notification_new_message",
                `New Message received on ${channel?.name} channel`,
              );
              io.to(isSocket.id).emit("notification_user_id", `${userId}`);
              await UserChannel.update(
                {
                  sent_message_count: Sequelize.literal(
                    "sent_message_count + 1",
                  ),
                },
                {
                  where: {
                    userProfileId: userId, // The user you want to update
                    channelId: channelId, // The channel to target
                  },
                },
              );
              isCheckAnyStaffOpenChat += 1;
            }
          } else {
            if (isSocket) {
              io.to(isSocket.id).emit("new_message_count_update_staff", {
                channelId: message?.channelId,
                userId: message?.userProfileId,
                message,
                sent_message_count: 1,
              });
              await UserChannel.update(
                {
                  sent_message_count: Sequelize.literal(
                    "sent_message_count + 1",
                  ),
                },
                {
                  where: {
                    userProfileId: userId, // The user you want to update
                    channelId: channelId, // The channel to target
                  },
                },
              );
              io.to(isSocket.id).emit(
                "notification_new_message",
                `New Message received`,
              );
              io.to(isSocket.id).emit("notification_user_id", `${userId}`);
              isCheckAnyStaffOpenChat += 1;
            }
          }
        }
      },
    );

    await Promise.all(promises);

    if (isCheckAnyStaffOpenChat === 0) {
      await UserChannel.update(
        {
          sent_message_count: Sequelize.literal("sent_message_count + 1"),
        },
        {
          where: {
            userProfileId: userId,
            channelId: channelId,
          },
        },
      );
    }

    if (isCheckAnyStaffOpenChat == 0) {
      const newPromise = Object.entries(global.staffActiveChannel).map(
        async ([staffId, el]) => {
          const isSocket = global.userSockets[staffId];

          await retry(
            async () => {
              await MessageStaff.findOrCreate({
                where: {
                  messageId: messageSave.id,
                  staffId: staffId,
                  driverId: userId,
                },
                defaults: {
                  messageId: messageSave.id,
                  staffId: staffId,
                  driverId: userId,
                  status: "un-read",
                },
              });
            },
            {
              retries: 3,
              onRetry: (err) => {
                if (
                  err instanceof Error &&
                  (err as any).original?.code === "ER_LOCK_DEADLOCK"
                ) {
                  console.warn("Deadlock detected, retrying...");
                } else {
                  throw err;
                }
              },
            },
          );

          if (el.role == "staff" && el.channelId == channelId) {
            if (isSocket) {
              io.to(isSocket?.id).emit("new_message_count_update_staff", {
                channelId: message?.channelId,
                userId: message?.userProfileId,
                message,
              });

              io.to(isSocket?.id).emit(
                "notification_new_message",
                `New Message received `,
              );
              io.to(isSocket.id).emit("notification_user_id", `${userId}`);
            }
          } else {
            if (el.role == "staff" && el.channelId != channelId) {
              const channel = await Channel.findByPk(message?.channelId);
              if (isSocket) {
                io.to(isSocket?.id).emit(
                  "notification_new_message",
                  `New Message received on ${channel?.name} channel`,
                );
                io.to(isSocket.id).emit("notification_user_id", `${userId}`);
              }
            }
          }
        },
      );
      await Promise.all(newPromise);
    }

    await UserChannel.update(
      {
        last_message_id: message?.id,
        last_message_utc: utcTime,
      },
      {
        where: {
          userProfileId: userId,
          channelId: channelId,
        },
      },
    );

    if (truckId) {
      await Group.update(
        {
          message_count: Sequelize.literal("COALESCE(message_count, 0) + 1"),
          last_message_id: message?.id,
        },
        {
          where: {
            id: truckId,
          },
        },
      );
      Object.entries(global.staffOpenTruckGroup).forEach(([staffId, e]) => {
        if (e.channelId === channelId && truckId == e.groupId) {
          const isSocket = global.userSockets[staffId];

          if (isSocket) {
            io.to(isSocket.id).emit("receive_message_group_truck", message);
          }
        }
      });
    }
  }

  const findChannel = await Channel.findOne({
    where: {
      id: channelId,
    },
  });

  notificationQueue.add({
    title: "",
    body,
    channel_id: channelId,
    userId: userId,
    userName: `${findChannel?.name}`,
    staffId: userId,
    messageId: messageSave.id,
  });
}

export async function driverMessageQueueProcessResend(
  io: Server,
  socket: ActingSocket,
  messageId: string,
  body: string,
  url: string | null,
  channelId: string,
  thumbnail: string | null,
  r_message_id: string | null,
  url_upload_type?: string,
) {
  let messageSave: Message | null = await Message.findOne({
    where: {
      temp_id: messageId,
    },
  });

  if (messageSave) {
    await messageSave?.update({
      status: "sent",
      temp_id: messageId,
    });
  } else {
    messageSave = await Message.create({
      channelId: channelId,
      userProfileId: socket?.user?.id,
      groupId: socket?.user?.truck_group_id || null,
      body,
      messageDirection: "R",
      deliveryStatus: "sent",
      messageTimestampUtc: new Date(),
      senderId: socket?.user?.id,
      isRead: false,
      status: "sent",
      url: url,
      thumbnail: thumbnail || null,
      reply_message_id: r_message_id || null,
      url_upload_type: url_upload_type || "with-out-media",
      temp_id: messageId,
    });
  }

  const message = await Message.findOne({
    where: {
      id: messageSave?.id,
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
            include: [
              {
                model: User,
                as: "user",
              },
            ],
          },
        ],
      },
      {
        model: UserProfile,
        as: "sender",
        attributes: ["id", "username", "isOnline"],
        include: [
          {
            model: User,
            as: "user",
          },
        ],
      },
    ],
  });
  if (message) {
    const utcTime = moment.utc().toDate();
    const openStaffChatIds: string[] = [];
    //Find Active Driver With Channel
    let isCheckAnyStaffOpenChat = 0;

    const promises = Object.entries(global.staffOpenChat).map(
      async ([staffId, e]) => {
        const isSocket = global.userSockets[staffId];

        if (e.channelId === channelId && socket?.user?.id === e.userId) {
          if (isSocket) {
            // await MessageStaff.create({
            //   messageId: messageSave?.id,
            //   staffId: staffId,
            //   driverId: socket?.user?.id,
            //   status: "read",
            //   type: "chat",
            // });
            await message?.update(
              {
                deliveryStatus: "seen",
              },
              {
                where: {
                  id: messageSave?.id,
                },
              },
            );

            isCheckAnyStaffOpenChat += 1;
            io.to(isSocket.id).emit(
              SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL,
              message,
            );
          }
        } else {
          if (e.channelId !== channelId) {
            if (isSocket) {
              // const channel = await Channel.findByPk(message?.channelId);
              io.to(isSocket.id).emit(
                "notification_new_message",
                `New Message received by ${message?.dataValues.sender.username}`,
              );
              io.to(isSocket.id).emit(
                "notification_user_id",
                `${message.userProfileId}`,
              );
              await UserChannel.update(
                {
                  sent_message_count: Sequelize.literal(
                    "sent_message_count + 1",
                  ),
                },
                {
                  where: {
                    userProfileId: socket?.user?.id, // The user you want to update
                    channelId: channelId, // The channel to target
                  },
                },
              );
              isCheckAnyStaffOpenChat += 1;
            }
          } else {
            if (isSocket) {
              io.to(isSocket.id).emit("new_message_count_update_staff", {
                channelId: message?.channelId,
                userId: message?.userProfileId,
                message,
                sent_message_count: 1,
              });
              await UserChannel.update(
                {
                  sent_message_count: Sequelize.literal(
                    "sent_message_count + 1",
                  ),
                },
                {
                  where: {
                    userProfileId: socket?.user?.id, // The user you want to update
                    channelId: channelId, // The channel to target
                  },
                },
              );
              io.to(isSocket.id).emit(
                "notification_new_message",
                `New Message received`,
              );
              io.to(isSocket.id).emit(
                "notification_user_id",
                `${message.userProfileId}`,
              );
              isCheckAnyStaffOpenChat += 1;
            }
          }
        }
      },
    );

    await Promise.all(promises);

    if (isCheckAnyStaffOpenChat === 0) {
      await UserChannel.update(
        {
          sent_message_count: Sequelize.literal("sent_message_count + 1"),
        },
        {
          where: {
            userProfileId: socket?.user?.id,
            channelId: channelId,
          },
        },
      );
    }

    if (isCheckAnyStaffOpenChat == 0) {
      const newPromise = Object.entries(global.staffActiveChannel).map(
        async ([staffId, el]) => {
          const isSocket = global.userSockets[staffId];
          // await MessageStaff.findOrCreate({
          //   where: {
          //     messageId: messageSave?.id,
          //     staffId: staffId,
          //     driverId: socket?.user?.id,
          //   },
          //   defaults: {
          //     messageId: messageSave?.id,
          //     staffId: staffId,
          //     driverId: socket?.user?.id,
          //     status: "un-read",
          //   },
          // });
          if (el.role == "staff" && el.channelId == channelId) {
            if (isSocket) {
              io.to(isSocket?.id).emit("new_message_count_update_staff", {
                channelId: message?.channelId,
                userId: message?.userProfileId,
                message,
              });

              io.to(isSocket?.id).emit(
                "notification_new_message",
                `New Message received `,
              );
              io.to(isSocket.id).emit(
                "notification_user_id",
                `${message.userProfileId}`,
              );
            }
          } else {
            if (el.role == "staff" && el.channelId != channelId) {
              // const channel = await Channel.findByPk(message?.channelId);
              if (isSocket) {
                io.to(isSocket?.id).emit(
                  "notification_new_message",
                  `New Message received by  ${message?.dataValues.sender.username}`,
                );
                io.to(isSocket.id).emit(
                  "notification_user_id",
                  `${message.userProfileId}`,
                );
              }
            }
          }
        },
      );
      await Promise.all(newPromise);
    }

    await UserChannel.update(
      {
        last_message_id: message?.id,
        last_message_utc: utcTime,
      },
      {
        where: {
          userProfileId: socket?.user?.id,
          channelId: channelId,
        },
      },
    );

    if (socket?.user?.truck_group_id) {
      await Group.update(
        {
          message_count: Sequelize.literal("COALESCE(message_count, 0) + 1"),
          last_message_id: message?.id,
        },
        {
          where: {
            id: socket?.user?.truck_group_id,
          },
        },
      );
      Object.entries(global.staffOpenTruckGroup).forEach(([staffId, e]) => {
        if (
          e.channelId === channelId &&
          socket?.user?.truck_group_id == e.groupId
        ) {
          const isSocket = global.userSockets[staffId];

          if (isSocket) {
            io.to(isSocket.id).emit("receive_message_group_truck", message);
          }
        }
      });
    }
  }

  const findChannel = await Channel.findOne({
    where: {
      id: channelId,
    },
  });

  notificationQueue.add({
    title: "",
    body,
    channel_id: channelId,
    userId: socket.user?.id,
    userName: `${findChannel?.name}`,
    staffId: socket?.user?.id,
    messageId: messageSave?.id,
  });

  const isDriverSocket = global.userSockets[socket?.user?.id!];
  if (isDriverSocket) {
    io.to(isDriverSocket?.id).emit("update_queue_message_driver", {
      channelId: channelId,
      oldMessageId: messageId,
      message: message,
    });
  }

  const roleId = await Role.findAll({ where: { name: STAFF_ROLES } });

  const channel = await Channel.findByPk(channelId);

  const users = await UserProfile.findAll({
    where: {
      role_id: roleId.map((r) => r.id),
      // device_token: {
      //   [Op.ne]: null,
      // },
    },
  });

  const userDriver = await UserChannel.findOne({
    where: {
      userProfileId: message?.userProfileId,
      channelId: message?.channelId,
    },
    include: [
      {
        model: UserProfile,
        attributes: {
          exclude: ["password"],
        },
        include: [
          {
            model: User,
            as: "user",
            where: {
              status: "active",
            },
          },
        ],
      },
      {
        model: Message,
        as: "last_message",
      },
    ],
  });

  await Promise.all(
    users.map(async (user) => {
      if (user) {
        const isSocket = global.userSockets[user.id];
        if (isSocket) {
          io.to(isSocket.id).emit(
            "notification_new_message",
            `New Message received on ${channel?.name} channel`,
          );

          if (userDriver) {
            const unreadCount = await MessageStaff.count({
              where: {
                driverId: userDriver.userProfileId,
                status: "un-read",
                type: "chat",
                staffId: user.id,
              },
            });
            io.to(isSocket.id).emit(
              "notification_user_id",
              `${userDriver.userProfileId}`,
            );
            const groupUsers: any = await GroupUser.findAll({
              where: {
                userProfileId: userDriver.userProfileId,
                status: "active",
              },
              include: [
                {
                  model: Group,
                  where: {
                    type: "truck",
                  },
                },
              ],
            });
            const getTruckNumbers = await Promise.all(
              groupUsers.map((e: any) => e.Group.name),
            );

            const newObj = {
              ...userDriver.dataValues,
              unreadCount: unreadCount,
              assginTrucks: getTruckNumbers?.join(","),
            };
            io.to(isSocket.id).emit(
              "notification_new_message_with_user",
              newObj,
            );
          }

          io.to(isSocket.id).emit("new_message_count_update_staff", {
            channelId: message?.channelId,
            userId: message?.userProfileId,
            message,
            sent_message_count: 1,
          });
        }
      }
    }),
  );
}

export async function driverMessageQueueProcess(
  io: Server,
  socket: ActingSocket,
  messageId: string,
  body: string,
  url: string | null,
  channelId: string,
  thumbnail: string | null,
  r_message_id: string | null,
  url_upload_type?: string,
  messageTimestampUtc?: String,
) {
  const messageSave = await Message.create({
    channelId: channelId,
    userProfileId: socket?.user?.id,
    groupId: socket?.user?.truck_group_id || null,
    body,
    messageDirection: "R",
    deliveryStatus: "sent",
    messageTimestampUtc: messageTimestampUtc || new Date(),
    senderId: socket?.user?.id,
    isRead: false,
    status: "sent",
    url: url,
    thumbnail: thumbnail || null,
    reply_message_id: r_message_id || null,
    url_upload_type: url_upload_type || "with-out-media",
    temp_id: messageId,
  });
  if (url && url_upload_type !== "not-upload" && url_upload_type !== "local") {
    enqueueDocumentAnalysis(messageSave.id);
  }
  const message = await Message.findOne({
    where: {
      id: messageSave.id,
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
            include: [
              {
                model: User,
                as: "user",
              },
            ],
          },
        ],
      },
      {
        model: UserProfile,
        as: "sender",
        attributes: ["id", "username", "isOnline"],
        include: [
          {
            model: User,
            as: "user",
          },
        ],
      },
    ],
  });
  if (message) {
    const utcTime = moment.utc().toDate();
    const openStaffChatIds: string[] = [];
    //Find Active Driver With Channel
    let isCheckAnyStaffOpenChat = 0;

    const promises = Object.entries(global.staffOpenChat).map(
      async ([staffId, e]) => {
        const isSocket = global.userSockets[staffId];

        if (e.channelId === channelId && socket?.user?.id === e.userId) {
          if (isSocket) {
            await retry(
              async () => {
                await MessageStaff.create({
                  messageId: messageSave.id,
                  staffId: staffId,
                  driverId: socket?.user?.id,
                  status: "read",
                  type: "chat",
                });
              },
              {
                retries: 3,
                onRetry: (err) => {
                  if (
                    err instanceof Error &&
                    (err as any).original?.code === "ER_LOCK_DEADLOCK"
                  ) {
                    console.warn("Deadlock detected, retrying...");
                  } else {
                    throw err;
                  }
                },
              },
            );
            await message?.update(
              {
                deliveryStatus: "seen",
              },
              {
                where: {
                  id: messageSave.id,
                },
              },
            );

            isCheckAnyStaffOpenChat += 1;
            io.to(isSocket.id).emit(
              SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL,
              message,
            );
          }
        } else {
          if (e.channelId !== channelId) {
            if (isSocket) {
              // const channel = await Channel.findByPk(message?.channelId);
              io.to(isSocket.id).emit(
                "notification_new_message",
                `New Message received by  ${message?.dataValues.sender.username}`,
              );
              io.to(isSocket.id).emit(
                "notification_user_id",
                `${message.userProfileId}`,
              );
              await UserChannel.update(
                {
                  sent_message_count: Sequelize.literal(
                    "sent_message_count + 1",
                  ),
                },
                {
                  where: {
                    userProfileId: socket?.user?.id, // The user you want to update
                    channelId: channelId, // The channel to target
                  },
                },
              );
              isCheckAnyStaffOpenChat += 1;
            }
          } else {
            if (isSocket) {
              io.to(isSocket.id).emit("new_message_count_update_staff", {
                channelId: message?.channelId,
                userId: message?.userProfileId,
                message,
                sent_message_count: 1,
              });
              await UserChannel.update(
                {
                  sent_message_count: Sequelize.literal(
                    "sent_message_count + 1",
                  ),
                },
                {
                  where: {
                    userProfileId: socket?.user?.id, // The user you want to update
                    channelId: channelId, // The channel to target
                  },
                },
              );
              io.to(isSocket.id).emit(
                "notification_new_message",
                `New Message received First`,
              );
              io.to(isSocket.id).emit(
                "notification_user_id",
                `${message.userProfileId}`,
              );
              isCheckAnyStaffOpenChat += 1;
            }
          }
        }
      },
    );

    await Promise.all(promises);
    const isDriverSocket = global.userSockets[socket?.user?.id!];
    if (isDriverSocket) {
      io.to(isDriverSocket?.id).emit("update_queue_message_driver", {
        channelId: channelId,
        oldMessageId: messageId,
        message: message,
      });
    } else {
      await message?.update({
        status: "queue",
        temp_id: messageId,
      });
    }
    if (isCheckAnyStaffOpenChat === 0) {
      await UserChannel.update(
        {
          sent_message_count: Sequelize.literal("sent_message_count + 1"),
        },
        {
          where: {
            userProfileId: socket?.user?.id,
            channelId: channelId,
          },
        },
      );
    }

    if (isCheckAnyStaffOpenChat == 0) {
      const newPromise = Object.entries(global.staffActiveChannel).map(
        async ([staffId, el]) => {
          const isSocket = global.userSockets[staffId];

          await retry(
            async () => {
              await MessageStaff.findOrCreate({
                where: {
                  messageId: messageSave.id,
                  staffId: staffId,
                  driverId: socket?.user?.id,
                },
                defaults: {
                  messageId: messageSave.id,
                  staffId: staffId,
                  driverId: socket?.user?.id,
                  status: "un-read",
                },
              });
            },
            {
              retries: 3,
              onRetry: (err) => {
                if (
                  err instanceof Error &&
                  (err as any).original?.code === "ER_LOCK_DEADLOCK"
                ) {
                  console.warn("Deadlock detected, retrying...");
                } else {
                  throw err;
                }
              },
            },
          );

          if (el.role == "staff" && el.channelId == channelId) {
            if (isSocket) {
              io.to(isSocket?.id).emit("new_message_count_update_staff", {
                channelId: message?.channelId,
                userId: message?.userProfileId,
                message,
              });

              io.to(isSocket?.id).emit(
                "notification_new_message",
                `New Message received second`,
              );
            }
          } else {
            if (el.role == "staff" && el.channelId != channelId) {
              // const channel = await Channel.findByPk(message?.channelId);
              if (isSocket) {
                io.to(isSocket?.id).emit(
                  "notification_new_message",
                  `New Message received by  ${message?.dataValues.sender.username}`,
                );
              }
            }
          }
        },
      );
      await Promise.all(newPromise);
    }

    await UserChannel.update(
      {
        last_message_id: message?.id,
        last_message_utc: utcTime,
      },
      {
        where: {
          userProfileId: socket?.user?.id,
          channelId: channelId,
        },
      },
    );

    if (socket?.user?.truck_group_id) {
      await Group.update(
        {
          message_count: Sequelize.literal("COALESCE(message_count, 0) + 1"),
          last_message_id: message?.id,
        },
        {
          where: {
            id: socket?.user?.truck_group_id,
          },
        },
      );
      Object.entries(global.staffOpenTruckGroup).forEach(([staffId, e]) => {
        if (
          e.channelId === channelId &&
          socket?.user?.truck_group_id == e.groupId
        ) {
          const isSocket = global.userSockets[staffId];

          if (isSocket) {
            io.to(isSocket.id).emit("receive_message_group_truck", message);
          }
        }
      });
    }
  }

  const findChannel = await Channel.findOne({
    where: {
      id: channelId,
    },
  });

  notificationQueue.add({
    title: "",
    body,
    channel_id: channelId,
    userId: socket.user?.id,
    userName: `${findChannel?.name}`,
    staffId: socket?.user?.id,
    messageId: messageSave.id,
  });

  const roleId = await Role.findAll({ where: { name: STAFF_ROLES } });

  const channel = await Channel.findByPk(channelId);

  const users = await UserProfile.findAll({
    where: {
      role_id: roleId.map((r) => r.id),
      // device_token: {
      //   [Op.ne]: null,
      // },
    },
  });

  const userDriver = await UserChannel.findOne({
    where: {
      userProfileId: message?.userProfileId,
      channelId: message?.channelId,
    },
    include: [
      {
        model: UserProfile,
        attributes: {
          exclude: ["password"],
        },
        include: [
          {
            model: User,
            as: "user",
            where: {
              status: "active",
            },
          },
        ],
      },
      {
        model: Message,
        as: "last_message",
      },
    ],
  });

  await Promise.all(
    users.map(async (user) => {
      if (user) {
        const isSocket = global.userSockets[user.id];
        if (isSocket) {
          io.to(isSocket.id).emit(
            "notification_new_message",
            `New Message received on ${channel?.name} channel`,
          );
          if (userDriver) {
            const unreadCount = await MessageStaff.count({
              where: {
                driverId: userDriver.userProfileId,
                status: "un-read",
                type: "chat",
                staffId: user.id,
              },
            });
            const groupUsers: any = await GroupUser.findAll({
              where: {
                userProfileId: userDriver.userProfileId,
                status: "active",
              },
              include: [
                {
                  model: Group,
                  where: {
                    type: "truck",
                  },
                },
              ],
            });
            const getTruckNumbers = await Promise.all(
              groupUsers.map((e: any) => e.Group.name),
            );

            const newObj = {
              ...userDriver.dataValues,
              unreadCount: unreadCount,
              assginTrucks: getTruckNumbers?.join(","),
            };
            io.to(isSocket.id).emit(
              "notification_new_message_with_user",
              newObj,
            );
            io.to(isSocket.id).emit(
              "notification_user_id",
              `${userDriver.userProfileId}`,
            );
          }

          io.to(isSocket.id).emit("new_message_count_update_staff", {
            channelId: message?.channelId,
            userId: message?.userProfileId,
            message,
            sent_message_count: 1,
          });
        }
      }
    }),
  );
}

export async function messageToChannelToUser(
  io: Server,
  socket: ActingSocket,
  body: string,
  url: string | null,
  channelId: string,
  thumbnail: string | null,
  r_message_id: string | null,
  url_upload_type?: string,
) {
  const findUserChannel = global.driverOpenChat.find(
    (e) => e.driverId == socket?.user?.id,
  );
  if (findUserChannel) {
    const messageSave = await Message.create({
      channelId: findUserChannel.channelId || channelId,
      userProfileId: socket?.user?.id,
      groupId: socket?.user?.truck_group_id || null,
      body,
      messageDirection: "R",
      deliveryStatus: "sent",
      messageTimestampUtc: new Date(),
      senderId: socket?.user?.id,
      isRead: false,
      status: "sent",
      url: url,
      thumbnail: thumbnail || null,
      reply_message_id: r_message_id || null,
      url_upload_type: url_upload_type || "with-out-media",
    });
    if (url && url_upload_type !== "not-upload" && url_upload_type !== "local") {
      enqueueDocumentAnalysis(messageSave.id);
    }
    const message = await Message.findOne({
      where: {
        id: messageSave.id,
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
              include: [
                {
                  model: User,
                  as: "user",
                },
              ],
            },
          ],
        },
        {
          model: UserProfile,
          as: "sender",
          attributes: ["id", "username", "isOnline"],
          include: [
            {
              model: User,
              as: "user",
            },
          ],
        },
      ],
    });
    if (message) {
      const utcTime = moment.utc().toDate();
      const openStaffChatIds: string[] = [];
      //Find Active Driver With Channel
      let isCheckAnyStaffOpenChat = 0;

      const promises = Object.entries(global.staffOpenChat).map(
        async ([staffId, e]) => {
          const isSocket = global.userSockets[staffId];

          if (
            e.channelId === (findUserChannel.channelId || channelId) &&
            socket?.user?.id === e.userId
          ) {
            if (isSocket) {
              await retry(
                async () => {
                  await MessageStaff.create({
                    messageId: messageSave.id,
                    staffId: staffId,
                    driverId: socket?.user?.id,
                    status: "read",
                    type: "chat",
                  });
                },
                {
                  retries: 3,
                  onRetry: (err) => {
                    if (
                      err instanceof Error &&
                      (err as any).original?.code === "ER_LOCK_DEADLOCK"
                    ) {
                      console.warn("Deadlock detected, retrying...");
                    } else {
                      throw err;
                    }
                  },
                },
              );

              await message?.update(
                {
                  deliveryStatus: "seen",
                },
                {
                  where: {
                    id: messageSave.id,
                  },
                },
              );

              isCheckAnyStaffOpenChat += 1;
              io.to(isSocket.id).emit(
                SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL,
                message,
              );
            }
          } else {
            if (e.channelId !== findUserChannel.channelId) {
              if (isSocket) {
                // const channel = await Channel.findByPk(message?.channelId);
                io.to(isSocket.id).emit(
                  "notification_new_message",
                  `New Message received on  ${message?.dataValues.sender.username}  channel 1`,
                );
                io.to(isSocket.id).emit(
                  "notification_user_id",
                  `${message.userProfileId}`,
                );
                await UserChannel.update(
                  {
                    sent_message_count: Sequelize.literal(
                      "sent_message_count + 1",
                    ),
                  },
                  {
                    where: {
                      userProfileId: socket?.user?.id, // The user you want to update
                      channelId: findUserChannel.channelId, // The channel to target
                    },
                  },
                );
                isCheckAnyStaffOpenChat += 1;
              }
            } else {
              if (isSocket) {
                // io.to(isSocket.id).emit("new_message_count_update_staff", {
                //   channelId: message?.channelId,
                //   userId: message?.userProfileId,
                //   message,
                //   sent_message_count: 1,
                // });
                await UserChannel.update(
                  {
                    sent_message_count: Sequelize.literal(
                      "sent_message_count + 1",
                    ),
                  },
                  {
                    where: {
                      userProfileId: socket?.user?.id,
                      channelId: findUserChannel.channelId,
                    },
                  },
                );
                io.to(isSocket.id).emit(
                  "notification_new_message",
                  `New Message received`,
                );
                io.to(isSocket.id).emit(
                  "notification_user_id",
                  `${message.userProfileId}`,
                );
                isCheckAnyStaffOpenChat += 1;
              }
            }
          }
        },
      );

      await Promise.all(promises);
      io.to(socket?.id).emit(SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL, message);
      if (isCheckAnyStaffOpenChat === 0) {
        await UserChannel.update(
          {
            sent_message_count: Sequelize.literal("sent_message_count + 1"),
          },
          {
            where: {
              userProfileId: socket?.user?.id,
              channelId: findUserChannel.channelId,
            },
          },
        );
      }

      if (isCheckAnyStaffOpenChat == 0) {
        const newPromise = Object.entries(global.staffActiveChannel).map(
          async ([staffId, el]) => {
            const isSocket = global.userSockets[staffId];

            await retry(
              async () => {
                await MessageStaff.findOrCreate({
                  where: {
                    messageId: messageSave.id,
                    staffId: staffId,
                    driverId: socket?.user?.id,
                  },
                  defaults: {
                    messageId: messageSave.id,
                    staffId: staffId,
                    driverId: socket?.user?.id,
                    status: "un-read",
                  },
                });
              },
              {
                retries: 3,
                onRetry: (err) => {
                  if (
                    err instanceof Error &&
                    (err as any).original?.code === "ER_LOCK_DEADLOCK"
                  ) {
                    console.warn("Deadlock detected, retrying...");
                  } else {
                    throw err;
                  }
                },
              },
            );

            if (
              el.role == "staff" &&
              el.channelId == findUserChannel.channelId
            ) {
              if (isSocket) {
                // io.to(isSocket?.id).emit("new_message_count_update_staff", {
                //   channelId: message?.channelId,
                //   userId: message?.userProfileId,
                //   message,
                // });
                // io.to(isSocket?.id).emit(
                //   "notification_new_message",
                //   `New Message received `
                // );
              }
            } else {
              if (
                el.role == "staff" &&
                el.channelId != findUserChannel.channelId
              ) {
                // const channel = await Channel.findByPk(message?.channelId);
                if (isSocket) {
                  io.to(isSocket?.id).emit(
                    "notification_new_message",
                    `New Message received by ${message?.dataValues.sender.username} `,
                  );
                  io.to(isSocket.id).emit(
                    "notification_user_id",
                    `${message.userProfileId}`,
                  );
                }
              }
            }
          },
        );
        await Promise.all(newPromise);
      }

      await UserChannel.update(
        {
          last_message_id: message?.id,
          last_message_utc: utcTime,
        },
        {
          where: {
            userProfileId: socket?.user?.id,
            channelId: findUserChannel.channelId,
          },
        },
      );
      if (socket?.user?.truck_group_id) {
        await Group.update(
          {
            message_count: Sequelize.literal("COALESCE(message_count, 0) + 1"),
            last_message_id: message?.id,
          },
          {
            where: {
              id: socket?.user?.truck_group_id,
            },
          },
        );
        Object.entries(global.staffOpenTruckGroup).forEach(([staffId, e]) => {
          if (
            e.channelId === channelId &&
            socket?.user?.truck_group_id == e.groupId
          ) {
            const isSocket = global.userSockets[staffId];

            if (isSocket) {
              io.to(isSocket.id).emit("receive_message_group_truck", message);
            }
          }
        });
      }
    }
    notificationQueue.add({
      title: "",
      body,
      channel_id: channelId,
      userId: findUserChannel.driverId,
      userName: `${findUserChannel.name}`,
      staffId: socket?.user?.id,
      messageId: messageSave.id,
    });

    const roleId = await Role.findAll({ where: { name: STAFF_ROLES } });

    // const channel = await Channel.findByPk(channelId);

    const users = await UserProfile.findAll({
      where: {
        role_id: roleId.map((r) => r.id),
        // device_token: {
        //   [Op.ne]: null,
        // },
      },
    });

    const userDriver = await UserChannel.findOne({
      where: {
        userProfileId: message?.userProfileId,
        channelId: message?.channelId,
      },
      include: [
        {
          model: UserProfile,
          attributes: {
            exclude: ["password"],
          },
          include: [
            {
              model: User,
              as: "user",
              where: {
                status: "active",
              },
            },
          ],
        },
        {
          model: Message,
          as: "last_message",
        },
      ],
    });

    await Promise.all(
      users.map(async (user) => {
        if (user) {
          const isSocket = global.userSockets[user.id];
          if (isSocket) {
            io.to(isSocket.id).emit(
              "notification_new_message",
              `New Message received by ${message?.dataValues.sender.username}`,
            );
            if (userDriver) {
              const unreadCount = await MessageStaff.count({
                where: {
                  driverId: userDriver.userProfileId,
                  status: "un-read",
                  type: "chat",
                  staffId: user.id,
                },
              });
              io.to(isSocket.id).emit(
                "notification_user_id",
                `${userDriver.userProfileId}`,
              );
              const groupUsers: any = await GroupUser.findAll({
                where: {
                  userProfileId: userDriver.userProfileId,
                  status: "active",
                },
                include: [
                  {
                    model: Group,
                    where: {
                      type: "truck",
                    },
                  },
                ],
              });
              const getTruckNumbers = await Promise.all(
                groupUsers.map((e: any) => e.Group.name),
              );

              const newObj = {
                ...userDriver.dataValues,
                unreadCount: unreadCount,
                assginTrucks: getTruckNumbers?.join(","),
              };
              io.to(isSocket.id).emit(
                "notification_new_message_with_user",
                newObj,
              );
            }

            io.to(isSocket.id).emit("new_message_count_update_staff", {
              channelId: message?.channelId,
              userId: message?.userProfileId,
              message,
              sent_message_count: 1,
            });
          }
        }
      }),
    );
  }
}

//Message To Driver

export async function messageToDriverByForward(
  io: Server,
  socket: CustomSocket,
  userIds: string[],
  body: string,
  direction: string,
  url: string | null,
  thumbnail: string | null,
  url_upload_type?: string,
) {
  const findStaffActiveChannel = global.staffActiveChannel[socket?.user?.id!];

  await Promise.all(
    userIds?.map(async (userId) => {
      const findDriverSocket = global.driverOpenChat.find(
        (driver) => driver?.driverId === userId,
      );

      const messageSave = await Message.create({
        channelId: findStaffActiveChannel?.channelId,
        userProfileId: userId,
        body,
        messageDirection: direction,
        deliveryStatus: "sent",
        messageTimestampUtc: new Date(),
        senderId: socket?.user?.id,
        isRead: false,
        status: "queue",
        url: url || null,
        thumbnail: thumbnail || null,
        reply_message_id: null,
        url_upload_type: url_upload_type || "with-out-media",
      });
      const message = await Message.findOne({
        where: {
          id: messageSave.id,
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
                include: [
                  {
                    model: User,
                    as: "user",
                  },
                ],
              },
            ],
          },
          {
            model: UserProfile,
            as: "sender",
            attributes: ["id", "username", "isOnline"],
          },
        ],
      });
      //Check Before send driver active room channel
      const isDriverSocket = global.userSockets[findDriverSocket?.driverId!];
      const isUser = await UserProfile.findOne({
        where: {
          id: userId,
        },
      });
      if (
        findDriverSocket &&
        findDriverSocket?.channelId == findStaffActiveChannel?.channelId
      ) {
        if (isDriverSocket) {
          await message?.update(
            {
              deliveryStatus: "seen",
              status: "sent",
            },
            {
              where: {
                id: messageSave.id,
              },
            },
          );
          io.to(isDriverSocket?.id).emit(
            SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL,
            message,
          );
        }
      } else {
        if (isDriverSocket) {
          io.to(isDriverSocket?.id).emit("update_user_channel_list", message);
          io.to(isDriverSocket?.id).emit(
            "new_message_count_update",
            message?.channelId,
          );
          // const isUser = await UserProfile.findOne({
          //   where: {
          //     id: userId,
          //   },
          // });
          if (isUser) {
            if (isUser.device_token) {
              const isChannel = await Channel.findByPk(
                findStaffActiveChannel?.channelId,
              );

              const messageCount = await UserChannel.sum(
                "recieve_message_count",
                {
                  where: {
                    userProfileId: userId,
                  },
                },
              );

              const userGroupsCount = await GroupUser.sum("message_count", {
                where: { userProfileId: userId },
              });

              await sendNotificationToDevice(isUser.device_token, {
                title: isChannel?.name || "",
                badge: messageCount + userGroupsCount,
                body: body,
                data: {
                  channelId: isChannel?.id,

                  type: "NEW MESSAGE",
                  title: isChannel?.name,
                },
              });
            }
          }
        } else {
          // const isUser = await UserProfile.findOne({
          //   where: {
          //     id: userId,
          //   },
          // });
          if (isUser) {
            if (isUser.device_token) {
              const isChannel = await Channel.findByPk(
                findStaffActiveChannel?.channelId,
              );
              const messageCount = await UserChannel.sum(
                "recieve_message_count",
                {
                  where: {
                    userProfileId: userId,
                  },
                },
              );

              const userGroupsCount = await GroupUser.sum("message_count", {
                where: { userProfileId: userId },
              });
              await sendNotificationToDevice(isUser.device_token, {
                title: isChannel?.name || "",
                badge: messageCount + userGroupsCount,
                body: body,
                data: {
                  channelId: isChannel?.id,

                  type: "NEW MESSAGE",
                  title: isChannel?.name,
                },
              });
            }
          }
        }

        await UserChannel.update(
          {
            recieve_message_count: Sequelize.literal(
              "recieve_message_count + 1",
            ),
          },
          {
            where: {
              userProfileId: userId, // The user you want to update
              channelId: findStaffActiveChannel?.channelId, // The channel to target
            },
          },
        );
      }
      const utcTime = moment.utc().toDate();

      await UserChannel.update(
        {
          last_message_id: message?.id,
          last_message_utc: utcTime,
        },
        {
          where: {
            userProfileId: userId,
            channelId: findStaffActiveChannel?.channelId,
          },
        },
      );
      //Return Message To Staff After Store

      Object.entries(global.staffOpenChat).forEach(([staffId, e]) => {
        if (e.channelId === findStaffActiveChannel?.channelId) {
          const isSocket = global.userSockets[staffId]; // Use staffId as the identifier

          if (isSocket) {
            io.to(isSocket.id).emit(
              "notification_forward_message",
              `Message forwarded to ${isUser?.username} successfully`,
            );
          }
        }
      });
    }),
  );
}


export async function messageToDriver(
  io: Server,
  socket: ActingSocket,
  userId: string,
  body: string,
  direction: string,
  url: string | null,
  thumbnail: string | null,
  r_message_id: string | null,
  url_upload_type?: string,
  isBroadcastMessage?: boolean,
  // From the server (the send-message API as "System Generated"): no staff socket to read the open channel from
  opts: { channelId?: string | null } = {},
) {
  const staffChannel = global.staffActiveChannel[socket?.user?.id!];
  const findStaffActiveChannel = { channelId: staffChannel?.channelId || opts.channelId || undefined };
  const fromServer = !staffChannel?.channelId && !!opts.channelId;

  const findDriverSocket = global.driverOpenChat.find(
    (driver) => driver?.driverId === userId,
  );

  const messageSave = await Message.create({
    channelId: findStaffActiveChannel?.channelId,
    userProfileId: userId,
    body,
    messageDirection: direction,
    deliveryStatus: "sent",
    messageTimestampUtc: new Date(),
    senderId: socket?.user?.id,
    isRead: false,
    status: "queue",
    url: url || null,
    thumbnail: thumbnail || null,
    reply_message_id: r_message_id || null,
    url_upload_type: url ?  "server" : "with-out-media",
    isBroadcastMessage: isBroadcastMessage || false,
  });
  const message = await Message.findOne({
    where: {
      id: messageSave.id,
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
            include: [
              {
                model: User,
                as: "user",
              },
            ],
          },
        ],
      },
      {
        model: UserProfile,
        as: "sender",
        attributes: ["id", "username", "isOnline"],
      },
    ],
  });
  //Check Before send driver active room channel
  const isDriverSocket = global.userSockets[findDriverSocket?.driverId!];

  if (
    findDriverSocket &&
    findDriverSocket?.channelId == findStaffActiveChannel?.channelId
  ) {
    if (isDriverSocket) {
      await message?.update(
        {
          deliveryStatus: "seen",
          status: "sent",
        },
        {
          where: {
            id: messageSave.id,
          },
        },
      );
      io.to(isDriverSocket?.id).emit(
        SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL,
        message,
      );
    }
  } else {
    if (isDriverSocket) {
      io.to(isDriverSocket?.id).emit("update_user_channel_list", message);
      io.to(isDriverSocket?.id).emit(
        "new_message_count_update",
        message?.channelId,
      );
      const isUser = await UserProfile.findOne({
        where: {
          id: userId,
        },
      });
      if (isUser) {
        if (isUser.device_token) {
          const isChannel = await Channel.findByPk(
            findStaffActiveChannel?.channelId,
          );

          const messageCount = await UserChannel.sum("recieve_message_count", {
            where: {
              userProfileId: userId,
            },
          });

          const userGroupsCount = await GroupUser.sum("message_count", {
            where: { userProfileId: userId },
          });

          await sendNotificationToDevice(isUser.device_token, {
            title: isChannel?.name || "",
            badge: messageCount + userGroupsCount,
            body: body,
            data: {
              channelId: isChannel?.id,

              type: "NEW MESSAGE",
              title: isChannel?.name,
            },
          });
        }
      }
    } else {
      const isUser = await UserProfile.findOne({
        where: {
          id: userId,
        },
      });
      if (isUser) {
        if (isUser.device_token) {
          const isChannel = await Channel.findByPk(
            findStaffActiveChannel?.channelId,
          );
          const messageCount = await UserChannel.sum("recieve_message_count", {
            where: {
              userProfileId: userId,
            },
          });

          const userGroupsCount = await GroupUser.sum("message_count", {
            where: { userProfileId: userId },
          });
          await sendNotificationToDevice(isUser.device_token, {
            title: isChannel?.name || "",
            badge: messageCount + userGroupsCount,
            body: body,
            data: {
              channelId: isChannel?.id,

              type: "NEW MESSAGE",
              title: isChannel?.name,
            },
          });
        }
      }
    }

    await UserChannel.update(
      {
        recieve_message_count: Sequelize.literal("recieve_message_count + 1"),
      },
      {
        where: {
          userProfileId: userId, // The user you want to update
          channelId: findStaffActiveChannel?.channelId, // The channel to target
        },
      },
    );
  }
  const utcTime = moment.utc().toDate();

  await UserChannel.update(
    {
      last_message_id: message?.id,
      last_message_utc: utcTime,
    },
    {
      where: {
        userProfileId: userId,
        channelId: findStaffActiveChannel?.channelId,
      },
    },
  );
  //Return Message To Staff After Store
  Object.entries(global.staffOpenChat).forEach(([staffId, e]) => {
    // A server send has no sender looking at the chat: only staff who have THIS driver's chat open see it live
    if (e.channelId === findStaffActiveChannel?.channelId && (!fromServer || e.userId === userId)) {
      const isSocket = global.userSockets[staffId]; // Use staffId as the identifier

      if (isSocket) {
        io.to(isSocket.id).emit(
          SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL,
          message,
        );
      }
    }
  });
  return message;
}

//Message To Driver

export async function broadcastMessageToDriver(
  io: Server,
  senderId: string,
  userId: string,
  body: string,
  url: string | null,
 
) {
  const findStaffActiveChannel = global.staffActiveChannel[senderId];

  const findDriverSocket = global.driverOpenChat.find(
    (driver) => driver?.driverId === userId,
  );

  const messageSave = await Message.create({
    channelId: findStaffActiveChannel?.channelId,
    userProfileId: userId,
    body,
    messageDirection: "S",
    deliveryStatus: "sent",
    messageTimestampUtc: new Date(),
    senderId: senderId,
    isRead: false,
    status: "queue",
    url: url || null,
    thumbnail:  null,
    reply_message_id: null,
    url_upload_type: url ? "server" : "with-out-media",
    isBroadcastMessage: true,
  });
  const message = await Message.findOne({
    where: {
      id: messageSave.id,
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
            include: [
              {
                model: User,
                as: "user",
              },
            ],
          },
        ],
      },
      {
        model: UserProfile,
        as: "sender",
        attributes: ["id", "username", "isOnline"],
      },
    ],
  });
  //Check Before send driver active room channel
  const isDriverSocket = global.userSockets[findDriverSocket?.driverId!];

  if (
    findDriverSocket &&
    findDriverSocket?.channelId == findStaffActiveChannel?.channelId
  ) {
    if (isDriverSocket) {
      await message?.update(
        {
          deliveryStatus: "seen",
          status: "sent",
        },
        {
          where: {
            id: messageSave.id,
          },
        },
      );
      io.to(isDriverSocket?.id).emit(
        SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL,
        message,
      );
    }
  } else {
    if (isDriverSocket) {
      io.to(isDriverSocket?.id).emit("update_user_channel_list", message);
      io.to(isDriverSocket?.id).emit(
        "new_message_count_update",
        message?.channelId,
      );
      const isUser = await UserProfile.findOne({
        where: {
          id: userId,
        },
      });
      if (isUser) {
        if (isUser.device_token) {
          const isChannel = await Channel.findByPk(
            findStaffActiveChannel?.channelId,
          );

          const messageCount = await UserChannel.sum("recieve_message_count", {
            where: {
              userProfileId: userId,
            },
          });

          const userGroupsCount = await GroupUser.sum("message_count", {
            where: { userProfileId: userId },
          });

          await sendNotificationToDevice(isUser.device_token, {
            title: isChannel?.name || "",
            badge: messageCount + userGroupsCount,
            body: body,
            data: {
              channelId: isChannel?.id,

              type: "NEW MESSAGE",
              title: isChannel?.name,
            },
          });
        }
      }
    } else {
      const isUser = await UserProfile.findOne({
        where: {
          id: userId,
        },
      });
      if (isUser) {
        if (isUser.device_token) {
          const isChannel = await Channel.findByPk(
            findStaffActiveChannel?.channelId,
          );
          const messageCount = await UserChannel.sum("recieve_message_count", {
            where: {
              userProfileId: userId,
            },
          });

          const userGroupsCount = await GroupUser.sum("message_count", {
            where: { userProfileId: userId },
          });
          await sendNotificationToDevice(isUser.device_token, {
            title: isChannel?.name || "",
            badge: messageCount + userGroupsCount,
            body: body,
            data: {
              channelId: isChannel?.id,

              type: "NEW MESSAGE",
              title: isChannel?.name,
            },
          });
        }
      }
    }

    await UserChannel.update(
      {
        recieve_message_count: Sequelize.literal("recieve_message_count + 1"),
      },
      {
        where: {
          userProfileId: userId, // The user you want to update
          channelId: findStaffActiveChannel?.channelId, // The channel to target
        },
      },
    );
  }
  const utcTime = moment.utc().toDate();

  await UserChannel.update(
    {
      last_message_id: message?.id,
      last_message_utc: utcTime,
    },
    {
      where: {
        userProfileId: userId,
        channelId: findStaffActiveChannel?.channelId,
      },
    },
  );
  //Return Message To Staff After Store
  Object.entries(global.staffOpenChat).forEach(([staffId, e]) => {
    if (e.channelId === findStaffActiveChannel?.channelId) {
      const isSocket = global.userSockets[staffId]; // Use staffId as the identifier

      if (isSocket) {
        io.to(isSocket.id).emit(
          SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL,
          message,
        );
      }
    }
  });
}
export async function messageToMultipleDrivers(
  io: Server,
  socket: CustomSocket,
  userIds: string,
  body: string,
  direction: string,
  url: string | null,
  thumbnail: string | null,
  r_message_id: string | null,
  url_upload_type?: string,
) {
  try {
    const broadcastMessageLog = await BroadcastMessageLog.create({
      body,
      url: url || null,
    }); 
    const entries = JSON.parse(userIds || "[]").map((userId: string) => ({
      broadcast_message_log_id: broadcastMessageLog.id,
      sender_id: socket?.user?.id,
      user_id: userId,
      body,
      url: url || null,
      status: "pending" as "pending",
    }));
    await BroadcastMessage.bulkCreate(entries);
    await BroadcastMessageLog.update(
      { totalMessages: entries.length },
      { where: { id: broadcastMessageLog.id } },
    );
  } catch (error) {
    console.error("Broadcast insert error:", error);
  }
}
export async function messageToDriverByTruckGroup(
  io: Server,
  socket: ActingSocket,
  userId: string,
  groupId: string,
  body: string,
  direction: string,
  url: string | null,
  thumbnail: string | null,
  url_upload_type?: string,
  reply_message_id?: string | null,
  // From the server (a load sent to the truck chat): no staff socket to read the open channel from
  opts: { channelId?: string | null; automated?: boolean } = {},
) {
  const staffChannel = global.staffActiveChannel[socket?.user?.id!];
  const findStaffActiveChannel = { channelId: staffChannel?.channelId || opts.channelId || undefined };
  const automated = opts.automated ? { is_automated: true } : {};

  const utcTime = moment.utc().toDate();
  let userIds: String[] = [];
  if (userId.length == 0) {
    const users = await GroupUser.findAll({
      where: {
        groupId: groupId,
      },
    });
    users.forEach((item) => {
      userIds.push(item.dataValues.userProfileId);
    });
  } else {
    userIds = userId.split(",");
  }
  let idsf: any = "";
  const group_message = await GroupMessage.create({
    groupId: groupId,
    body: body,
    senderId: socket?.user?.id,
    deliveryStatus: "sent",
    messageTimestampUtc: utcTime,
    url: url || null,
    thumbnail: thumbnail || null,
    url_upload_type: "server" ,
  });
  const newSaveStaff = await Message.create({
    channelId: findStaffActiveChannel?.channelId,
    groupId: groupId,
    userProfileId: socket?.user?.id,
    body,
    messageDirection: direction,
    deliveryStatus: "sent",
    messageTimestampUtc: utcTime,
    senderId: socket?.user?.id,
    isRead: false,
    status: "sent",
    url: url || null,
    type: "default",
    thumbnail: thumbnail || null,
    url_upload_type: url_upload_type || "server",
    reply_message_id: reply_message_id || null,
    ...automated,
  });
  let isSendToStaff = false;

  Object.entries(global.staffOpenTruckGroup).forEach(([staffId, e]) => {
    if (
      e.channelId === findStaffActiveChannel?.channelId &&
      groupId == e.groupId
    ) {
      const isSocket = global.userSockets[staffId];

      if (isSocket) {
        io.to(isSocket.id).emit(
          SocketEvents.RECEIVE_MESSAGE_BY_GROUP,
          group_message,
        );
        io.to(isSocket.id).emit("receive_message_group_truck", newSaveStaff);
        isSendToStaff = true;
      }
    }
  });
  if (isSendToStaff == false) {
    const isSocket = global.userSockets[socket?.user?.id!];
    console.log("isSocket", socket?.user);
    if (isSocket) {
      io.to(isSocket.id).emit(
        SocketEvents.RECEIVE_MESSAGE_BY_GROUP,
        group_message,
      );
      io.to(isSocket.id).emit("receive_message_group_truck", newSaveStaff);
      io.sockets.emit("receive_message_group_truck", newSaveStaff);
      isSendToStaff = true;
    }
  }
  console.log("Channel_testing", isSendToStaff);
  for (const driverId of userIds || []) {
    const findDriverSocket = global.driverOpenChat.find(
      (driver) => driver?.driverId === driverId,
    );
    const messageSave = await Message.create({
      channelId: findStaffActiveChannel?.channelId,
      groupId: groupId,
      userProfileId: driverId,
      body,
      messageDirection: direction,
      deliveryStatus: "sent",
      messageTimestampUtc: utcTime,
      senderId: socket?.user?.id,
      isRead: false,
      status: "queue",
      url: url || null,
      type: "truck_group",
      thumbnail: thumbnail || null,
      url_upload_type: url_upload_type || "server",
      ...automated,
    });
    idsf = messageSave.id;
    const message = await Message.findOne({
      where: {
        id: messageSave.id,
      },
      include: {
        model: UserProfile,
        as: "sender",
        attributes: ["id", "username", "isOnline"],
      },
    });

    const groupT = await Group.findOne({
      where: {
        id: groupId,
      },
      include: [
        {
          model: GroupChannel,
          as: "group_channel",
        },
      ],
    });
    const group = groupT?.dataValues;

    const isDriverSocket = global.userSockets[findDriverSocket?.driverId!];
    const modifiedMessage = { ...message?.dataValues, group };
    // Process each driver and emit message or update database sequentially
    if (
      findDriverSocket &&
      findDriverSocket?.channelId == findStaffActiveChannel?.channelId
    ) {
      if (isDriverSocket) {
        await messageSave.update(
          {
            deliveryStatus: "seen",
            status: "sent",
          },
          {
            where: {
              id: messageSave.id,
            },
          },
        );
        io.to(isDriverSocket?.id).emit(
          SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL,
          modifiedMessage,
        );
      }
    } else {
      if (isDriverSocket) {
        io.to(isDriverSocket?.id).emit(
          "update_user_channel_list",
          modifiedMessage,
        );
        io.to(isDriverSocket?.id).emit(
          "new_message_count_update",
          message?.channelId,
        );
        const isUser = await UserProfile.findOne({
          where: {
            id: driverId,
          },
        });
        if (isUser && isUser.device_token) {
          const isChannel = await Channel.findByPk(
            findStaffActiveChannel?.channelId,
          );
          const messageCount = await UserChannel.sum("recieve_message_count", {
            where: {
              userProfileId: userId,
            },
          });

          const userGroupsCount = await GroupUser.sum("message_count", {
            where: { userProfileId: userId },
          });
          await sendNotificationToDevice(isUser.device_token, {
            title: isChannel?.name || "",
            badge: messageCount + userGroupsCount,
            body: body,
            data: {
              channelId: isChannel?.id,
              type: "NEW MESSAGE",
              title: isChannel?.name,
            },
          });
        }
      } else {
        const isUser = await UserProfile.findOne({
          where: {
            id: driverId,
          },
        });
        if (isUser && isUser.device_token) {
          const isChannel = await Channel.findByPk(
            findStaffActiveChannel?.channelId,
          );
          const messageCount = await UserChannel.sum("recieve_message_count", {
            where: {
              userProfileId: userId,
            },
          });

          const userGroupsCount = await GroupUser.sum("message_count", {
            where: { userProfileId: userId },
          });
          await sendNotificationToDevice(isUser.device_token, {
            title: isChannel?.name || "",
            badge: messageCount + userGroupsCount,
            body: body,
            data: {
              channelId: isChannel?.id,
              type: "NEW MESSAGE",
              title: isChannel?.name,
            },
          });
        }
      }

      await UserChannel.update(
        {
          recieve_message_count: Sequelize.literal("recieve_message_count + 1"),
        },
        {
          where: {
            userProfileId: driverId, // The user you want to update
            channelId: findStaffActiveChannel?.channelId, // The channel to target
          },
        },
      );
    }

    await UserChannel.update(
      {
        last_message_id: message?.id,
        last_message_utc: utcTime,
      },
      {
        where: {
          userProfileId: driverId,
          channelId: findStaffActiveChannel?.channelId,
        },
      },
    );
  }
  await Group.update(
    {
      last_message_id: idsf,
    },
    {
      where: {
        id: groupId,
      },
    },
  );
  return { staffMessage: newSaveStaff, groupMessage: group_message };
}

export async function deleteMessage(
  io: Server,
  socket: CustomSocket,
  messageId: string,
) {
  if (messageId) {
    const message = await Message.findByPk(messageId);
    if (message) {
      // if(message.url){
      //   await Media.destroy({
      //     where:{
      //       key:message.url
      //     }
      //   })
      // }
    }

    await Message.destroy({
      where: {
        id: messageId,
      },
    });
    // A driver's photo leaves the load's Paperwork (a load message's load is asked about by the app first)
    await forgetMessage(messageId).catch((e) => console.warn("[trips] forget message:", e?.message || e));

    io.to(socket.id).emit("delete_message", messageId);
  }
}

export async function pinMessage(
  io: Server,
  socket: CustomSocket,
  messageId: string,
  value: string,
  type: string,
) {
  if (messageId) {
    if (type == "driver") {
      await Message.update(
        {
          driverPin: value,
        },
        {
          where: {
            id: messageId,
          },
        },
      );
    } else {
      await Message.update(
        {
          staffPin: value,
        },
        {
          where: {
            id: messageId,
          },
        },
      );
    }

    io.to(socket.id).emit("pin_done", messageId, value, type);
    io.to(socket.id).emit("pin_done_web", { messageId, value, type });
  }
}

export async function unreadAllMessage(
  io: Server,
  socket: CustomSocket,
  channelId: string,
) {
  if (channelId) {
    await UserChannel.update(
      {
        recieve_message_count: 0,
      },
      {
        where: {
          channelId: channelId,
          userProfileId: socket?.user?.id,
        },
      },
    );
    await Message.update(
      {
        deliveryStatus: "seen",
      },
      {
        where: {
          channelId: channelId,
          userProfileId: socket?.user?.id,
          senderId: {
            [Op.ne]: socket?.user?.id,
          },
        },
      },
    );

    io.to(socket.id).emit("update_channel_message_count", channelId);
  }
}

export async function unreadAllStaffMessage(
  io: Server,
  socket: CustomSocket,
  chat_id: string,
  user_id: string,
  type: string,
) {
  // console.log(chat_id, user_id, type, "staff_message");
  if (chat_id) {
    const isPrivateChat = await PrivateChatMember.findOne({
      where: {
        id: chat_id,
      },
    });

    if (type == "reciverCount") {
      await isPrivateChat?.update({
        reciverCount: 0,
      });
    }

    if (type == "senderCount") {
      await isPrivateChat?.update({
        senderCount: 0,
      });
    }

    global.userSockets[socket.user?.id!].emit("staff_chat_count_decrement", {
      type: type,
      userId: user_id,
      chat_id: chat_id,
    });

    await Message.update(
      {
        deliveryStatus: "seen",
      },
      {
        where: {
          private_chat_id: chat_id,
          userProfileId: socket.user?.id,
        },
      },
    );

    const staffChatOpen = global.staff_open_staff_chat[user_id];
    if (staffChatOpen) {
      const staffSocket = global.userSockets[user_id];
      if (staffSocket) {
        staffSocket.emit("mark_all_message_seen", {
          user_id: socket?.user?.id,
          chat_id: chat_id,
        });
      }
    }

    // io.to(socket.id).emit("update_channel_message_count", channelId);
  }
}

/** Re-runs a query that MySQL aborted to break a deadlock (safe for idempotent updates). */
async function withDeadlockRetry<T>(run: () => Promise<T>, tries = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (err: any) {
      const code = err?.parent?.code || err?.original?.code;
      if (attempt >= tries || (code !== "ER_LOCK_DEADLOCK" && code !== "ER_LOCK_WAIT_TIMEOUT")) throw err;
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
}

export async function unreadAllUserMessage(
  io: Server,
  socket: CustomSocket,
  channelId: string,
  userId: string,
) {
  console.log(channelId, userId, "===============");
  if (channelId) {
    // One UPDATE instead of locking every unread row and updating them one by one in a
    // transaction: that held the locks for the whole loop and deadlocked (crashing the server)
    // when the same chat was marked read twice at once, e.g. from two tabs.
    await withDeadlockRetry(() =>
      MessageStaff.update(
        { status: "read" },
        {
          where: {
            driverId: userId,
            staffId: socket?.user?.id,
            status: "un-read",
          },
        },
      ),
    );
    await UserChannel.update(
      {
        sent_message_count: 0,
      },
      {
        where: {
          channelId: channelId,
          userProfileId: userId,
        },
      },
    );

    await Message.update(
      {
        deliveryStatus: "seen",
      },
      {
        where: {
          channelId: channelId,
          userProfileId: userId,
          senderId: userId,
        },
      },
    );

    const findGroupUser = await GroupUser.findOne({
      where:{
        userProfileId: userId,  
        status: "active"
      }
     })

     if(findGroupUser){
        await Group.update({
          message_count: 0
        },{
          where:{
            id: findGroupUser.groupId
          } 
        })

     }

    //check driver active channel

    const isDriverActiveChat = global.driverOpenChat.find(
      (driver) => driver.channelId == channelId,
    );

    if (isDriverActiveChat) {
      const isDriverSocket = global.userSockets[isDriverActiveChat.driverId];

      if (isDriverSocket) {
        io.to(isDriverSocket.id).emit("update_all_message_seen", {
          channelId,
          userId,
        });
      }
    }

    io.to(socket.id).emit("update_channel_sent_message_count", {
      channelId,
      userId,
    });
  }
}

export async function messageToGroup(
  io: Server,
  socket: ActingSocket,
  groupId: string,
  channelId: string,
  body: string,
  direction: string,
  url: string | null,
  thumbnail: string | null,
  url_upload_type?: string,
) {
  const group = await Group.findByPk(groupId);
  const channel = await Channel.findByPk(channelId);

  const utcTime = moment.utc().toDate();

  const message = await Message.create({
    channelId: channelId,
    groupId: groupId,
    userProfileId: socket?.user?.id,
    body,
    messageDirection: direction,
    deliveryStatus: "sent",
    messageTimestampUtc: utcTime,
    senderId: socket?.user?.id,
    isRead: false,
    status: "sent",
    url: url || null,
    type: "group",
    thumbnail: thumbnail || null,
    url_upload_type: url_upload_type || "server",
  });

  const newMessage = await Message.findByPk(message.id, {
    include: {
      model: UserProfile,
      as: "sender",
      attributes: ["id", "username", "isOnline"],
    },
  });
  const userIdActiveGroup: string[] = [];

  Object.values(global.group_open_chat[groupId]).map((e) => {
    const onlineUser = global.userSockets[e.userId];
    if (onlineUser) {
      userIdActiveGroup.push(e.userId);
      io.to(onlineUser.id).emit("new_group_message_received", newMessage);
    }
  });

  groupNotificationStaffQueue.add({
    channelId: channelId,
    groupId: groupId,
    body,
    senderId: socket?.user?.id,
  });

  Object.entries(global.staffActiveChannel).map(([key, value]) => {
    const isStaffSocket = global.userSockets[key];
    if (isStaffSocket) {
      io.to(isStaffSocket.id).emit("update_user_group_list", newMessage);

      io.to(isStaffSocket.id).emit(
        "notification_group",
        `New Group Message Received in ${group?.name} on ${channel?.name}`,
      );
    }
  });

  const usersToUpdate = await GroupUser.findAll({
    where: {
      groupId: groupId,
      userProfileId: {
        [Op.notIn]: userIdActiveGroup,
      },
    },
    attributes: ["userProfileId"],
  });

  for (const user of usersToUpdate) {
    const onlineUser = global.userSockets[user.userProfileId];
    if (onlineUser) {
      io.to(onlineUser.id).emit("update_user_group_list", newMessage);
    }

    await GroupUser.update(
      {
        message_count: Sequelize.literal("message_count + 1"),
      },
      {
        where: {
          groupId: groupId,
          userProfileId: user.userProfileId,
        },
      },
    );

    const isUser = await UserProfile.findOne({
      where: {
        id: user.userProfileId,
      },
    });

    if (isUser && isUser.device_token) {
      const isGroup = await Group.findByPk(groupId);

      groupMessageQueue.add({
        device_token: isUser?.device_token,
        userId: isUser.id,
        title: `${isGroup?.name}(Group)` || "",
        body: body,
        data: {
          groupId: isGroup?.id,
          type: "GROUP MESSAGE",
          title: `${isGroup?.name}(Group)`,
          channelId: channelId,
          name: isGroup?.name,
        },
      });
    }
  }

  await GroupUser.update(
    {
      last_message_id: message.id,
    },
    {
      where: {
        groupId: groupId,
      },
    },
  );

  await Group.update(
    {
      message_count: Sequelize.literal("message_count + 1"),
      last_message_id: message.id,
    },
    {
      where: {
        id: groupId,
      },
    },
  );
}
export async function unreadAllGroupMessageByUser(
  io: Server,
  socket: CustomSocket,
  groupId: string,
) {
  if (groupId) {
    await GroupUser.update(
      {
        message_count: 0,
      },
      {
        where: {
          groupId: groupId,
          userProfileId: socket?.user?.id,
        },
      },
    );

    io.to(socket.id).emit("update_group_message_count", groupId);
  }
}

export async function unreadAllGroupMessageByStaff(
  io: Server,
  socket: CustomSocket,
  groupId: string,
) {
  if (groupId) {
    await Group.update(
      {
        message_count: 0,
      },
      {
        where: {
          id: groupId,
        },
      },
    );

    io.to(socket.id).emit("update_group_staff_message_count", groupId);
  }
}

export async function unreadAllGroupMessageByStaffGroup(
  io: Server,
  socket: CustomSocket,
  groupId: string,
) {
  if (groupId) {
    await Group.update(
      {
        message_count: 0,
      },
      {
        where: {
          id: groupId,
        },
      },
    );
  }
}

export async function notifiyFileUploadStaffToDriver(
  io: Server,
  socket: ActingSocket,
  channelId: string,
  messageId: string,
  type: string,
  userId: string,
) {
  const findUserChannel = global.driverOpenChat.find(
    (e) => e.driverId == userId && e.channelId == channelId,
  );

  if (findUserChannel) {
    socket.emit("update_file_upload_status", {
      status: type,
      messageId: messageId,
      type: "staff",
    });
  }

  const promises = Object.entries(global.staffOpenChat).map(
    async ([staffId, e]) => {
      const isSocket = global.userSockets[staffId];

      if (e.channelId === channelId && socket?.user?.id === e.userId) {
        if (isSocket) {
          isSocket.emit("update_file_sent_status", {
            status: type,
            messageId: messageId,
          });
        } else {
          const userProfile = await UserProfile.findOne({
            where: {
              id: socket?.user?.id,
            },
          });
          if (userProfile) {
            if (userProfile.device_token) {
              await sendNotificationToDevice(userProfile.device_token, {
                badge: 0,
                title: "Upload Media",
                body: "Send media successfully",
                data: {},
              });
            }
          }
        }
      }
    },
  );
  await Promise.all(promises);
}

export async function notifiyFileUploadStaffToStaff(
  io: Server,
  socket: ActingSocket,
  channelId: string,
  messageId: string,
  type: string,
  userId: string,
  private_chat_id?: string,
) {
  const privateChatMember = await PrivateChatMember.findOne({
    where: {
      id: private_chat_id,
    },
  });
  if (privateChatMember) {
    const staff1 = global.staff_open_staff_chat[privateChatMember.createdBy!];
    const staff2 =
      global.staff_open_staff_chat[privateChatMember.userProfileId!];

    if (staff1 == private_chat_id) {
      const staff1Socket = global.userSockets[privateChatMember.createdBy!];

      if (staff1Socket) {
        staff1Socket.emit("update_file_sent_status_staff", {
          status: type,
          messageId: messageId,
        });
      } else {
        if (privateChatMember.createdBy == userId) {
          const userProfile = await UserProfile.findOne({
            where: {
              id: privateChatMember.createdBy!,
            },
          });
          if (userProfile) {
            if (userProfile.device_token) {
              await sendNotificationToDevice(userProfile.device_token, {
                badge: 0,
                title: "Upload Media",
                body: "Send media successfully",
                data: {},
              });
            }
          }
        }
      }
    }

    if (staff2 == private_chat_id) {
      const staff2Socket = global.userSockets[privateChatMember.userProfileId!];

      if (staff2Socket) {
        staff2Socket.emit("update_file_sent_status_staff", {
          status: type,
          messageId: messageId,
        });
      } else {
        if (privateChatMember.userProfileId == userId) {
          const userProfile = await UserProfile.findOne({
            where: {
              id: privateChatMember.userProfileId!,
            },
          });
          if (userProfile) {
            if (userProfile.device_token) {
              await sendNotificationToDevice(userProfile.device_token, {
                badge: 0,
                title: "Upload Media",
                body: "Send media successfully",
                data: {},
              });
            }
          }
        }
      }
    }
  }
}

export async function notifiyFileUploadDriverToStaffGroup(
  io: Server,
  socket: ActingSocket,
  groupId: string,
  channelId: string,
  messageId: string,
  type: string,
  userId: string,
) {
  let isCheckUserInGroup = true;
  Object.values(global.group_open_chat[groupId]).map((e) => {
    if (e.userId == userId) {
      isCheckUserInGroup = false;
    }
    const onlineUser = global.userSockets[e.userId];
    if (onlineUser) {
      // userIdActiveGroup.push(e.userId);
      io.to(onlineUser.id).emit("update_file_upload_status_group", {
        groupId,
        status: type,
        messageId: messageId,
      });
    }
  });
  if (isCheckUserInGroup) {
    const userProfile = await UserProfile.findOne({
      where: {
        id: userId,
      },
    });
    if (userProfile) {
      if (userProfile.device_token) {
        await sendNotificationToDevice(userProfile.device_token, {
          badge: 0,
          title: "Upload Group Media",
          body: "Send group media successfully",
          data: {},
        });
      }
    }
  }
}

export async function notifiyFileUploadDriverToStaff(
  io: Server,
  socket: ActingSocket,
  channelId: string,
  messageId: string,
  type: string,
  userId: string,
  tempId?: string,
) {
  const findUserChannel = global.driverOpenChat.find(
    (e) => e.driverId == socket?.user?.id && e.channelId == channelId,
  );

  if (findUserChannel) {
    socket.emit("update_file_upload_status", {
      status: type,
      messageId: messageId,
      tempId: tempId,
      channelId,
      type: "driver",
    });
  } else {
    const userProfile = await UserProfile.findOne({
      where: {
        id: userId,
      },
    });
    if (userProfile) {
      if (userProfile.device_token) {
        await sendNotificationToDevice(userProfile.device_token, {
          badge: 0,
          title: "Upload Media",
          body: "Send media successfully",
          data: {},
        });
      }
    }
  }

  const promises = Object.entries(global.staffOpenChat).map(
    async ([staffId, e]) => {
      const isSocket = global.userSockets[staffId];

      if (e.channelId === channelId && socket?.user?.id === e.userId) {
        if (isSocket) {
          isSocket.emit("update_file_recivied_status", {
            status: type,
            messageId: messageId,
          });
        }
      }
    },
  );
  await Promise.all(promises);
}

export async function notifiyFileUploadTruckGroupMembers(
  io: Server,
  socket: ActingSocket,
  channelId: string,
  groupId: string,
  messageId: string,
  type: string,
  userId: string,
  groupMessageId: string,
  fileName?: string,
) {
  const users = await GroupUser.findAll({
    where: {
      groupId: groupId,
    },
  });

  await Promise.all(
    users.map(async (item) => {
      const message = await Message.findOne({
        where: {
          channelId: channelId,
          groupId: groupId,
          url: fileName,
          userProfileId: item.userProfileId,
        },
      });
      if (message) {
        await message.update({ url_upload_type: "server" });
      }
      const findUserChannel = global.driverOpenChat.find(
        (e) =>
          e.driverId == item.dataValues.userProfileId &&
          e.channelId == channelId,
      );

      if (findUserChannel) {
        const driverSocket = global.userSockets[findUserChannel.driverId];
        driverSocket.emit("update_file_upload_status", {
          status: type,
          messageId: message?.id,
        });
      }
    }),
  );

  const promises = Object.entries(global.staffOpenTruckGroup).map(
    async ([staffId, e]) => {
      const isSocket = global.userSockets[staffId];
      const message = await Message.findOne({
        where: {
          channelId: channelId,
          groupId: groupId,
          url: fileName,
          userProfileId: staffId,
        },
      });
      if (message) {
        await message.update({ url_upload_type: "server" });
      }
      if (e.groupId == groupId && channelId == e.channelId) {
        if (isSocket) {
          isSocket.emit("update_url_status_truck_group", {
            status: type,
            messageId: message?.id,
          });
        }
      }
    },
  );
  await Promise.all(promises);
}

export async function sendMessageToStaffMember(
  io: Server,
  socket: ActingSocket,
  body: string,
  messageDirection: string,
  type: string,
  private_chat_id: string,
  url: string,
  thumbnail: string,
  r_message_id?: string,
  url_upload_type?: string,
) {
  const onlineUserId = socket.user?.id as string;

  const privateChatFirst = await PrivateChatMember.findOne({
    where: {
      id: private_chat_id,
    },
  });

  const userProfile =
    privateChatFirst?.createdBy == onlineUserId
      ? privateChatFirst?.userProfileId
      : privateChatFirst?.createdBy;

  const activeChannel = global.staffActiveChannel[onlineUserId];

  const messageSave = await Message.create({
    channelId: activeChannel.channelId,
    userProfileId: userProfile,
    groupId: null,
    body,
    messageDirection: messageDirection,
    deliveryStatus: "sent",
    messageTimestampUtc: new Date(),
    senderId: onlineUserId,
    isRead: false,
    status: "sent",
    url: url || null,
    thumbnail: thumbnail || null,
    reply_message_id: r_message_id || null,
    url_upload_type: url_upload_type || "server",
    private_chat_id: private_chat_id,
    type: "staff_message",
  });
  const message = await Message.findOne({
    where: {
      id: messageSave.id,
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
            include: [
              {
                model: User,
                as: "user",
              },
            ],
          },
        ],
      },
      {
        model: UserProfile,
        as: "sender",
        attributes: ["id", "username", "isOnline"],
      },
    ],
  });

  await PrivateChatMember.update(
    {
      last_message_id: message?.id,
    },
    {
      where: {
        id: private_chat_id,
      },
    },
  );

  const isSocket = global.userSockets[userProfile!];
  const isCheckCreatedBy = await PrivateChatMember.findOne({
    where: {
      id: private_chat_id,
    },
  });
  let notifiFactionId: string = "";
  if (isCheckCreatedBy?.createdBy == socket.user?.id) {
    const socketU = global.userSockets[isCheckCreatedBy?.userProfileId!];
    if (socketU) {
      socketU.emit("staff_chat_count_increment", {
        type: "reciverCount",
        userId: isCheckCreatedBy?.userProfileId,
        chat_id: private_chat_id,
      });
      notifiFactionId = isCheckCreatedBy?.userProfileId!;
    }
    await isCheckCreatedBy?.update({
      reciverCount: Sequelize.literal("reciverCount + 1"),
    });
  } else {
    const socketL = global.userSockets[isCheckCreatedBy?.createdBy!];
    if (socketL) {
      socketL.emit("staff_chat_count_increment", {
        type: "senderCount",
        userId: isCheckCreatedBy?.createdBy,
        chat_id: private_chat_id,
      });
      notifiFactionId = isCheckCreatedBy?.createdBy!;
    }
    await isCheckCreatedBy?.update({
      senderCount: Sequelize.literal("senderCount + 1"),
    });
  }

  if (global.staff_open_staff_chat[notifiFactionId] == private_chat_id) {
    if (isSocket) {
      await message?.update({
        deliveryStatus: "seen",
      });

      isSocket.emit("send_message_compelete", message);
    }
  } else {
    if (isSocket) {
      io.to(isSocket.id).emit(
        "notification_new_message",
        `New Message Received in Staff Chat`,
      );
    }
  }
  socket.emit("send_message_compelete", message);
}

export async function getMessageByTempId(
  io: Server,
  socket: CustomSocket,
  messageId: string,
  channelId: string,
) {
  let type = "msg";
  let message: Message | null = null;

  message = await Message.findOne({
    where: {
      id: messageId,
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
            include: [
              {
                model: User,
                as: "user",
              },
            ],
          },
        ],
      },
      {
        model: UserProfile,
        as: "sender",
        attributes: ["id", "username", "isOnline"],
        include: [
          {
            model: User,
            as: "user",
          },
        ],
      },
    ],
  });
  if (message == null) {
    type = "temp";
    message = await Message.findOne({
      where: {
        temp_id: messageId,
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
              include: [
                {
                  model: User,
                  as: "user",
                },
              ],
            },
          ],
        },
        {
          model: UserProfile,
          as: "sender",
          attributes: ["id", "username", "isOnline"],
          include: [
            {
              model: User,
              as: "user",
            },
          ],
        },
      ],
    });
  }
  const isDriverSocket = global.userSockets[socket?.user?.id!];
  if (isDriverSocket) {
    io.to(isDriverSocket?.id).emit("update_queue_message_driver_single", {
      channelId: channelId,
      oldMessageId: messageId,
      message: message,
      status: message ? true : false,
      type: type,
    });
  }
}

// Automated (flow) message from the Dispatch Assistant to a driver.
// Same delivery path as broadcastMessageToDriver, but the channel comes from the
// driver's own message instead of a staff member's in-memory active channel.
export async function sendSystemMessageToDriver(
  io: Server,
  senderId: string,
  userId: string,
  channelId: string,
  body: string,
  // automated: false → shown as the sender's own message (dispatch's text sent as typed), not as the
  // Dispatch Assistant's. The default (assistant lines) is unchanged.
  options: { replyToId?: string | null; flowRunId?: string | null; automated?: boolean } = {},
) {
  const messageSave = await Message.create({
    channelId,
    userProfileId: userId,
    body,
    messageDirection: "S",
    deliveryStatus: "sent",
    messageTimestampUtc: new Date(),
    senderId,
    isRead: false,
    status: "queue",
    url: null,
    thumbnail: null,
    reply_message_id: options.replyToId || null,
    url_upload_type: "with-out-media",
    is_automated: options.automated === false ? false : true,
    flow_run_id: options.flowRunId || null,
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
      },
    ],
  });

  const findDriverSocket = global.driverOpenChat.find(
    (driver) => driver?.driverId === userId,
  );
  const isDriverSocket = global.userSockets[userId];

  if (isDriverSocket && findDriverSocket?.channelId == channelId) {
    await message?.update({ deliveryStatus: "seen", status: "sent" });
    io.to(isDriverSocket.id).emit(SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL, message);
  } else {
    if (isDriverSocket) {
      io.to(isDriverSocket.id).emit("update_user_channel_list", message);
      io.to(isDriverSocket.id).emit("new_message_count_update", channelId);
    }

    await UserChannel.update(
      { recieve_message_count: Sequelize.literal("recieve_message_count + 1") },
      { where: { userProfileId: userId, channelId } },
    );

    const isUser = await UserProfile.findByPk(userId);
    if (isUser?.device_token) {
      const isChannel = await Channel.findByPk(channelId);
      const messageCount = await UserChannel.sum("recieve_message_count", {
        where: { userProfileId: userId },
      });
      const userGroupsCount = await GroupUser.sum("message_count", {
        where: { userProfileId: userId },
      });
      await sendNotificationToDevice(isUser.device_token, {
        title: isChannel?.name || "",
        badge: messageCount + userGroupsCount,
        body,
        data: {
          channelId: isChannel?.id,
          type: "NEW MESSAGE",
          title: isChannel?.name,
        },
      });
    }
  }

  await UserChannel.update(
    { last_message_id: message?.id, last_message_utc: moment.utc().toDate() },
    { where: { userProfileId: userId, channelId } },
  );

  Object.entries(global.staffOpenChat).forEach(([staffId, e]) => {
    if (e.channelId === channelId) {
      const isSocket = global.userSockets[staffId];
      if (isSocket) {
        io.to(isSocket.id).emit(SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL, message);
      }
    }
  });

  return message;
}
