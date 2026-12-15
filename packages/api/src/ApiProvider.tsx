'use client';

import type { ReactNode } from 'react';
import { useRef } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createDvntQueryClient } from './queryClient';
import { createPlatformPersister, shouldDehydrateQuery } from './persistence';
import { registerActiveQueryClient } from './activeQueryClient';

interface ApiProviderProps {
  children: ReactNode;
}

// Evicts every persisted cache when the deployed commit changes, so a release
// can never be read through a previous build's snapshot. Native uses a manual
// "v11" string for the same purpose.
const BUSTER = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || 'dev';

// Native persists for 30 minutes; web was defaulting to 24 HOURS, which is how
// a day-old feed survived a page load.
const MAX_AGE = 30 * 60 * 1000;

export function ApiProvider({ children }: ApiProviderProps) {
  // Built once per provider: a rebuilt client would drop the whole cache.
  const instances = useRef<{
    queryClient: ReturnType<typeof createDvntQueryClient>;
    persister: ReturnType<typeof createPlatformPersister>;
  } | null>(null);
  if (instances.current === null) {
    instances.current = { queryClient: createDvntQueryClient(), persister: createPlatformPersister() };
  }
  const { queryClient, persister } = instances.current;
  registerActiveQueryClient(queryClient);

  if (persister) {
    return (
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister,
          maxAge: MAX_AGE,
          buster: BUSTER,
          dehydrateOptions: { shouldDehydrateQuery },
        }}
      >
        {children}
      </PersistQueryClientProvider>
    );
  }

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
