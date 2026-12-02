/**
 * Opt-in smoke test of configured live services.
 */

import {
  runGetLeaderboard,
  runGetUserProfile,
  runGetDaemonMetrics,
  runPublishTelemetry,
  runCompareUsers,
  runSearchModels,
  runGetPlans
} from "./src/tools.js";

const leaderboard = await runGetLeaderboard({ period: "today", limit: 5 });
const handle = leaderboard.raw.leaderboard[0]?.entry.handle;
if (!handle) throw new Error("The live leaderboard did not return a profile");
await runGetLeaderboard({ period: "all", limit: 3 });
const profile = await runGetUserProfile({ handle });
if (!profile.found) throw new Error("The listed profile could not be read");

const peer = leaderboard.raw.leaderboard.find(row => row.entry.handle !== handle);
if (peer) await runCompareUsers({ user1: handle, user2: peer.entry.handle });
const daemon = await runGetDaemonMetrics();
console.log("Local daemon:", daemon.online ? "online" : "offline");
if (process.env.TH_TEST_PUBLISH === "1") {
  if (!daemon.online || !process.env.TH_TEST_GOOGLE_TOKEN) {
    throw new Error("Live publishing requires an online daemon and TH_TEST_GOOGLE_TOKEN");
  }
  await runPublishTelemetry({ from_daemon: true, google_token: process.env.TH_TEST_GOOGLE_TOKEN });
  console.log("Published the current daemon profile.");
}

const models = await runSearchModels({ query: "k3", limit: 2 });
if (!models.count) throw new Error("Live model search returned no matches");
const plans = await runGetPlans({ plan: "github-copilot" });
if (!plans.count) throw new Error("Live plan lookup returned no matches");
console.log("Live MCP smoke checks passed.");
