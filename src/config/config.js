const dotenv = require("dotenv");

dotenv.config();

const parseGoogleClientIds = () => {
  const clientIds = [];

  if (process.env.GOOGLE_CLIENT_IDS) {
    clientIds.push(
      ...process.env.GOOGLE_CLIENT_IDS.split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    );
  }

  if (process.env.GOOGLE_CLIENT_ID) {
    clientIds.push(process.env.GOOGLE_CLIENT_ID.trim());
  }

  return [...new Set(clientIds)];
};

module.exports = {
  env: process.env.NODE_ENV,
  port: process.env.PORT || 3000,
  host: process.env.HOST || (process.env.NODE_ENV === "production" ? "127.0.0.1" : undefined),
  mongo: {
    uri: process.env.MONGO_URI,
    options: {
      maxPoolSize: 25,
      minPoolSize: 10,
    },
  },
  jwtSecret: process.env.JWT_SECRET,
  // Player login tokens. Without its own env var it is derived from JWT_SECRET, so admin tokens never verify as player ones.
  userJwtSecret:
    process.env.USER_JWT_SECRET ||
    (process.env.JWT_SECRET
      ? require("crypto").createHmac("sha256", process.env.JWT_SECRET).update("alba3ati-user-token").digest("hex")
      : undefined),
  livekitApiKey: process.env.LIVEKIT_API_KEY,
  livekitApiSecret: process.env.LIVEKIT_API_SECRET,
  // HTTP(S) URL of the LiveKit server, used by the server SDK's
  // RoomServiceClient (admin voice monitoring). Clients connect over wss://.
  livekitUrl: process.env.LIVEKIT_URL || "https://livekit.mohyeldeen.dev",
  googleClientId: process.env.GOOGLE_CLIENT_ID,
  // الحلة walk mode: on in development, off in production unless HELLA_ENABLED=1.
  hellaEnabled: process.env.HELLA_ENABLED
    ? process.env.HELLA_ENABLED === "1"
    : process.env.NODE_ENV !== "production",
  hellaDevBots: process.env.NODE_ENV !== "production" && process.env.HELLA_DEV_BOTS === "1",
  // Built content packs (scripts/build-hella-pack.js), served at /hella-packs.
  hellaPacksDir: process.env.HELLA_PACKS_DIR || require("path").join(process.cwd(), "hella-packs"),
  googleClientIds: parseGoogleClientIds(),
  // Sign in with Apple. The key is only needed to revoke tokens on account deletion.
  apple: {
    clientId: process.env.APPLE_CLIENT_ID || "com.alba3ati.app",
    teamId: process.env.APPLE_TEAM_ID,
    keyId: process.env.APPLE_KEY_ID,
    privateKey: process.env.APPLE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
  },
};
