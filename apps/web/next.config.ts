import fs from 'fs';
import { resolveNextWebBackend } from '../../packages/supabase/src/web-backend.cjs';
import path from 'path';
import type { NextConfig } from 'next';
import type { Compiler, Compilation } from 'webpack';
import { withPayload } from '@payloadcms/next/withPayload';
import { withSentryConfig } from '@sentry/nextjs';
import { localVerificationSentryOptions } from '../../scripts/local-web-verification.cjs';
import { checkInstalledPublisher, withOrientationCache } from '../../scripts/lynk-orientation-build.cjs';
import { tronReactNativeRule } from './src/platform/tron-webpack-rule.js';

class CopySkiaPlugin {
  apply(compiler: Compiler) {
    compiler.hooks.thisCompilation.tap('CopySkiaPlugin', (compilation: Compilation) => {
      compilation.hooks.processAssets.tapPromise(
        {
          name: 'copy-skia',
          // @ts-ignore
          stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL,
        },
        async () => {
          const { sources } = compiler.webpack;
          const src = require.resolve('canvaskit-wasm/bin/full/canvaskit.wasm');
          if (!compilation.getAsset('canvaskit.wasm')) {
            compilation.emitAsset(
              'canvaskit.wasm',
              new sources.RawSource(await fs.promises.readFile(src)),
            );
          }
        },
      );
    });
  }
}

// Resolve once so browser data, SSR auth and both proxies target one backend.
// Invalid explicit overrides fail the build instead of falling back to production.
const webBackend = resolveNextWebBackend(process.env);

