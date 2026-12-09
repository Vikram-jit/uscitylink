import { startTripReminders } from "./services/trips/reminders";
import { startUploadSweeper } from "./services/media/uploadSweeper";
import express from "express";
import http from "http";
import cors from "cors";
import helmet from "helmet";
import dotenv from "dotenv";
import { initSocket } from "./sockets/socket";
import authRoutes from "./routes/authRoutes";
import authRoutesV2 from "./routes/authRoutesV2";
import { primarySequelize, secondarySequelize } from "./sequelize";
import { connectRedis } from "./redis";
import User from "./models/User";
import { UserProfile } from "./models/UserProfile";
import Role from "./models/Role";
import userRoutes from "./routes/userRoutes";
import channelRoutes from "./routes/channelRoutes";
import channelStaffRoutes from "./routes/staff/channelRoutes";
import mediaRoutes from "./routes/mediaRoutes";
import yardRoutes from "./routes/yardRoutes";
import securityRoutes from "./routes/securityRoutes";
import trainingRoutes from "./routes/trainingRoutes";
import driverTrainingRoutes from "./routes/driverTrainingRoutes";
import templateRoutes from "./routes/templateRoutes";
import channelMemberRoutes from "./routes/channelMemberRoutes";
import groupRoutes from "./routes/groupRoutes";
import broadcastRoutes from "./routes/broadcastRoutes";
import messageRoutes from "./routes/messageRoutes";
import messageV2Routes from "./routes/messageRoutesV2";
import chatRoutes from "./routes/staff/chatRoutes";
import staffChatRoutes from "./routes/staff/staffChatRoutes";
import staffGroupRoutes from "./routes/staff/groupRoutes";
import automationRoutes from "./routes/automationRoutes";
import appVersionRoutes from "./routes/appVersionRoutes";
import reportRoutes from "./routes/reportRoutes";
import callRoutes from "./routes/callRoutes";
import tripRoutes from "./routes/tripRoutes";
import loadRoutes from "./routes/loadRoutes";
import publicRoutes from "./routes/publicRoutes";
import { registerTripHooks } from "./services/trips/tripAssistant";
import Channel from "./models/Channel";
import UserChannel from "./models/UserChannel";
import GroupChannel from "./models/GroupChannel";
import Group from "./models/Group";

import { verifyToken } from "./utils/jwt";
import GroupUser from "./models/GroupUser";
import { MessageStaff } from "./models/MessageStaff";
import path from "path";
import { logCallPushSetup } from "./calls/callPush";
import { logRecordingSetup, recoverRecordings } from "./calls/callRecorder";


dotenv.config();

const app = express();
// A failed database call in a socket handler (most have no try/catch) used to crash the process,
// dropping every connection and live call until pm2 restarted it. Log it and keep serving.
process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
});

const server = http.createServer(app);
const __root = path.resolve();


app.use(express.static("public"));

// Serve Flutter Web build correctly
app.use(
  "/app",
  express.static(path.join(__root, "public", "build"), {
    setHeaders: (res, path) => {
      if (path.endsWith(".js")) {
        res.setHeader("Content-Type", "application/javascript");
      }
      if (path.endsWith(".json")) {
        res.setHeader("Content-Type", "application/json");
      }
    }
  })
);

// SPA routing (important)
app.get("/app/*", (req, res) => {
  res.sendFile(path.join(__root, "public", "build", "index.html"));
});

app.set("view engine", "ejs");
app.set("views", "./views"); 

initSocket(server);

app.use(cors());
app.use(helmet());
app.use(express.json());
app.use(express.urlencoded({ limit: '100mb', extended: true }));



// Basic route
app.get("/:id", async (req, res) => {
  const decoded: any = verifyToken(req.params.id)
  const user = await UserProfile.findByPk(decoded?.id)
  res.send(user)
});

// Use authentication routes
// The published app keeps calling /api/v1 while a new app build waits for store review; the new
// build calls /api/v2. Only auth differs between the two today, so every other router is shared.
const mountApi = (base: string, auth: typeof authRoutes) => {
  app.use(`${base}/auth`, auth);
  app.use(`${base}/broadcast`, broadcastRoutes);
  app.use(`${base}/user`, userRoutes);
  app.use(`${base}/channel`, channelRoutes);
  app.use(`${base}/group`, groupRoutes);
  app.use(`${base}/channel/member`, channelMemberRoutes);
  app.use(`${base}/message`, messageRoutes);
  app.use(`${base}/messageV2`, messageV2Routes);
  app.use(`${base}/media`, mediaRoutes);
  app.use(`${base}/yard`, yardRoutes);
  app.use(`${base}/security`, securityRoutes);
  app.use(`${base}/trainings`, trainingRoutes);
  app.use(`${base}/driver/trainings`, driverTrainingRoutes);
  app.use(`${base}/template`, templateRoutes);
  app.use(`${base}/staff/channel`, channelStaffRoutes);
  app.use(`${base}/staff/chat`, chatRoutes);
  app.use(`${base}/staff/groups`, staffGroupRoutes);
  app.use(`${base}/staff/private/chat`, staffChatRoutes);
  app.use(`${base}/automation`, automationRoutes);
  app.use(`${base}/app-versions`, appVersionRoutes);
  app.use(`${base}/reports`, reportRoutes);
  app.use(`${base}/calls`, callRoutes);
  app.use(`${base}/trips`, tripRoutes);
  app.use(`${base}/loads`, loadRoutes);
  app.use(`${base}/public`, publicRoutes);
};
mountApi("/api/v1", authRoutes);
mountApi("/api/v2", authRoutesV2);


// Manage Relations — before the server accepts connections. They used to be set up after the
// database sync inside listen(), so for the first seconds after every restart each reconnecting
// app failed socket login ("Role is not associated to UserProfile") and Role lookups failed.
User.associate({ UserProfile });
UserProfile.associate({ User, Role, UserChannel, Channel, GroupUser, MessageStaff });
Role.associate({ UserProfile });
Channel.associate({ UserChannel, GroupChannel });
UserChannel.associate({ UserProfile, Channel });
Group.associate({ GroupChannel, GroupUser });
GroupUser.associate({ UserProfile, Group });
GroupChannel.associate({ Group, Channel });
MessageStaff.associate({ UserProfile });
// UserChannel.belongsTo(Message, { foreignKey: 'lastMessageId', as: 'lastMessage' });
// Message.hasMany(UserChannel, { foreignKey: 'lastMessageId', as: 'userChannels' });

// Start server
const PORT = process.env.PORT || 3000;
server.listen(PORT, async () => {
  logCallPushSetup();
  registerTripHooks();
  startTripReminders();
  startUploadSweeper();
  logRecordingSetup();
  await primarySequelize.authenticate();
  console.log("Connected to primary database.");

  await secondarySequelize.authenticate();
  console.log("Connected to secondary database.");

  await connectRedis();

  // Sync both databases
  await primarySequelize.sync(); // Use { force: false } to avoid dropping tables


  await secondarySequelize.sync(); // Use { force: false } to avoid dropping tables

  // Call recordings a restart interrupted: finish them from the audio already on disk
  void recoverRecordings();


  
  console.log("Secondary database & tables synced!");
  console.log(`Server is running on port ${PORT}`);


  
});
