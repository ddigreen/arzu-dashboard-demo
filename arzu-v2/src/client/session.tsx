import { createContext, useContext } from 'react';
import type { Me, SetupStatus } from '../shared/types';

export interface SessionValue {
  me: Me;
  today: string;
  /** Increments whenever the server reports a change; pages refetch on it. */
  dataVersion: number;
  queue: number;
  refreshPulse: () => void;
  /** "Первые шаги" status for the director and the administrator; null for everyone else. */
  setup: SetupStatus | null;
}

export const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('SessionContext missing');
  return value;
}
