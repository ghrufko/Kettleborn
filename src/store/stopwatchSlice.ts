import type { StateCreator } from 'zustand';
import { StopwatchRepository } from '../services';
import { LOCAL_USER_ID } from '../constants/localUser';
import type { AppStore, StopwatchSlice } from './types';

export const createStopwatchSlice: StateCreator<AppStore, [], [], StopwatchSlice> = (_set, get) => ({
  saveStopwatchResult: async ({ elapsedSeconds, laps, note }) => {
    const result = {
      id: `stopwatch-${Date.now()}`,
      completedAt: new Date().toISOString(),
      elapsedSeconds,
      laps,
      note: note && note.trim().length > 0 ? note.trim() : null,
    };
    await StopwatchRepository.saveResult(LOCAL_USER_ID, result);
    get().requestSync?.(); // Cloud Save: back it up right away (a no-op unless linked and enabled)
    return result;
  },

  getAllStopwatchResults: async () => {
    return StopwatchRepository.getAllForUser(LOCAL_USER_ID);
  },
});
