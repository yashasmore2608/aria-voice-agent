// Small hand-drawn set, 24px grid.
const Icon = ({ d, size = 24 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={d} /></svg>
);
type P = { size?: number };
const PHONE = 'M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.2.4 2.4.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.500c.6 0 1 .4 1 1 0 1.200.2 2.400.6 3.600.1.3 0 .7-.2 1z';
export const Phone = (p: P) => <Icon d={PHONE} {...p} />;
export const HangUp = ({ size = 24 }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={PHONE} transform="rotate(135 12 12)" /></svg>
);
export const Play = (p: P) => <Icon d="M7 4.500v15a.7.7 0 0 0 1.050.6l12.500-7.500a.7.7 0 0 0 0-1.200L8.050 3.900A.7.7 0 0 0 7 4.500z" {...p} />;
export const Stop = (p: P) => <Icon d="M6 6h12v12H6z" {...p} />;
export const Mic = (p: P) => <Icon d="M12 15a3.500 3.500 0 0 0 3.500-3.500v-6a3.500 3.500 0 1 0-7 0v6A3.500 3.500 0 0 0 12 15zm6-3.500a6 6 0 0 1-12 0H4a8 8 0 0 0 7 7.900V22h2v-2.600a8 8 0 0 0 7-7.900z" {...p} />;
export const MicOff = (p: P) => <Icon d="M3.300 2 2 3.300l6.500 6.500v1.700a3.500 3.500 0 0 0 5 3.100l1.500 1.500a6 6 0 0 1-9-4.600H4a8 8 0 0 0 7 7.900V22h2v-2.600a8 8 0 0 0 3.400-1.200l4.300 4.300 1.300-1.300zM15.500 11.500v-6a3.500 3.500 0 0 0-6.800-1.200l6.700 6.700zM20 11.500h-2c0 .7-.1 1.300-.3 1.900l1.500 1.500c.5-1 .8-2.200.8-3.400z" {...p} />;
export const Back = (p: P) => <Icon d="M15.500 4 17 5.500 10.500 12l6.500 6.500-1.500 1.500-8-8z" {...p} />;
export const Close = (p: P) => <Icon d="m12 10.600 5.300-5.300 1.400 1.400-5.300 5.300 5.300 5.300-1.400 1.400-5.300-5.300-5.300 5.300-1.400-1.400 5.300-5.300-5.300-5.300 1.400-1.400z" {...p} />;

/** Three bars that move while there is sound, like the "now playing" marker. */
export const Bars = ({ moving }: { moving: boolean }) => (
  <span className={`bars ${moving ? 'moving' : ''}`} aria-hidden="true"><i /><i /><i /></span>
);

// One silhouette per product, used as the "cover art" for an order.
const SHAPES: Record<string, string> = {
  'ORD-101': 'M11 2h2v4h1v2h-4V6h1zM9 9h6l1 3v9a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-9z',
  'ORD-102': 'M7 2h10l-1 15H8zM9 18h6v4H9z',
  'ORD-103': 'M4 8h7v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM6 3h3v4H6zM14 10h6v11a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1zM15.500 6h3v3h-3z',
  'ORD-104': 'M4 6h16v4H4zM5 11h14v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z',
  'ORD-105': 'M3 8h8v4H3zM13 8h8v4h-8zM4 13h7v8H4zM13 13h7v8h-7zM12 7C9 7 7 5.500 7.500 4S11 3 12 5.500C13 3 16 2.500 16.500 4S15 7 12 7z',
  'ORD-106': 'M10 2h4v4h-4zM9 7h6v2c2 1 3 3 3 5v6a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-6c0-2 1-4 3-5z',
};
export const Product = ({ order }: { order: string }) => <Icon d={SHAPES[order] ?? SHAPES['ORD-101']} size={22} />;
