import { useCallback, useEffect, useRef, useState } from 'react';
import type { CallDetail, CallListItem, Order, VoiceOption, VoiceSettings } from '../../shared/types.ts';
import { api } from './api.ts';
import { useCall } from './useCall.ts';
import { OrdersCard } from './components/OrdersCard.tsx';
import { CallsCard } from './components/CallsCard.tsx';
import { Home } from './components/Home.tsx';
import { LiveTranscript } from './components/LiveTranscript.tsx';
import { CallPage } from './components/CallPage.tsx';
import { VoicePanel } from './components/VoicePanel.tsx';
import { CallBar } from './components/CallBar.tsx';
import { Close } from './components/icons.tsx';

export function App() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [calls, setCalls] = useState<CallListItem[]>([]);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [settings, setSettings] = useState<VoiceSettings | null>(null);
  const [opened, setOpened] = useState<CallDetail | null>(null);
  const [error, setError] = useState('');

  const report = useCallback((err: unknown) => setError(err instanceof Error ? err.message : String(err)), []);
  const refreshCalls = useCallback(() => api.calls().then(setCalls).catch(report), [report]);

  useEffect(() => {
    api.state().then((s) => {
      setOrders(s.orders); setCalls(s.calls); setVoices(s.voices); setSettings(s.settings);
      if (!s.has_key) setError('Calls are off: the server has no SARVAM_API_KEY. Add it to .env and restart.');
    }).catch(report);
  }, [report]);

  const live = useCall({
    onOrders: setOrders,
    onRecord: (call) => { setOpened(call); void refreshCalls(); },
    onError: setError,
  });
  const { settingsChanged } = live;
  const onCall = live.call !== null && live.call.status !== 'ended';

  // Show the change at once, then save. Answers to older saves are ignored so a dragged slider never jumps back.
  const saves = useRef(0);
  const change = useCallback((patch: Partial<VoiceSettings>) => {
    setSettings((s) => s && { ...s, ...patch });
    const mine = ++saves.current;
    api.saveSettings(patch).then((saved) => { settingsChanged(); if (mine === saves.current) setSettings(saved); }).catch(report);
  }, [report, settingsChanged]);

  // On a phone the call sits above the lists, so bring it into view.
  const toTop = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  const startCall = () => { setError(''); setOpened(null); toTop(); void live.start(); };
  const openCall = (id: string) => api.call(id).then((c) => { if (!onCall) live.clear(); setOpened(c); toTop(); }).catch(report);

  return (
    <div className="app">
      <aside className="left">
        <OrdersCard orders={orders} onReset={() => api.resetOrders().then(setOrders).catch(report)} />
        <CallsCard calls={calls} openId={opened?.id ?? null} onOpen={openCall} />
      </aside>

      <main className="stage card">
        {error && (
          <div className="error" role="alert">
            <span>{error}</span>
            <button className="icon-button" onClick={() => setError('')} aria-label="Dismiss"><Close size={18} /></button>
          </div>
        )}
        {opened ? <CallPage key={opened.id} call={opened} onBack={() => setOpened(null)} backLabel={onCall ? 'Back to the live call' : 'Back'} />
          : live.call ? <LiveTranscript call={live.call} />
          : <Home onStart={startCall} />}
      </main>

      {settings && (
        <VoicePanel settings={settings} voices={voices} onChange={change} onError={report}
          onReset={() => api.resetSettings().then((s) => { settingsChanged(); setSettings(s); }).catch(report)} />
      )}

      <CallBar live={live} onCall={onCall} settings={settings} onStart={startCall} onShow={() => setOpened(null)} />
    </div>
  );
}
