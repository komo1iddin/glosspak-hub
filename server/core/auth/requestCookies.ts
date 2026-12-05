import "server-only";

export type CookieSetOptions = {
    httpOnly?: boolean;
    sameSite?: "strict" | "lax" | "none";
    secure?: boolean;
    path?: string;
    maxAge?: number;
};

export type CookieStore = {
    get(name: string): { name: string; value: string } | undefined;
    set(name: string, value: string, options?: CookieSetOptions): void;
    delete(name: string): void;
};

export async function cookies(): Promise<CookieStore> {
    const start = await import("@tanstack/react-start/server");
    return {
        get: (name) => {
            const value = start.getCookie(name);
            return value === undefined ? undefined : { name, value };
        },
        set: (name, value, options) => start.setCookie(name, value, options),
        delete: (name) => start.deleteCookie(name, { path: "/" }),
    };
}
