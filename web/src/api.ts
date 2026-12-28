import type { CallDetail, CallListItem, Order, VoiceOption, VoiceSettings } from '../../shared/types.ts';

async function ask<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
  }).catch(() => { throw new Error('The server cannot be reached. Check your connection.'); });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'The server had a problem. Please try again.');
  return res.json();
}

export interface AppState { settings: VoiceSettings; voices: VoiceOption[]; orders: Order[]; calls: CallListItem[]; has_key: boolean; max_call_ms: number }

export const api = {
  state: () => ask<AppState>('GET', '/state'),
  calls: () => ask<CallListItem[]>('GET', '/calls'),
  call: (id: string) => ask<CallDetail>('GET', `/calls/${id}`),
  saveSettings: (patch: Partial<VoiceSettings>) => ask<VoiceSettings>('PUT', '/settings', patch),
  resetSettings: () => ask<VoiceSettings>('POST', '/settings/reset'),
  resetOrders: () => ask<Order[]>('POST', '/orders/reset'),
  async preview(voice: string): Promise<Blob> {
    const res = await fetch(`/api/voices/${voice}/preview`);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'The preview could not be played.');
    return res.blob();
  },
};
