export const PORTAL = "portal";

export const ADMIN = "portal.admin";

const isPortalGrant = (g: string) => g !== ADMIN && (g === PORTAL || g.startsWith(`${PORTAL}.`));

export function isPortalOnly(grants: readonly string[]): boolean {
    return grants.includes(PORTAL) && grants.every(isPortalGrant);
}
