import "server-only";

import { z } from "zod";

import type { ApiContext } from "../api";
import { nowLocal } from "../dates";
import type { Db } from "../db/connection";
import { load } from "../registry";
import type { ModuleManifest } from "../registry/types";
import { exec, one, rows } from "../sql";
import { canSee } from "./page";
import { collectAgents } from "./runner";

export type Rating = "up" | "down";

const Body = z.object({
    runId: z.number().int().positive(),
    stage: z.enum(["rating", "details"]),
    rating: z.enum(["up", "down"]).nullable(),
    reasons: z.array(z.string().max(60)).max(10).default([]),
    comment: z.string().max(1000).default(""),
});

export function myRating(db: Db, runId: number, login: string): Rating | null {
    const r = one<string>(db, "SELECT f.rating FROM agent_brief_feedback f JOIN users u ON u.id = f.user_id WHERE f.run_id = :r AND u.username = :l", { r: runId, l: login });
    return r === "up" || r === "down" ? r : null;
}

export async function saveFeedback(c: ApiContext, raw: unknown, modules?: readonly ModuleManifest[]): Promise<Response> {
    const p = Body.safeParse(raw);
    if (!p.success) return Response.json({ code: "bad_request" }, { status: 400 });
    const b = p.data;
    const agent = one<string>(c.db, "SELECT agent FROM agent_runs WHERE id = :id AND brief IS NOT NULL", { id: b.runId });
    const def = agent ? collectAgents(modules ?? (await load())).find((d) => d.id === agent) : null;
    if (!def || !canSee(c.session, def)) return Response.json({ code: "run_not_found" }, { status: 404 });
    const at = nowLocal();
    if (b.stage === "rating") {
        exec(
            c.db,
            `INSERT INTO agent_brief_feedback (run_id, user_id, rating, reasons, comment, at) VALUES (:r, :u, :g, NULL, '', :at)
             ON CONFLICT (run_id, user_id) DO UPDATE SET rating = :g, reasons = NULL, comment = '', at = :at`,
            { r: b.runId, u: c.userId, g: b.rating, at },
        );
    } else {
        exec(
            c.db,
            `INSERT INTO agent_brief_feedback (run_id, user_id, rating, reasons, comment, at) VALUES (:r, :u, :g, :rs, :c, :at)
             ON CONFLICT (run_id, user_id) DO UPDATE SET rating = :g, reasons = :rs, comment = :c, at = :at`,
            { r: b.runId, u: c.userId, g: b.rating, rs: JSON.stringify(b.reasons), c: b.comment.trim(), at },
        );
    }
    return new Response(null, { status: 204 });
}

export type BadRun = { runId: number; startedAt: string; user: string; reasons: string[]; comment: string; input: unknown; findings: unknown; brief: unknown };

export function badRuns(db: Db, agent: string, limit = 20): BadRun[] {
    return rows<{ id: number; started_at: string; username: string; reasons: string | null; comment: string; input: string | null; findings: string | null; brief: string | null }>(
        db,
        `SELECT r.id, r.started_at, u.username, f.reasons, f.comment, r.input, r.findings, r.brief
           FROM agent_brief_feedback f JOIN agent_runs r ON r.id = f.run_id JOIN users u ON u.id = f.user_id
          WHERE r.agent = :a AND f.rating = 'down' ORDER BY r.id DESC LIMIT :n`,
        { a: agent, n: limit },
    ).map((r) => ({
        runId: r.id, startedAt: r.started_at, user: r.username, reasons: r.reasons ? (JSON.parse(r.reasons) as string[]) : [], comment: r.comment,
        input: r.input ? JSON.parse(r.input) : null, findings: r.findings ? JSON.parse(r.findings) : [], brief: r.brief ? JSON.parse(r.brief) : null,
    }));
}
