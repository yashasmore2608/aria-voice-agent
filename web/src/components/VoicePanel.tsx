import { useEffect, useRef, useState } from 'react';
import type { LanguageSetting, ReplyLength, Tone, VoiceOption, VoiceSettings } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { Play, Stop } from './icons.tsx';

const TONES: Record<Tone, string> = {
  Friendly: '“Good news, it’s out for delivery! You’ll have it by 6.”',
  Formal: '“Certainly. Your order is expected by 6 PM today.”',
  Empathetic: '“I know waiting is stressful. It should reach you by 6.”',
};
const LANGUAGES: [LanguageSetting, string][] = [['Auto', 'Auto-detect'], ['English', 'English'], ['Hindi', 'Hindi'], ['Hinglish', 'Hinglish']];
const LENGTHS: ReplyLength[] = ['Short', 'Detailed'];

interface Props {
  settings: VoiceSettings; voices: VoiceOption[];
  onChange(patch: Partial<VoiceSettings>): void; onReset(): void; onError(err: unknown): void;
}

export function VoicePanel({ settings, voices, onChange, onReset, onError }: Props) {
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [draft, setDraft] = useState(settings.custom_instructions);
  const saved = draft === settings.custom_instructions;

  useEffect(() => setDraft(settings.custom_instructions), [settings.custom_instructions]);
  useEffect(() => {
    if (saved) return;
    const timer = setTimeout(() => onChange({ custom_instructions: draft }), 700);
    return () => clearTimeout(timer);
  }, [draft, saved, onChange]);

  async function preview(id: string) {
    audio.current?.pause();
    if (playing === id) return setPlaying(null);
    setPlaying(id);
    try {
      const url = URL.createObjectURL(await api.preview(id));
      audio.current = new Audio(url);
      audio.current.onended = () => { setPlaying(null); URL.revokeObjectURL(url); };
      await audio.current.play();
    } catch (err) { setPlaying(null); onError(err); }
  }

  return (
    <aside className="card panel scroll" aria-label="Voice control panel">
      <header className="card-head"><h2>Aria’s voice</h2><button className="text-button" onClick={onReset}>Reset to default</button></header>
      <p className="quiet">Every change applies from her next reply, even during a call.</p>

      <div className="control">
        <label htmlFor="speed">Speed <output>{settings.speed.toFixed(2).replace(/0$/, '')}x</output></label>
        <input id="speed" type="range" min={0.7} max={1.3} step={0.05} value={settings.speed}
          style={{ '--fill': `${((settings.speed - 0.7) / 0.6) * 100}%` } as React.CSSProperties}
          onChange={(e) => onChange({ speed: Number(e.target.value) })} />
      </div>

      <fieldset className="control">
        <legend>Tone</legend>
        <div className="tones">
          {(Object.keys(TONES) as Tone[]).map((t) => (
            <button key={t} data-tone={t} aria-pressed={settings.tone === t} onClick={() => onChange({ tone: t })}>{t}</button>
          ))}
        </div>
        <p className="sample">{TONES[settings.tone]}</p>
      </fieldset>

      <fieldset className="control">
        <legend>Voice</legend>
        {voices.map((v) => (
          <div key={v.id} className="voice" data-on={settings.voice === v.id}>
            <button className="icon-button round" onClick={() => preview(v.id)} aria-label={playing === v.id ? `Stop ${v.name}` : `Preview ${v.name}`}>
              {playing === v.id ? <Stop size={16} /> : <Play size={16} />}
            </button>
            <label>
              <span className="row-text"><b>{v.name}</b><span>{v.about}</span></span>
              <input type="radio" name="voice" checked={settings.voice === v.id} onChange={() => onChange({ voice: v.id })} />
            </label>
          </div>
        ))}
      </fieldset>

      <fieldset className="control">
        <legend>Language</legend>
        <div className="chips">{LANGUAGES.map(([value, name]) => (
          <button key={value} className="chip" aria-pressed={settings.language === value} onClick={() => onChange({ language: value })}>{name}</button>
        ))}</div>
      </fieldset>

      <fieldset className="control">
        <legend>Reply length</legend>
        <div className="chips">{LENGTHS.map((l) => (
          <button key={l} className="chip" aria-pressed={settings.reply_length === l} onClick={() => onChange({ reply_length: l })}>{l}</button>
        ))}</div>
      </fieldset>

      <div className="control">
        <label htmlFor="custom">Custom instructions <output>{saved ? '' : 'Saving…'}</output></label>
        <textarea id="custom" rows={4} maxLength={600} value={draft} onChange={(e) => setDraft(e.target.value)}
          placeholder="Tell customers about this week’s offer, 10% off orders above ₹999." />
        <p className="quiet">Good for offers and phrasing. Brand policies always win over what you write here.</p>
      </div>
    </aside>
  );
}
