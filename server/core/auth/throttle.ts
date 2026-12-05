import "server-only";

import { loginKey } from "./password";

export type ThrottleStore = { load: (since: number) => { key: string; at: number }[]; add: (key: string, at: number) => void; clear: (key: string) => void };

export class LoginThrottle {
    private fails = new Map<string, number[]>();
    private byIp = new Map<string, number[]>();

    constructor(
        readonly limit = 5,
        readonly windowMs = 300_000,
        readonly clock: () => number = () => Date.now(),
        readonly ipLimit = 20,
        private store: ThrottleStore | null = null,
    ) {}

    private loaded = false;

    attach(store: ThrottleStore): void {
        if (this.store === store) return;
        this.store = store;
        this.loaded = false;
    }

    private hydrate(): void {
        if (this.loaded || !this.store) return;
        this.loaded = true;
        try {
            for (const r of this.store.load(this.clock() - this.windowMs)) {
                const q = this.fails.get(r.key) ?? [];
                q.push(r.at);
                this.fails.set(r.key, q);
                const ip = r.key.split("\u0000")[0];
                this.byIp.set(ip, [...(this.byIp.get(ip) ?? []), r.at]);
            }
            for (const q of this.byIp.values()) q.sort((a, b) => a - b);
        } catch {
        }
    }

    private key(ip: string, username: string): string {
        return `${ip}\u0000${loginKey(username)}`;
    }

    private fresh(q: number[]): number[] {
        const now = this.clock();
        return q.filter((t) => now - t <= this.windowMs);
    }

    private recent(key: string): number[] {
        const q = this.fresh(this.fails.get(key) ?? []);
        this.fails.set(key, q);
        return q;
    }

    private prune(): void {
        const now = this.clock();
        for (const [k, q] of this.fails) if (!q.length || now - q[q.length - 1] > this.windowMs) this.fails.delete(k);
        for (const [k, q] of this.byIp) if (!q.length || now - q[q.length - 1] > this.windowMs) this.byIp.delete(k);
    }

    ipBlocked(ip: string): boolean {
        this.hydrate();
        if (ip === "-") return false;
        const q = this.fresh(this.byIp.get(ip) ?? []);
        this.byIp.set(ip, q);
        return q.length >= this.ipLimit;
    }

    blocked(ip: string, username: string): boolean {
        const key = this.key(ip, username);
        return this.ipBlocked(ip) || (this.fails.has(key) && this.recent(key).length >= this.limit);
    }

    failed(ip: string, username: string): void {
        this.hydrate();
        if (this.fails.size > 10_000) this.prune();
        const key = this.key(ip, username);
        this.recent(key).push(this.clock());
        try {
            this.store?.add(key, this.clock());
        } catch {
        }
        this.byIp.set(ip, [...this.fresh(this.byIp.get(ip) ?? []), this.clock()]);
    }

    reset(ip: string, username: string): void {
        const key = this.key(ip, username);
        this.fails.delete(key);
        try {
            this.store?.clear(key);
        } catch {
        }
    }

    clear(): void {
        this.fails.clear();
        this.byIp.clear();
    }

    get size(): number {
        return this.fails.size;
    }
}
