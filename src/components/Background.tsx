/** Fundo animado: ondas oceânicas + nós de blockchain a flutuar. Puramente decorativo. */
export function Background() {
  const nodes = Array.from({ length: 14 }, (_, i) => i);
  return (
    <div className="bg" aria-hidden="true">
      <div className="bg-glow bg-glow-a" />
      <div className="bg-glow bg-glow-b" />
      <div className="bg-grid" />
      {nodes.map((i) => (
        <span
          key={i}
          className="bg-node"
          style={{
            left: `${(i * 73) % 100}%`,
            top: `${(i * 41) % 90}%`,
            animationDelay: `${(i % 7) * -2.3}s`,
            animationDuration: `${14 + (i % 5) * 3}s`,
          }}
        />
      ))}
      <svg className="bg-waves" viewBox="0 0 1440 220" preserveAspectRatio="none">
        <path className="wave wave-1" d="M0,120 C240,180 480,60 720,110 C960,160 1200,70 1440,120 L1440,220 L0,220 Z" />
        <path className="wave wave-2" d="M0,150 C200,100 460,190 720,150 C980,110 1220,190 1440,150 L1440,220 L0,220 Z" />
        <path className="wave wave-3" d="M0,180 C260,150 520,210 760,180 C1000,150 1240,205 1440,180 L1440,220 L0,220 Z" />
      </svg>
    </div>
  );
}