const nextConfig: NextConfig = {
  // reactStrictMode left at the Next default (true). The reanimated 4.4.1
  // _updatePropsJS double-mount crash that forced it off is gone since the
  // 4.5.3 bump; verified `/` renders clean under StrictMode.
  // ponytail: the TS gate moved OUT of `next build` and into the `build` script
  // (`tsc --noEmit && next build`). Next runs its checker while the whole
  // webpack compilation is still resident; on Vercel's 2-core/8GB builder that
  // combined peak got SIGKILLed by the container OOM killer (the check ran 9.6
  // min, then .next/routes-manifest.json was missing). Sequential processes
  // never stack their peaks. `npx tsc --noEmit` is still the floor — it just
  // runs first, and a type error still fails the deploy.
  typescript: { ignoreBuildErrors: true },
  // ponytail: opt-in only. Client source maps are the one way to attribute bytes
  // in a shared chunk to the packages that put them there — Sentry deletes its
  // uploads, and the production chunks carry no module paths. Off by default so
  // normal builds don't pay for it: ANALYZE_SOURCEMAPS=1 pnpm build.
  productionBrowserSourceMaps: process.env.ANALYZE_SOURCEMAPS === '1',
  // Keep only the genuinely server-only AWS SDK external. Do NOT externalize
  // @payloadcms/storage-s3 / plugin-cloud-storage — they ship the admin's
  // client component (S3ClientUploadHandler, referenced from the import map),
  // and externalizing them breaks /admin's build-time page-data collection.
  serverExternalPackages: ['@aws-sdk/client-s3', '@smithy/node-http-handler'],
  /**
   * Next only inlines NEXT_PUBLIC_*, so every EXPO_PUBLIC_* the shared packages
   * read is `undefined` in the browser. `features/stickers/api/klipy.ts` reads
   * EXPO_PUBLIC_KLIPY_API_KEY, found an empty string on web, and took its
   * missing-key branch — Klipy content rendered on native and silently fell
   * back to bundled reactions on web.
   *
   * Same exposure as native, where this key is already inlined into the app
   * bundle: EXPO_PUBLIC_* is public by definition. Anything secret must not
   * come through here.
   */
  env: {
    NEXT_PUBLIC_SUPABASE_URL: webBackend.supabaseUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: webBackend.supabaseAnonKey,
    EXPO_PUBLIC_SUPABASE_URL: webBackend.supabaseUrl,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: webBackend.supabaseAnonKey,
    EXPO_PUBLIC_AUTH_URL: webBackend.authUrl,
    // Reuse the public Maps build configuration used by shared Expo code.
    // No server-only, Places, or native manifest credential fallback.
    EXPO_PUBLIC_GOOGLE_MAPS_API_KEY: process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY,
    EXPO_PUBLIC_KLIPY_API_KEY: process.env.EXPO_PUBLIC_KLIPY_API_KEY,
    // Optional DVNT ingress for Lynk WebRTC signaling (infra/lynk-rtc-ingress).
    EXPO_PUBLIC_LYNK_RTC_ORIGIN: process.env.EXPO_PUBLIC_LYNK_RTC_ORIGIN,
    // Next doesn't inline EXPO_PUBLIC_* by default. Without this flag, the
    // shared Better Auth client falls back to a cross-origin Supabase endpoint,
    // so /admin cannot see the app session cookie. The Next /api/auth rewrite
    // already supplies the first-party endpoint; native Expo is unaffected.
    EXPO_PUBLIC_AUTH_SAME_ORIGIN: 'true',
  },
  transpilePackages: [
    'react-native',
    'react-native-web',
    'react-native-css-interop',
    'nativewind',
    'solito',
    'three',
    'gsap',
    'expo',
    'expo-modules-core',
    '@expo/ui',
    '@expo/html-elements',
    '@react-native-community/datetimepicker',
    '@react-native-community/slider',
    'expo-apple-authentication',
    'expo-asset',
    'expo-audio',
    'expo-battery',
    'expo-blur',
    'expo-calendar',
    'expo-camera',
    'expo-clipboard',
    'expo-constants',
    'expo-crypto',
    'expo-device',
    'expo-file-system',
    'expo-font',
    'expo-haptics',
    'expo-image',
    'expo-image-manipulator',
    'expo-image-picker',
    'expo-linear-gradient',
    'expo-linking',
    'expo-live-photo',
    'expo-local-authentication',
    'expo-localization',
    'expo-location',
    'expo-maps',
    'expo-media-library',
    'expo-network',
    'expo-notifications',
    'expo-paste-input',
    'expo-print',
    'expo-router',
    'expo-screen-capture',
    'expo-screen-orientation',
    'expo-secure-store',
    'expo-share-intent',
    'expo-sharing',
    'expo-splash-screen',
    'expo-status-bar',
    'expo-symbols',
    'expo-system-ui',
    'expo-updates',
    'expo-video',
    'expo-video-thumbnails',
    'expo-web-browser',
    '@legendapp/list',
    '@legendapp/motion',
    '@dvnt/ui',
    '@dvnt/app',
    '@dvnt/api',
    '@dvnt/cms',
    '@dvnt/core',
    '@dvnt/functions',
    '@dvnt/observability',
    '@dvnt/types',
    '@shopify/react-native-skia',
    // NYC-Tron UI ships ESM `dist/` that imports `react-native`. Bundling it
    // (instead of leaving it external on the server) is what lets the scoped
    // alias in `webpack` below reach it.
    '@nyc-tron/core',
    '@nyc-tron/ui',
    '@nyc-tron/expo-controls',
    '@nyc-tron/panes',
    '@nyc-tron/reserved-regions',
  ],
  // Solito Image → next/image. App media is served from Bunny CDN and
  // dvntapp.live; avatars/assets also come from Supabase storage.
  images: {
    // Next's image optimizer refuses upstream images that resolve to a private
    // IP (SSRF guard). In dev the Payload CMS is on localhost:5173 (→ 127.0.0.1),
    // so optimization is skipped locally; production media is served from the
    // public CDN/domains below and stays fully optimized.
    unoptimized: process.env.NODE_ENV !== 'production',
    remotePatterns: [
      { protocol: 'https', hostname: '**.b-cdn.net' },
      { protocol: 'https', hostname: 'dvntapp.live' },
      { protocol: 'https', hostname: '**.dvntapp.live' },
      { protocol: 'https', hostname: '**.supabase.co' },
      // Local Payload (web-vite) media in dev.
      { protocol: 'http', hostname: 'localhost', port: '5173' },
    ],
  },
  // Same-origin auth proxy. Better Auth sets its session cookie on the request
  // host; calling the Supabase edge function cross-origin from localhost makes
  // that cookie third-party (browsers drop it → login/likes/comments silently
  // fail to persist a session). Proxying /api/auth/* through Next makes the
  // cookie FIRST-party. Pairs with EXPO_PUBLIC_AUTH_SAME_ORIGIN + the web auth
  // client pointing its baseURL at window.location.origin + basePath /api/auth.
  async rewrites() {
    const authUrl = webBackend.authUrl;
    return [
      { source: '/api/auth/:path*', destination: `${authUrl}/api/auth/:path*` },
      // Same-origin EDGE-FUNCTION proxy. Browser calls to
      // supabase.co/functions/v1 are a cross-origin fetch that privacy
      // extensions / flaky networks can kill outright ("Failed to send a
      // request to the Edge Function" — seen live on the onboarding save).
      // The web supabase client rewrites functions URLs to /api/fn/* (see
      // packages/supabase/src/client.web.ts), making every edge call
      // first-party — same rationale as the /api/auth proxy above and the
      // Sentry /monitoring tunnel.
      {
        source: '/api/fn/:path*',
        destination: `${webBackend.supabaseUrl}/functions/v1/:path*`,
      },
    ];
  },
  // The authenticated web app lives under /feed (the AppShell). Native routes
  // protected screens at bare paths (e.g. /(protected)/sneaky-lynk/room/[id]),
  // so bare /sneaky-lynk/* web links — shared URLs, deep links, older clients —
  // would 404. Redirect them to the canonical /feed/sneaky-lynk/* route.
  async redirects() {
    return [
      // Canonical host. Browsing/installing the PWA from the Vercel default
      // domain names the installed app "dvnt-blog" (Chrome falls back to the
      // hostname for app identity there). Force everyone onto dvntapp.live.
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'dvnt-blog.vercel.app' }],
        destination: 'https://dvntapp.live/:path*',
        permanent: true,
      },
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'dvnt-blog-mikefacesnys-projects.vercel.app' }],
        destination: 'https://dvntapp.live/:path*',
        permanent: true,
      },
      {
        source: '/sneaky-lynk/:path*',
        destination: '/feed/sneaky-lynk/:path*',
        permanent: false,
      },
      // Phone comp claim links (packages/app/lib/tickets/comp-claim-message.ts,
      // _shared/comp-claim-links.ts). Must come before /ticket/:path*: the
      // claim page is public so a signed-out recipient can sign in from it,
      // and the /feed shell would bounce them to the landing page and lose
      // the link.
      {
        source: '/ticket/claim/:token',
        destination: '/public/tickets/claim/:token',
        permanent: false,
      },
      // Same deal for tickets: native routes the pass at /(protected)/ticket/[id],
      // and shared "View ticket" links go out with that bare path. Without this
      // they land on the Next 404.
      {
        source: '/ticket/:path*',
        destination: '/feed/ticket/:path*',
        permanent: false,
      },
      {
        source: '/events/my-tickets',
        destination: '/feed/events/my-tickets',
        permanent: false,
      },
      // ── Short share links ───────────────────────────────────────────
      // packages/app/lib/deep-linking/share-link.ts mints these for every
      // share sheet in the app, and ROUTE_REGISTRY resolves them on native.
      // On web they had no route at all: verified against production, /e/,
      // /u/, /story/, /chat/, /sl/ and /comments/ all returned 404, so every
      // link a user texted a friend was dead unless they had the app. /p/:id
      // was fixed this way already (see app/(frontend)/p/[id]/page.tsx —
      // "Was a 404 — every shared post link was dead on web"); the rest never
      // got the same treatment.
      //
      // /e/ and /u/ target the PUBLIC screens on purpose, mirroring
      // resolveGuestPublicTarget in lib/deep-linking/link-engine.ts: a shared
      // event link must let a signed-out recipient see the event and buy a
      // ticket without an account. Sending that traffic to /feed would put a
      // login wall at the top of the ticket funnel.
      {
        source: '/e/:id',
        destination: '/public/events/:id',
        permanent: false,
      },
      {
        source: '/u/:username',
        destination: '/public/profile/:username',
        permanent: false,
      },
      {
        source: '/tickets/guest/:token',
        destination: '/public/tickets/guest/:token',
        permanent: false,
      },
      // Stripe/native return paths — a buyer bounced here should land on the
      // pass they just bought, not a 404.
      {
        source: '/tickets/success',
        destination: '/feed/events/my-tickets',
        permanent: false,
      },
      {
        source: '/tickets/cancel',
        destination: '/feed/events',
        permanent: false,
      },
      {
        source: '/my-tickets',
        destination: '/feed/events/my-tickets',
        permanent: false,
      },
      // More specific first: /comments/replies/:id must not be eaten by
      // /comments/:postId.
      {
        source: '/comments/replies/:commentId',
        destination: '/feed/comments/replies/:commentId',
        permanent: false,
      },
      {
        source: '/comments/:postId',
        destination: '/feed/comments/:postId',
        permanent: false,
      },
      {
        source: '/story/:id',
        destination: '/feed/story/:id',
        permanent: false,
      },
      {
        source: '/chat/:id',
        destination: '/feed/chat/:id',
        permanent: false,
      },
      {
        source: '/sl/:id',
        destination: '/feed/sneaky-lynk/room/:id',
        permanent: false,
      },
    ];
  },
  webpack: (config, { webpack }) => {
    // NSFWJS ships self-contained Browserify UMD model data. Do not parse its
    // private require(id, fallback) runtime as webpack imports. Only MobileNet
    // is imported by the browser-local scanner; inference stays lazy.
    config.module.noParse = [
      ...(Array.isArray(config.module.noParse) ? config.module.noParse : config.module.noParse ? [config.module.noParse] : []),
      /nsfwjs[\\/]dist[\\/]models[\\/]mobilenet_v2[\\/].*\.min\.js$/,
    ];
    // Never reuse an unpatched SDK from a restored webpack node_modules cache.
    withOrientationCache(config, checkInstalledPublisher());
    config.resolve.alias = {
      ...(config.resolve.alias || {}),
      'react-native$': path.resolve(__dirname, 'src/platform/react-native-web.ts'),
      // expo-router → next/navigation bridge (shared screens render on Next).
      'expo-router$': path.resolve(__dirname, 'src/platform/expo-router.web.tsx'),
      '@sentry/react-native$': path.resolve(
        __dirname,
        'src/platform/sentry-react-native.web.ts',
      ),
      'lucide-react-native$': path.resolve(
        __dirname,
        'src/platform/lucide-react-native.web.ts',
      ),
      '@react-native-community/datetimepicker$': path.resolve(
        __dirname,
        'src/platform/datetimepicker.web.tsx',
      ),
      'react-native-pager-view$': path.resolve(
        __dirname,
        'src/platform/pager-view.web.tsx',
      ),
      'react-native-vision-camera$': path.resolve(
        __dirname,
        'src/platform/vision-camera.web.tsx',
      ),
      'react-native-vision-camera-barcode-scanner$': path.resolve(
        __dirname,
        'src/platform/vision-camera-barcode-scanner.web.ts',
      ),
      'react-native-qrcode-svg$': path.resolve(
        __dirname,
        'src/platform/qrcode-svg.web.tsx',
      ),
      // Native TurboModule package — the Lynk room's native transport. Shared
      // barrels drag it web-side; the shim cuts the edge. See the file header.
      'react-native-moq$': path.resolve(
        __dirname,
        'src/platform/react-native-moq.web.ts',
      ),
      '@fishjam-cloud/react-native-client$': path.resolve(
        __dirname,
        'src/platform/fishjam-react-native-client.web.tsx',
      ),
      '@fishjam-cloud/react-native-webrtc$': path.resolve(
        __dirname,
        'src/platform/fishjam-react-native-webrtc.web.ts',
      ),
      '@stripe/stripe-react-native$': path.resolve(
        __dirname,
        'src/platform/stripe-react-native.web.tsx',
      ),
      'react-native-reanimated/scripts/validate-worklets-version': path.resolve(
        __dirname,
        'src/platform/validate-worklets-version.ts',
      ),
      // NativeWind v5 dropped jsx-runtime exports; @expo/ui community components
      // still reference them — redirect to React's own runtime. (We deliberately
      // do NOT route this through react-native-css-interop: on this Next build
      // Tailwind is compiled to plain global CSS by @tailwindcss/postcss, so
      // forwarding `className` onto RNW components only collides with RNW's own
      // atomic css-view-* classes. Shared .web screens use raw semantic HTML
      // tags + Tailwind className instead — those have no RNW class to fight.)
      'nativewind/jsx-runtime': 'react/jsx-runtime',
      'nativewind/jsx-dev-runtime': 'react/jsx-dev-runtime',
      // Required by Skia web — suppress reanimated bundle warnings
      'react-native-reanimated/package.json': require.resolve(
        'react-native-reanimated/package.json',
      ),
      'react-native-reanimated': require.resolve('react-native-reanimated'),
      // Skia doesn't need the RN asset registry on web
      'react-native/Libraries/Image/AssetRegistry': false,
    };
    config.resolve.extensions = [
      '.web.ts',
      '.web.tsx',
      '.web.js',
      ...config.resolve.extensions,
    ];
    // Skia uses fs/path at build time only — stub them in the browser bundle
    config.resolve.fallback = {
      ...(config.resolve.fallback || {}),
      fs: false,
      path: false,
    };
    config.module.rules.push({
      test: /\.(mp4|mov|webm|ttf|otf)$/i,
      type: 'asset/resource',
    });
    // NYC-Tron components style React Native primitives through `className`,
    // which the app-wide `react-native$` alias above drops. For modules inside
    // @nyc-tron only, resolve `react-native` to a build of React Native Web
    // that forwards the classes to the DOM. App code keeps the plain alias.
    // `scripts/test-tron-next-bridge.cjs` renders a Tron Button through this
    // same rule and measures its colours in Chrome.
    config.module.rules.push(tronReactNativeRule(__dirname));
    config.plugins = [
      ...(config.plugins ?? []),
      new CopySkiaPlugin(),
      // expo-media-library works on web EXCEPT its newer `ExpoMediaLibraryNext`
      // native module (no web build, imported unconditionally → hard crash).
      // Swap just that module for a web stub so the package loads; real picking
      // uses the browser/expo-image-picker file input.
      new webpack.NormalModuleReplacementPlugin(
        /(^|[\\/])ExpoMediaLibraryNext$/,
        path.resolve(__dirname, 'src/platform/expo-media-library-next.web.ts'),
      ),
      // RN globals + EXPO_PUBLIC_* env the shared code expects (Metro/Vite define
      // these; webpack must too). Values come from apps/web/.env via process.env.
      new webpack.DefinePlugin({
        __DEV__: JSON.stringify(process.env.NODE_ENV !== 'production'),
        // webpack 5 dropped the automatic Node `global` shim. RN/worklets code
        // that references bare `global` otherwise throws "global is not defined"
        // and blanks the whole app. Map it to globalThis (Metro/Vite do this too).
        global: 'globalThis',
        'process.env.EXPO_OS': JSON.stringify('web'),
        'process.env.EXPO_PUBLIC_SUPABASE_URL': JSON.stringify(
          webBackend.supabaseUrl,
        ),
        'process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY': JSON.stringify(
          webBackend.supabaseAnonKey,
        ),
        'process.env.EXPO_PUBLIC_AUTH_URL': JSON.stringify(
          webBackend.authUrl,
        ),
        // Web auth client routes through the same-origin /api/auth proxy above.
        'process.env.EXPO_PUBLIC_AUTH_SAME_ORIGIN': JSON.stringify(
          'true',
        ),
      }),
    ];
    return config;
  },
};

