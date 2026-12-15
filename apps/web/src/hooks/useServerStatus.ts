import { useSyncExternalStore } from 'react';
import { getServerStatus, subscribeServerStatus, type ServerStatus } from '../lib/warmup.ts';

export function useServerStatus(): ServerStatus {
  return useSyncExternalStore(subscribeServerStatus, getServerStatus, getServerStatus);
}
