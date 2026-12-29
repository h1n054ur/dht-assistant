import { createAuthClient } from "better-auth/react";
import {
  adminClient,
  magicLinkClient,
  organizationClient,
} from "better-auth/client/plugins";

/**
 * Same origin as the SPA, so no baseURL is needed. Session state comes from
 * Better Auth's own store rather than TanStack Query, because it owns the
 * cookie lifecycle and knows when to refetch.
 */
export const authClient = createAuthClient({
  basePath: "/api/auth",
  plugins: [
    magicLinkClient(),
    adminClient(),
    // Workspaces. The organization plugin supplies list/create/setActive and
    // the invitation flow; there is no parallel surface of our own.
    organizationClient(),
  ],
});

export const { useSession, signOut, organization, useActiveOrganization, useListOrganizations } =
  authClient;
