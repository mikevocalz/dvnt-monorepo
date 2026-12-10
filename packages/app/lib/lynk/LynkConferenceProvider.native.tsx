/**
 * Fishjam provider for the app's Sneaky Lynk room. Wraps the whole room so
 * `useLynkConference` can run inside `useVideoRoom`.
 *
 * Signalling goes through the DVNT ingress (infra/lynk-rtc-ingress) when
 * EXPO_PUBLIC_LYNK_RTC_ORIGIN is set, as the web room does
 * (FishjamConference.web.tsx). react-client 0.29 treats an http(s) fishjamId
 * as the connect base (`utils/fishjamUrl.js`).
 */

import type { ReactNode } from "react";
import { FishjamProvider } from "@fishjam-cloud/react-native-client";
import { resolveFishjamAppId } from "@dvnt/app/lib/video/fishjam-config";
import { useVideoRoomStore } from "@dvnt/app/features/video/stores/video-room-store";

const reconnect = { maxAttempts: 3, initialDelay: 600, delay: 1200 };
// Camera: the SDK default of three simulcast layers. Microphone: one stream.
const audioConfig = { sentQualities: false as const };

export function lynkConnectBase(appId: string, ingress: string | undefined): string {
  return ingress ? `${ingress.replace(/\/+$/, "")}/api/v1/connect/${appId}` : appId;
}

export function LynkConferenceProvider({ children }: { children: ReactNode }) {
  // The join response names the app; before it arrives the build's own id
  // stands in, and no connection is made until a grant exists.
  const appId = useVideoRoomStore((s) => s.lynkConference?.appId) ?? resolveFishjamAppId();
  return (
    <FishjamProvider
      fishjamId={lynkConnectBase(appId, process.env.EXPO_PUBLIC_LYNK_RTC_ORIGIN)}
      reconnect={reconnect}
      audioConfig={audioConfig}
    >
      {children}
    </FishjamProvider>
  );
}
