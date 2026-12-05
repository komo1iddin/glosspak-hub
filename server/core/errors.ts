import "server-only";

export class HubError extends Error {
    readonly code: string;
    readonly params: Record<string, unknown>;

    constructor(message: string, code = "error", params: Record<string, unknown> = {}) {
        super(message);
        this.name = "HubError";
        this.code = code;
        this.params = params;
    }
}

export class UnauthorizedError extends HubError {
    constructor(message = "Kirish talab qilinadi") {
        super(message, "unauthorized");
        this.name = "UnauthorizedError";
    }
}

export class ForbiddenError extends HubError {
    constructor(message = "Ruxsat yo'q", params: Record<string, unknown> = {}) {
        super(message, "forbidden", params);
        this.name = "ForbiddenError";
    }
}

export function httpStatus(exc: HubError): number {
    if (exc instanceof UnauthorizedError || exc.code === "unauthorized") return 401;
    if (exc instanceof ForbiddenError || exc.code === "forbidden") return 403;
    return 400;
}

export class MappingError extends HubError {
    constructor(message: string) {
        super(message, "mapping");
        this.name = "MappingError";
    }
}

export function errorMessage(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}
