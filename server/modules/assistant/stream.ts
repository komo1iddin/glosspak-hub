import "server-only";

import { AssistantError, type Asked } from "./service";

export function sse(kind: string, data: unknown): string {
    return `event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`;
}

export const runningChats = new Map<number, AbortController>();

export function stopChat(chatId: number): boolean {
    const ctrl = runningChats.get(chatId);
    ctrl?.abort();
    return Boolean(ctrl);
}

export function streamed(make: () => (send: (kind: string, data: Record<string, unknown>) => void, signal: AbortSignal) => Promise<Asked>): Response {
    const ctrl = new AbortController();
    let closed = false;
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const enc = new TextEncoder();
    let chatId: number | null = null;
    const send = (kind: string, data: unknown) => {
        if (kind === "chat" && chatId === null) {
            const id = Number((data as { chatId?: unknown }).chatId);
            if (Number.isInteger(id)) runningChats.set((chatId = id), ctrl);
        }
        if (closed) return;
        try {
            controller.enqueue(enc.encode(sse(kind, data)));
        } catch {
            closed = true;
        }
    };
    const stream = new ReadableStream<Uint8Array>({
        start(ctl) {
            controller = ctl;
        },
        cancel() {
            closed = true;
        },
    });
    const work = async () => {
        try {
            send("done", await make()(send, ctrl.signal));
        } catch (exc) {
            if (exc instanceof AssistantError) send("error", { code: exc.code, status: exc.status, ...exc.params });
            else {
                console.error("assistant answer failed", exc);
                send("error", { code: "unexpected", status: "error" });
            }
        } finally {
            if (chatId !== null && runningChats.get(chatId) === ctrl) runningChats.delete(chatId);
            if (!closed) {
                closed = true;
                controller.close();
            }
        }
    };
    void work();
    return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "x-accel-buffering": "no" } });
}
