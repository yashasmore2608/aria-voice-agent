import { Phone } from './icons.tsx';

const TRY = [
  ['Where is my order? It’s 101, and my number ends in 4321.', 'Order lookup'],
  ['मुझे अपना order 103 cancel करना है।', 'Hinglish, confirm, then cancel'],
  ['मेरा rose toner टूटा हुआ आया है।', 'Damaged item, goes to a person'],
  ['I opened the night cream. Can I still return it?', 'Return policy'],
  ['Cancel my gift box, order 105.', 'Refused, already shipped'],
  ['What is the capital of France?', 'Off topic'],
];

export function Home({ onStart }: { onStart(): void }) {
  return (
    <div className="page scroll">
      <header className="hero">
        <div className="cover big" aria-hidden="true">
          <svg viewBox="0 0 200 200"><g stroke="currentColor" strokeWidth="15" strokeLinecap="round"><path d="M40 86v28M70 58v84M100 34v132M130 66v68M160 90v20" /></g></svg>
        </div>
        <div>
          <p>Voice support for Aura Skincare</p>
          <h1>Aria</h1>
          <p className="hero-about">Tracks orders, cancels them, explains returns, and brings in a person when she should. Speak English, हिन्दी or Hinglish.</p>
        </div>
      </header>
      <div className="actions">
        <button className="start" onClick={onStart}><Phone size={22} /> Start call</button>
        <span className="hint">Uses your microphone. Headphones help, but aren’t needed.</span>
      </div>
      <table className="tracks">
        <thead><tr><th>#</th><th>Try saying</th><th>What it tests</th></tr></thead>
        <tbody>
          {TRY.map(([line, tests], i) => <tr key={line}><td>{i + 1}</td><td>{line}</td><td>{tests}</td></tr>)}
        </tbody>
      </table>
    </div>
  );
}
