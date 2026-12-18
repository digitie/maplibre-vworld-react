'use client';

import { createContext, useContext } from 'react';

export interface VWorldApiContextValue {
  apiKey: string;
}

export const VWorldApiContext = createContext<VWorldApiContextValue>({
  apiKey: '',
});

export function useVWorldApiKey(): string {
  return useContext(VWorldApiContext).apiKey;
}
