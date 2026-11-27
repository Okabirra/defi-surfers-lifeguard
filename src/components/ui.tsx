import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/** Botão ⓘ com nota informativa. Acessível por teclado e leitores de ecrã. */
export function InfoTip({ children, title }: { children: ReactNode; title?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <span className="infotip" ref={ref}>
      <button
        type="button"
        className="infotip-btn"
        aria-expanded={open}
        aria-controls={id}
        aria-label={title ? `Ajuda: ${title}` : 'Ajuda'}
        onClick={() => setOpen((o) => !o)}
      >
        i
      </button>
      {open && (
        <span role="note" id={id} className="infotip-pop">
          {title && <strong>{title}</strong>}
          {children}
        </span>
      )}
    </span>
  );
}

export function Field(props: {
  label: string;
  info?: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className={`field ${props.error ? 'has-error' : ''}`}>
      <div className="field-label">
        <span>{props.label}</span>
        {props.info && <InfoTip title={props.label}>{props.info}</InfoTip>}
      </div>
      {props.children}
      {props.error ? <div className="field-error" role="alert">⚠ {props.error}</div>
        : props.hint ? <div className="field-hint">{props.hint}</div> : null}
    </div>
  );
}

export function Card(props: { title?: ReactNode; step?: number; info?: ReactNode; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={`card ${props.className ?? ''}`}>
      {(props.title || props.step) && (
        <header className="card-head">
          {props.step !== undefined && <span className="step-badge">{props.step}</span>}
          <h2>{props.title}</h2>
          {props.info && <InfoTip title={typeof props.title === 'string' ? props.title : undefined}>{props.info}</InfoTip>}
          <div className="card-actions">{props.actions}</div>
        </header>
      )}
      <div className="card-body">{props.children}</div>
    </section>
  );
}

export function Badge({ kind, children }: { kind: 'ok' | 'info' | 'warn' | 'danger' | 'muted'; children: ReactNode }) {
  return <span className={`badge badge-${kind}`}>{children}</span>;
}

export function Spinner() {
  return <span className="spinner" aria-label="A carregar" />;
}

export function Callout({ kind, title, children }: { kind: 'ok' | 'info' | 'warn' | 'danger'; title?: string; children: ReactNode }) {
  const icon = { ok: '✓', info: 'ℹ', warn: '!', danger: '✕' }[kind];
  return (
    <div className={`callout callout-${kind}`} role={kind === 'danger' ? 'alert' : undefined}>
      <span className="callout-icon">{icon}</span>
      <div>
        {title && <strong>{title}</strong>}
        <div>{children}</div>
      </div>
    </div>
  );
}

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost btn-xs"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        } catch { /* clipboard indisponível */ }
      }}
    >
      {done ? '✓ copiado' : 'copiar'}
    </button>
  );
}
