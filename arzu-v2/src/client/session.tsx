import { createContext, useContext } from 'react';
import type { Me, Reminder } from '../shared/types';

export interface SessionValue {
  me: Me;
  today: string;
  /** Increments whenever the server reports a change; pages refetch on it. */
  dataVersion: number;
  queue: number;
  /** "Забыли пароль?" requests the director or the administrator can answer. */
  requests: number;
  /** The person's own daily reports for today that are not sent yet or were returned. */
  reminders: Reminder[];
  refreshPulse: () => void;
  /** Updates the signed-in person after a profile change (photo, password). */
  updateMe: (patch: Partial<Me>) => void;
}

export const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('SessionContext missing');
  return value;
}
