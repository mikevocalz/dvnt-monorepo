"use client";
// Web leg of PendingCohostInvites. The component lives with the other web
// co-host invite UI in ./web/CohostInvites; this file lets the extensionless
// "./ui/PendingCohostInvites" export in the feature barrel resolve to it on web.
export { PendingCohostInvites } from "./web/CohostInvites";
