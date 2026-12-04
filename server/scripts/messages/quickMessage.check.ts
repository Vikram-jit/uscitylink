// Run: npx ts-node -T scripts/messages/quickMessage.check.ts
// POST /messageV2/send-message (quickMessage) in both directions, against the LOCAL database (refuses anything
// else). R = the driver writes to dispatch, S = "System Generated" (system@uscitylinkcorp.com) writes to the
// driver. Same rule both ways: a recipient with THIS chat open sees it live with no notification, everyone else
// is notified. Uses a throwaway driver (driver_number zzqm…) with no device token (no real push is sent);
// socket emits are captured, not sent. Removes every row it created and restores the socket globals.
import "dotenv/config";
import assert from "assert";
import http from "http";
import { initSocket, getSocketInstance } from "../../src/sockets/socket";
import SocketEvents from "../../src/sockets/socketEvents";
import { UserProfile } from "../../src/models/UserProfile";
import User from "../../src/models/User";
import Role from "../../src/models/Role";
import Channel from "../../src/models/Channel";
import UserChannel from "../../src/models/UserChannel";
import GroupUser from "../../src/models/GroupUser";
import Group from "../../src/models/Group";
import GroupChannel from "../../src/models/GroupChannel";
import { MessageStaff } from "../../src/models/MessageStaff";
import { Message } from "../../src/models/Message";
import { quickMessage } from "../../src/controllers/messageV2Controller";

const local = (h?: string) => !h || /^(localhost|127\.0\.0\.1)$/.test(h);
if (!local(process.env.DB_PRIMARY_HOST)) {
  console.error("Refusing to run: the database in .env is not local");
  process.exit(2);
}

// Same relations as src/index.ts
User.associate({ UserProfile });
UserProfile.associate({ User, Role, UserChannel, Channel, GroupUser, MessageStaff });
Role.associate({ UserProfile });
Channel.associate({ UserChannel, GroupChannel });
UserChannel.associate({ UserProfile, Channel });
Group.associate({ GroupChannel, GroupUser });
GroupUser.associate({ UserProfile, Group });
GroupChannel.associate({ Group, Channel });
MessageStaff.associate({ UserProfile });

const CHANNEL = "1cb8a91e-921f-40fc-873f-af30d2ee3da0";
const results: string[] = [];
const test = async (name: string, fn: () => Promise<void>) => {
  try {
    await fn();
    results.push(`ok   ${name}`);
  } catch (e: any) {
    results.push(`FAIL ${name}: ${e.message}`);
  }
};
const fakeRes = () => {
  const r: any = { code: 200, body: null };
  r.status = (c: number) => ((r.code = c), r);
  r.json = (b: any) => ((r.body = b), r);
  return r;
};
const TAG = `${Date.now() % 1000000}`;