// withPayload wraps the existing custom webpack config (RNW aliases, Skia,
// DefinePlugin) and adds Payload's serverExternalPackages + admin handling.
// devBundleServerPackages:false keeps Payload's server deps external in dev so
// the heavy RNW/Skia webpack pipeline doesn't try to bundle pg/sharp/payload.
// withSentryConfig wraps LAST so it sees the final config: /monitoring tunnel
// (ad blockers eat direct beacons → wrong Web Vitals), source-map upload when
// SENTRY_AUTH_TOKEN is present (silently skipped otherwise), release naming
// dvnt@<version>+<sha> shared with mobile/edge.
// Local verification must not upload code, release metadata, or telemetry.
// This opt-in is rejected on Vercel so it cannot silently disable release monitoring.
const localSentry = localVerificationSentryOptions(process.env);
const gitSha = (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7);
process.env.SENTRY_RELEASE = `dvnt@${process.env.npm_package_version || '0.1.0'}${gitSha ? `+${gitSha}` : ''}`;

export default withSentryConfig(
  withPayload(nextConfig, { devBundleServerPackages: false }),
  {
    org: '5th-galaxy-studios',
    project: 'dvnt-web',
    silent: !process.env.CI,
    ...localSentry,
    tunnelRoute: '/monitoring',
    disableLogger: true,
    widenClientFileUpload: true,
    // Sentry deletes client maps after upload, which is right for a normal
    // build and defeats ANALYZE_SOURCEMAPS=1. Option name verified against
    // node_modules/@sentry/nextjs/build/types/config/types.d.ts:239.
    sourcemaps: { deleteSourcemapsAfterUpload: process.env.ANALYZE_SOURCEMAPS !== '1', ...localSentry.sourcemaps },
    release: {
      name: process.env.SENTRY_RELEASE,
      ...localSentry.release,
      // The installed bundler plugin accepts false, but Next's wrapper type omits it.
      // @ts-expect-error Explicitly forbid remote commit association in local-only mode.
      setCommits: localSentry.release?.setCommits,
    },
  },
);
