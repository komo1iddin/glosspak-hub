import { createServerFn } from "@tanstack/react-start";

import { getHubDb } from "@/server/core/db";
import { syncStatus, workerStatus } from "@/server/core/jobs";
import { load } from "@/server/core/registry";
import { loadSettings } from "@/server/core/settings";
import { sttReachable } from "@/server/core/stt";
import { botStatus, weeklyUsage } from "@/server/modules/assistant";
import { canRunSync } from "@/server/modules/base";
import { getMeta, status } from "@/server/core/system";

import { requireSession } from "./session";

type History = { runId: number; asOf: string; status: string; products: number };

export const getDataStatus = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    const settings = loadSettings();
    const db = await getHubDb(settings.databasePath);
    const meta = await getMeta();
    const s = status(db, await load());
    const num = (v: unknown) => (typeof v === "number" ? v : null);
    return {
      modules: meta.modules,
      freshness: meta.freshness,
      lastSync: s.lastSync,
      errors7d: s.errors7d,
      syncLog: s.syncLog,
      products: num(s.products),
      iranProducts: num(s.iranProducts),
      assistantMonthQuestions: num(s.assistantMonthQuestions),
      assistantMonthUsd: num(s.assistantMonthUsd),
      assistantMonthChatUsd: num(s.assistantMonthChatUsd),
      assistantMonthAgentsUsd: num(s.assistantMonthAgentsUsd),
      assistantWeeks: meta.modules.includes("assistant") ? weeklyUsage(db, { weeks: 8 }) : [],
      history: Array.isArray(s.history) ? (s.history as History[]) : [],
      sync: { ...syncStatus(db, settings), canRun: canRunSync(context.session.grants) },
    };
  });

export const getSyncStatus = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    const settings = loadSettings();
    return { ...syncStatus(await getHubDb(settings.databasePath), settings), canRun: canRunSync(context.session.grants) };
  });

export type DataStatus = Awaited<ReturnType<typeof getDataStatus>>;

export const getServices = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async () => {
    const settings = loadSettings();
    const db = await getHubDb(settings.databasePath);
    const worker = workerStatus(db, settings.databasePath);
    const bot = botStatus(db);
    const whisperConfigured = Boolean(settings.sttUrl);
    return {
      worker: { running: worker.running, lastBeatAt: worker.lastBeatAt },
      telegram: { configured: Boolean(settings.telegramAssistantToken), running: bot.running, username: bot.username, heartbeatAt: bot.heartbeatAt, lastMessageAt: bot.lastMessageAt },
      whisper: { configured: whisperConfigured, reachable: whisperConfigured ? await sttReachable(settings.sttUrl) : false },
    };
  });

export type ServicesStatus = Awaited<ReturnType<typeof getServices>>;