(async () => {
  initSocket(http.createServer());
  const io: any = getSocketInstance();
  const sent: { room: string; event: string; payload: any }[] = [];
  const realTo = io.to.bind(io);
  io.to = (room: string) => ({ emit: (event: string, payload: any) => void sent.push({ room, event, payload }) });
  const emitted = (room: string, event: string) => sent.filter((s) => s.room === room && s.event === event);

  const saved = {
    userSockets: global.userSockets,
    staffOpenChat: global.staffOpenChat,
    driverOpenChat: global.driverOpenChat,
    staffActiveChannel: global.staffActiveChannel,
  };

  const driverRole = await Role.findOne({ where: { name: "driver" } });
  const staffRole = await Role.findOne({ where: { name: "staff" } });
  const staffs = await UserProfile.findAll({
    where: { role_id: staffRole!.id },
    include: [{ model: User, as: "user", where: { status: "active", user_type: "staff" }, required: true }],
    limit: 2,
  });
  assert.ok(staffs.length === 2, "needs two active local staff");
  const [viewer, other] = staffs; // viewer: has the test driver's chat open; other: has another driver open
  const system = await UserProfile.findOne({
    include: [{ model: User, as: "user", where: { email: "system@uscitylinkcorp.com" }, required: true }],
  });
  assert.ok(system, "needs the System Generated staff user locally");

  const user = await User.create({ driver_number: `zzqm${TAG}`, status: "active", user_type: "driver" } as any);
  const driver = await UserProfile.create({ userId: user.id, role_id: driverRole!.id, username: `ZZ QuickMsg ${TAG}`, device_token: null } as any);
  const uc = await UserChannel.create({ userProfileId: driver.id, channelId: CHANNEL, status: "active" } as any);

  const call = async (b: any) => {
    const res = fakeRes();
    await quickMessage({ body: { driver_number: user.driver_number, ...b } } as any, res);
    return res;
  };
  const room = (id: string) => `room-${id}`;
  const setSockets = (ids: string[]) => {
    global.userSockets = Object.fromEntries(ids.map((id) => [id, { id: room(id) }])) as any;
  };
  const counts = async () => (await UserChannel.findByPk(uc.id))!;

  try {
    global.staffActiveChannel = {} as any;

    await test("R, staff viewing THIS driver: live in the chat, read for them, no toast; the other staff is notified", async () => {
      sent.length = 0;
      setSockets([viewer.id, other.id]);
      global.staffOpenChat = {
        [viewer.id]: { channelId: CHANNEL, userId: driver.id },
        [other.id]: { channelId: CHANNEL, userId: "someone-else" },
      } as any;
      global.driverOpenChat = [];
      const before = (await counts()).sent_message_count || 0;
      const res = await call({ body: "R open" });
      assert.equal(res.code, 201);
      assert.equal(res.body.data.direction, "R");
      const m = (await Message.findByPk(res.body.data.id))!;
      assert.equal(m.messageDirection, "R");
      assert.equal(m.senderId, driver.id);
      assert.equal(m.deliveryStatus, "seen");
      assert.equal(emitted(room(viewer.id), SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL).length, 1, "viewer sees it live");
      assert.equal(emitted(room(viewer.id), "notification_new_message").length, 0, "viewer gets no toast");
      assert.equal(emitted(room(other.id), SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL).length, 0, "not pushed into another driver's chat");
      assert.equal(emitted(room(other.id), "notification_new_message").length, 1, "other staff: exactly one toast");
      assert.equal(emitted(room(other.id), "new_message_count_update_staff").length, 1, "list refresh");
      assert.equal((await MessageStaff.findOne({ where: { messageId: m.id, staffId: viewer.id } }))!.status, "read");
      assert.equal((await MessageStaff.findOne({ where: { messageId: m.id, staffId: other.id } }))!.status, "un-read");
      assert.equal((await counts()).sent_message_count || 0, before, "read right away: no unread bump");
      assert.equal((await counts()).last_message_id, m.id);
    });

    await test("R, nobody has the chat open (3 staff online): unread +1 exactly once, one toast each, nothing live", async () => {
      sent.length = 0;
      const three = [viewer.id, other.id, system!.id];
      setSockets(three);
      global.staffOpenChat = { [viewer.id]: { channelId: CHANNEL, userId: "someone-else" } } as any;
      const before = (await counts()).sent_message_count || 0;
      const res = await call({ body: "R closed", messageDirection: "r" });
      assert.equal(res.code, 201);
      assert.equal(res.body.data.direction, "R");
      assert.equal((await Message.findByPk(res.body.data.id))!.deliveryStatus, "sent");
      assert.equal((await counts()).sent_message_count, before + 1);
      assert.equal(sent.filter((s) => s.event === SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL).length, 0);
      for (const id of [viewer.id, other.id]) assert.equal(emitted(room(id), "notification_new_message").length, 1);
    });

    await test("S, driver has the chat open: live to the driver, seen, no 'new message' notification; staff viewing this driver see it", async () => {
      sent.length = 0;
      setSockets([driver.id, viewer.id, other.id]);
      global.driverOpenChat = [{ driverId: driver.id, channelId: CHANNEL, name: "zz" }];
      global.staffOpenChat = {
        [viewer.id]: { channelId: CHANNEL, userId: driver.id },
        [other.id]: { channelId: CHANNEL, userId: "someone-else" },
      } as any;
      const before = (await counts()).recieve_message_count || 0;
      const res = await call({ body: "S open", messageDirection: "S" });
      assert.equal(res.code, 201, JSON.stringify(res.body));
      assert.equal(res.body.data.direction, "S");
      const m = (await Message.findByPk(res.body.data.id))!;
      assert.equal(m.messageDirection, "S");
      assert.equal(m.senderId, system!.id, "sent by System Generated");
      assert.equal(m.userProfileId, driver.id);
      assert.equal(m.channelId, CHANNEL);
      assert.equal(m.deliveryStatus, "seen");
      assert.equal(emitted(room(driver.id), SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL).length, 1, "driver sees it live");
      assert.equal(emitted(room(driver.id), "new_message_count_update").length, 0, "no notification to the driver");
      assert.equal((await counts()).recieve_message_count || 0, before, "read right away: no unread bump");
      assert.equal(emitted(room(viewer.id), SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL).length, 1, "staff on this driver see it");
      assert.equal(emitted(room(other.id), SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL).length, 0, "not in another driver's chat");
      assert.equal((await counts()).last_message_id, m.id);
    });

    await test("S, driver not in the chat: notified (list + count update), unread +1, not delivered live", async () => {
      sent.length = 0;
      setSockets([driver.id]);
      global.driverOpenChat = [{ driverId: driver.id, channelId: "", name: "zz" }];
      global.staffOpenChat = {} as any;
      const before = (await counts()).recieve_message_count || 0;
      const res = await call({ body: "S closed", messageDirection: " s " });
      assert.equal(res.code, 201);
      assert.equal((await Message.findByPk(res.body.data.id))!.deliveryStatus, "sent");
      assert.equal(emitted(room(driver.id), "new_message_count_update").length, 1);
      assert.equal(emitted(room(driver.id), "update_user_channel_list").length, 1);
      assert.equal(emitted(room(driver.id), SocketEvents.RECEIVE_MESSAGE_BY_CHANNEL).length, 0);
      assert.equal((await counts()).recieve_message_count, before + 1);
    });

    await test("bad input: unknown direction and unknown driver → 400, nothing saved", async () => {
      const n = await Message.count({ where: { userProfileId: driver.id } });
      const bad = await call({ body: "x", messageDirection: "X" });
      assert.equal(bad.code, 400);
      assert.match(bad.body.message, /R \(from driver\) or S \(from staff\)/);
      const nobody = fakeRes();
      await quickMessage({ body: { driver_number: `zz-none-${TAG}`, body: "x" } } as any, nobody);
      assert.equal(nobody.code, 400);
      assert.equal(await Message.count({ where: { userProfileId: driver.id } }), n);
    });
  } finally {
    io.to = realTo;
    Object.assign(global, saved);
    const ids = (await Message.findAll({ where: { userProfileId: driver.id }, attributes: ["id"] })).map((m) => m.id);
    await MessageStaff.destroy({ where: { driverId: driver.id } });
    await UserChannel.destroy({ where: { id: uc.id } });
    await Message.destroy({ where: { id: ids } });
    await driver.destroy();
    await user.destroy();
  }

  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
