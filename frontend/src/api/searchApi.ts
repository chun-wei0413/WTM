import type { PickResult, SearchResult } from './types';
import { enc, request, send } from './http';

export const searchApi = {
  preparePick: () => request<void>('POST', '/api/templates/pick/prepare'),

  search: (query: string, limit = 10) =>
    request<SearchResult[]>('GET', `/api/templates/search?q=${enc(query)}&limit=${limit}`),

  async pick(situation: string, onSelection: (result: PickResult) => void, signal?: AbortSignal): Promise<PickResult> {
    const response = await send('POST', '/api/templates/pick/stream', { json: { situation }, signal });
    if (!response.body) throw new Error('Missing pick response');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let selection: PickResult | undefined;
    try {
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        if (!selection) {
          const newline = buffer.indexOf('\n');
          if (newline >= 0) {
            selection = JSON.parse(buffer.slice(0, newline)) as PickResult;
            onSelection(selection);
            if (!selection.chosen) return selection;
            buffer = buffer.slice(newline + 1);
          }
        }
        if (done) break;
      }
      if (!selection) throw new Error('Missing pick selection');
      const { reason } = JSON.parse(buffer) as { reason: string | null };
      return { ...selection, reason };
    } finally {
      reader.releaseLock();
    }
  },
};
