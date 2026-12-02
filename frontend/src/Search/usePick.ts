import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import type { Picked } from './searchTypes';

/** Show the search ranking as soon as it arrives, then fill in the reason. */
export function usePick() {
  const [picked, setPicked] = useState<Picked>({ state: 'idle' });
  // Only the newest request may show its answer; an older, slower one must not overwrite it.
  const active = useRef<AbortController | null>(null);

  const pickFor = useCallback(async (described: string) => {
    const situation = described.trim();
    if (!situation) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPicked({ state: 'loading' });
    try {
      const result = await api.pick(situation, (selection) => {
        if (!controller.signal.aborted) {
          setPicked({ state: selection.chosen ? 'explaining' : 'ready', result: selection });
        }
      }, controller.signal);
      if (!controller.signal.aborted) setPicked({ state: 'ready', result });
    } catch (error) {
      if (!controller.signal.aborted) {
        setPicked(previous => previous.state === 'explaining'
          ? { state: 'ready', result: previous.result }
          : { state: 'error', error });
      }
    }
  }, []);

  const clear = useCallback(() => {
    active.current?.abort();
    setPicked({ state: 'idle' });
  }, []);

  useEffect(
    () => () => {
      active.current?.abort();
    },
    [],
  );

  return { picked, pickFor, clear };
}
