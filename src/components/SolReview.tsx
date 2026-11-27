import { useEffect, useMemo, useState } from 'react';
import { base58 } from '@scure/base';
import { formatUnits } from 'viem';
import { assessSolRisk, buildTx, inspectProgram, simulatePlan, type ProgramInfo, type SolPlan, type SolSimulation } from '../engines/solana/tx';
import { explorerUrl, getSignatureStatus, sendRawTransaction } from '../engines/solana/rpc';
import { KNOWN_MINTS } from '../engines/solana/spl';
import { KNOWN_PROGRAMS, shortKey } from '../engines/solana/pubkey';
import { toBase64 } from '../engines/solana/message';
import { signAndSend } from '../engines/solana/wallet';
import { overallRisk } from '../engines/evm/tx';
import { newId } from '../lib/storage';
import { useApp } from '../state';
import { useT } from '../lib/i18n';
import { useSol } from '../solState';
import { Callout, CopyButton, Spinner } from './ui';

interface Props { plan: SolPlan; onClose: () => void; onSuccess?: () => void }
type Phase = 'simulating' | 'review' | 'signing' | 'pending' | 'success' | 'failed' | 'error';

const fmtSol = (l: bigint) => `${formatUnits(l < 0n ? -l : l, 9)} SOL`;
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function SolReview({ plan, onClose, onSuccess }: Props) {
  const t = useT();
  const { addHistory, updateHistory, toast } = useApp();
  const { session } = useSol();
  const [sim, setSim] = useState<SolSimulation | null>(null);
  const [program, setProgram] = useState<ProgramInfo | null>(null);
  const [phase, setPhase] = useState<Phase>('simulating');
  const [checks, setChecks] = useState({ address: false, summary: false });
  const [typed, setTyped] = useState('');
  const [sig, setSig] = useState<string>();
  const [err, setErr] = useState<string>();

  useEffect(() => {
    const ac = new AbortController();
    const known = KNOWN_PROGRAMS[plan.programId];
    Promise.all([
      simulatePlan(plan, ac.signal),
      known ? Promise.resolve(null) : inspectProgram(plan.rpcUrls, plan.programId, plan.cluster, ac.signal).catch(() => null),
    ]).then(([s, p]) => {
      if (ac.signal.aborted) return;
      setSim(s); setProgram(p); setPhase('review');
    });
    return () => ac.abort();
  }, [plan]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && phase !== 'signing' && phase !== 'pending' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose, phase]);

  const notes = useMemo(() => assessSolRisk(plan, sim, program, plan.cluster), [plan, sim, program]);
  const risk = overallRisk(notes);
  const dangerOk = risk !== 'danger' || typed.trim() === 'CONFIRMO';
  const canSend = phase === 'review' && sim?.ok && checks.address && checks.summary && dangerOk && !!session;

  const send = async () => {
    if (!session || !sim?.ok) return;
    setPhase('signing'); setErr(undefined);
    let signature: string | undefined;
    try {
      // Bloco recente de novo: o da simulação pode já ter expirado enquanto lias.
      const units = Math.min(1_400_000, Math.ceil((sim.units ?? 200_000) * 1.3));
      const built = await buildTx(plan, { units });
      const res = await signAndSend(session, plan.cluster, built.bytes);
      if ('signature' in res) signature = base58.encode(res.signature);
      else signature = await sendRawTransaction(plan.rpcUrls, toBase64(res.signedTransaction));
      setSig(signature); setPhase('pending');
      const id = newId();
      addHistory({
        id, hash: signature, chainId: 0, contract: plan.programId, fn: plan.title, from: plan.wallet,
        status: 'pending', createdAt: Date.now(), sol: { cluster: plan.cluster.id },
      });
      for (let i = 0; i < 60; i++) {
        await delay(2000);
        const st = await getSignatureStatus(plan.rpcUrls, signature).catch(() => null);
        if (!st) continue;
        if (st.err) { updateHistory(id, { status: 'reverted' }); setPhase('failed'); toast('error', 'A transação falhou na blockchain.'); return; }
        if (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized') {
          updateHistory(id, { status: 'success' }); setPhase('success'); onSuccess?.(); toast('ok', 'Transação confirmada! 🛟'); return;
        }
      }
      setErr('Ainda sem confirmação ao fim de 2 minutos. Verifica o estado no explorer antes de repetir.');
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErr(/reject|denied|cancel/i.test(msg) ? 'Assinatura cancelada na carteira.' : msg);
      setPhase(signature ? 'pending' : 'error');
    }
  };

  const txUrl = sig ? explorerUrl(plan.cluster, 'tx', sig) : undefined;
  const label = (a: string) => plan.labels[a] ?? (KNOWN_PROGRAMS[a] ?? undefined);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="solr-title">
      <div className={`modal risk-${risk}`}>
        <header className="modal-head">
          <h2 id="solr-title">{t('☀️ Revisão da transação Solana')}</h2>
          <button className="btn btn-ghost btn-xs" onClick={onClose} disabled={phase === 'signing'}>{t('fechar ✕')}</button>
        </header>

        <div className="risk-light">
          <span className={`light ${risk === 'safe' ? 'on green' : ''}`} />
          <span className={`light ${risk === 'caution' ? 'on yellow' : ''}`} />
          <span className={`light ${risk === 'danger' ? 'on red' : ''}`} />
          <strong>
            {risk === 'safe' && t('Risco baixo')}
            {risk === 'caution' && t('Atenção — lê os avisos')}
            {risk === 'danger' && t('PERIGO — verifica tudo com muito cuidado')}
          </strong>
        </div>

        <section className="summary">
          <h3>{t('O que vai acontecer')}</h3>
          <dl>
            <dt>{t('Rede')}</dt><dd>{plan.cluster.name}</dd>
            <dt>{t('Programa')}</dt>
            <dd><code>{plan.programId}</code> <CopyButton text={plan.programId} /> {KNOWN_PROGRAMS[plan.programId] && <span className="muted">({KNOWN_PROGRAMS[plan.programId]})</span>}</dd>
            <dt>{t('Instrução')}</dt><dd><code className="fn-name">{plan.title}</code></dd>
            <dt>{t('Assinada por')}</dt><dd><code>{shortKey(plan.wallet)}</code> {t('(a tua carteira)')}</dd>
            {plan.display.map((d, i) => (
              <Row key={i} k={d.label} v={d.value} />
            ))}
          </dl>
          {plan.explain && <p className="muted small">{plan.explain}</p>}
          <details>
            <summary>Contas envolvidas ({plan.instructions.reduce((n, i) => n + i.keys.length, 0)})</summary>
            {plan.instructions.map((ix, n) => (
              <ul key={n} className="mono-list">
                {ix.keys.map((k, i) => (
                  <li key={i}>
                    <code>{shortKey(k.pubkey)}</code> {label(k.pubkey) && <b>{label(k.pubkey)}</b>}
                    <span className="muted small"> {k.isSigner ? 'assina' : ''} {k.isWritable ? 'altera' : 'só lê'}</span>
                  </li>
                ))}
              </ul>
            ))}
          </details>
        </section>

        <section>
          <h3>{t('Análise de risco')}</h3>
          {phase === 'simulating' ? <p><Spinner /> A analisar o programa…</p> : (
            <ul className="risk-notes">{notes.map((n, i) => <li key={i} className={`rn-${n.level}`}>{n.text}</li>)}</ul>
          )}
        </section>

        <section>
          <h3>{t('Simulação')}</h3>
          {phase === 'simulating' && <p><Spinner /> {t('A simular na blockchain (não custa nada)…')}</p>}
          {sim?.ok && (
            <Callout kind="ok" title={t('A simulação passou')}>
              Computação: {sim.units?.toLocaleString('pt-PT') ?? '?'} unidades
              {sim.fee !== undefined && <> · Taxa de rede: ~{fmtSol(sim.fee)}</>}
            </Callout>
          )}
          {sim && !sim.ok && (
            <Callout kind="danger" title={t('A simulação falhou — a transação iria falhar')}>
              {sim.error}<br />Não é possível enviar. Corrige os parâmetros ou confirma o programa e a rede.
              {sim.logs.length > 0 && (
                <details><summary>Ver registos do programa</summary><pre className="logs">{sim.logs.slice(-25).join('\n')}</pre></details>
              )}
            </Callout>
          )}
          {sim?.ok && (
            <div className="asset-changes">
              <strong>{t('O que a simulação prevê que mude na tua carteira:')}</strong>
              {sim.changes.length === 0 ? (
                plan.protective
                  ? <p className="muted small">Esta ação não move fundos — só altera permissões ou fecha contas vazias. É normal não haver variação de saldo.</p>
                  : <p className="muted small">Nenhuma alteração de saldo prevista. Se esperavas receber fundos, NÃO assines — algo não bate certo.</p>
              ) : (
                <ul>
                  {sim.changes.map((c, i) => {
                    const gain = c.diff > 0n; const abs = gain ? c.diff : -c.diff;
                    const amount = c.kind === 'sol' ? fmtSol(abs) : `${formatUnits(abs, c.decimals ?? 0)} ${c.mint && KNOWN_MINTS[c.mint] ? KNOWN_MINTS[c.mint] : 'token'}`;
                    return (
                      <li key={i} className={gain ? 'gain' : 'loss'}>
                        <b>{gain ? '+' : '−'} {amount}</b>
                        <code>{c.kind === 'sol' ? 'carteira' : shortKey(c.mint)}</code>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="muted tiny">Nota: ao abrir/fechar contas de token, o SOL da "renda" (rent) aparece como variação de saldo.</p>
            </div>
          )}
        </section>

        {phase === 'review' && sim?.ok && (
          <section className="checks">
            <label><input type="checkbox" checked={checks.address} onChange={(e) => setChecks((c) => ({ ...c, address: e.target.checked }))} /> Confirmei o endereço do programa numa <b>fonte oficial</b>.</label>
            <label><input type="checkbox" checked={checks.summary} onChange={(e) => setChecks((c) => ({ ...c, summary: e.target.checked }))} /> Li o resumo e os avisos e os fundos vão para <b>onde eu quero</b>.</label>
          </section>
        )}

        {phase === 'review' && sim?.ok && risk === 'danger' && (
          <section className="danger-confirm">
            <p>⚠ Esta transação tem <b>risco alto</b>. Vai interagir com:</p>
            <p className="big-addr">{plan.programId}</p>
            <label>
              {t('Para continuar, escreve')} <b>CONFIRMO</b> {t('(em maiúsculas):')}
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="CONFIRMO" autoComplete="off" spellCheck={false} />
            </label>
          </section>
        )}

        {!session && phase === 'review' && <Callout kind="warn" title="Carteira Solana desligada">Liga a carteira na página Solana antes de enviar.</Callout>}
        {err && <Callout kind="danger">{err}</Callout>}
        {phase === 'signing' && <Callout kind="info"><Spinner /> {t('Confirma a transação na tua carteira…')}</Callout>}
        {phase === 'pending' && <Callout kind="info"><Spinner /> {t('Transação enviada. A aguardar confirmação…')}</Callout>}
        {phase === 'success' && <Callout kind="ok" title={t('Sucesso!')}>A transação foi confirmada.</Callout>}
        {phase === 'failed' && <Callout kind="danger" title="Falhou">A transação foi processada mas falhou. Os fundos não se moveram (só se paga a taxa de rede).</Callout>}
        {sig && (
          <p className="mono-line">
            Assinatura: <code>{sig}</code> <CopyButton text={sig} />
            {txUrl && <> · <a href={txUrl} target="_blank" rel="noopener noreferrer">ver no explorer ↗</a></>}
          </p>
        )}

        <footer className="modal-foot">
          <button className="btn btn-ghost" onClick={onClose} disabled={phase === 'signing'}>
            {phase === 'success' || phase === 'failed' ? t('Fechar') : t('Cancelar')}
          </button>
          {(phase === 'review' || phase === 'error') && (
            <button className={`btn ${risk === 'danger' ? 'btn-danger' : 'btn-coral'}`} disabled={!canSend && phase !== 'error'} onClick={phase === 'error' ? () => setPhase('review') : send}>
              {phase === 'error' ? t('Tentar novamente') : risk === 'danger' ? t('Assinar mesmo assim') : t('Assinar e enviar 🚀')}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (<><dt>{k}</dt><dd><code className="wrap">{v}</code></dd></>);
}
