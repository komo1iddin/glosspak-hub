import "server-only";

import type { Session } from "@/server/core/auth";

import type { AssistantRules } from "./rules";

export const FABLE_PERMISSION = "assistant.fable";
export const WEB_PERMISSION = "assistant.web";
export const CODE_PERMISSION = "assistant.code";
export const CODE_SKILLS: readonly string[] = ["xlsx", "docx", "pptx", "pdf"];

export const isFable = (model: string): boolean => /^claude-fable-/.test(model);

export function modelsFor(session: Session, rules: AssistantRules): string[] {
    return rules.models.filter((m) => !isFable(m) || session.grants.includes(FABLE_PERMISSION));
}

export const webAllowed = (session: Session): boolean => session.grants.includes(WEB_PERMISSION);

export const codeAllowed = (session: Session): boolean => session.grants.includes(CODE_PERMISSION) && session.grants.includes("users.admin");
