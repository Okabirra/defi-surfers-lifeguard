import { useEffect, useMemo, useState } from 'react';
import { formatUnits, type Hash, type PublicClient } from 'viem';
import { explorerLink } from '../engines/evm/chains';
import {
  assessRisk, explainRevert, formatNative, overallRisk, sendTx, simulate,
  type SimulationResult, type TxPlan,
} from '../engines/evm/tx';
import { switchChain } from '../engines/evm/wallet';
import { formatValue, groupDigits, shortAddr } from '../lib/format';
import { newId } from '../lib/storage';
import { useApp } from '../state';
import { useT } from '../lib/i18n';
import { Callout, CopyButton, Spinner } from './ui';

interface Props {
  plan: TxPlan;
  client: PublicClient;
  onClose: () => void;
  /** Chamado quando a transação é confirmada com sucesso na blockchain. */
  onSuccess?: () => void;
}

type Phase = 'simulating' | 'review' | 'signing' | 'pending' | 'success' | 'reverted' | 'error';

export function TxReview({ plan, client, onClose, onSuccess }: Props) {
  const t = useT();
  const { provider, walletChainId, refreshWalletChain, addHistory, updateHistory, toast } = useApp();
  const [sim, setSim] = useState<SimulationResult | null>(null);
  const [phase, setPhase] = useState<Phase>('simulating');
  const [checks, setChecks] = useState({ address: false, summary: false });
  const [typed, setTyped] = useState('');
  const [hash, setHash] = useState<Hash>();
  const [err, setErr] = useState<string>();
  const notes = useMemo(() => assessRisk(plan), [plan]);
  const risk = overallRisk(notes);
  const wrongChain = walletChainId !== undefined && walletChainId !== plan.network.chainId;

  useEffect(() => {
    let alive = true;
    simulate(client, plan).then((r) => {
      if (!alive) return;
      setSim(r);
      setPhase('review');
    });
    return () => { alive = false; };
  }, [client, plan]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && phase !== 'signing' && phase !== 'pending' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose, phase]);

  const dangerOk = risk !== 'danger' || typed.trim() === 'CONFIRMO';
  const canSend = phase === 'review' && sim?.ok && checks.address && checks.summary && dangerOk && !wrongChain && provider;

  const send = async () => {
    if (!provider || !sim?.ok) return;
    setPhase('signing');
    setErr(undefined);
    let sent: Hash | undefined;
    try {
      const h = await sendTx(provider, plan, sim.gas);
      sent = h;
      setHash(h);
      setPhase('pending');
      const id = newId();
      addHistory({
        id, hash: h, chainId: plan.network.chainId, contract: plan.contract,
        fn: plan.fn.name, from: plan.account, status: 'pending', createdAt: Date.now(),
      });
      const receipt = await client.waitForTransactionReceipt({ hash: h, timeout: 300_000 });
      const ok = receipt.status === 'success';
      updateHistory(id, { status: ok ? 'success' : 'reverted' });
      setPhase(ok ? 'success' : 'reverted');
      if (ok) onSuccess?.();
      toast(ok ? 'ok' : 'error', ok ? 'Transação confirmada! 🛟' : 'A transação foi revertida pela blockchain.');
    } catch (e) {
      const code = (e as { code?: number; cause?: { code?: number } }).code ?? (e as { cause?: { code?: number } }).cause?.code;
      setErr(code === 4001 ? 'Assinatura cancelada na carteira.' : explainRevert(e));
      setPhase(sent ? 'pending' : 'error');
    }
  };

  const txUrl = hash ? explorerLink(plan.network, 'tx', hash) : undefined;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="txr-title">
      <div className={`modal risk-${risk}`}>
        <header className="modal-head">
          <h2 id="txr-title">{t('🛟 Revisão da transação')}</h2>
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
            <dt>{t('Rede')}</dt><dd>{plan.network.name} <span className="muted">(chain {plan.network.chainId})</span></dd>
            <dt>{t('Contrato')}</dt><dd><code>{plan.contract}</code> <CopyButton text={plan.contract} /></dd>
            <dt>{t('Função')}</dt><dd><code className="fn-name">{plan.fn.name}</code></dd>
            <dt>{t('Assinada por')}</dt><dd><code>{shortAddr(plan.account)}</code> {t('(a tua carteira)')}</dd>
            {plan.fn.inputs.map((inp, i) => (
              <FragmentRow key={i} label={inp.name || `parâmetro ${i + 1}`} value={groupDigits(formatValue(plan.args[i]))} type={inp.type} />
            ))}
            <dt>{plan.network.nativeSymbol} enviado</dt><dd>{formatNative(plan.value, plan.network.nativeSymbol)}</dd>
          </dl>
        </section>

        <section>
          <h3>{t('Análise de risco')}</h3>
          <ul className="risk-notes">
            {notes.map((n, i) => <li key={i} className={`rn-${n.level}`}>{n.text}</li>)}
          </ul>
        </section>

        <section>
          <h3>{t('Simulação')}</h3>
          {phase === 'simulating' && <p><Spinner /> {t('A simular na blockchain (não custa nada)…')}</p>}
          {sim?.ok && (
            <Callout kind="ok" title={t('A simulação passou')}>
              Gas estimado: {sim.gas?.toString()} · Custo estimado: ~{formatNative(sim.estimatedCost, plan.network.nativeSymbol)}
              {sim.returnValue !== undefined && <> · Retorno previsto: <code>{groupDigits(formatValue(sim.returnValue))}</code></>}
            </Callout>
          )}
          {sim?.cross && (
            <Callout kind={sim.cross.disagree ? 'danger' : sim.cross.verified ? 'ok' : 'warn'} title={sim.cross.disagree ? 'RPCs em desacordo' : sim.cross.verified ? 'Confirmado em vários RPCs' : 'Só uma fonte respondeu'}>
              {sim.cross.detail}
            </Callout>
          )}
          {sim?.ok && sim.assetChanges === null && (
            <Callout kind="warn" title="Previsão de saldos indisponível">
              Este RPC não suporta a simulação de alterações de saldo. Confirma com atenção o resumo acima — o nome da função, por si só, não prova o que ela faz.
            </Callout>
          )}
          {sim?.ok && sim.assetChanges && (
            <div className="asset-changes">
              <strong>{t('O que a simulação prevê que mude na tua carteira:')}</strong>
              {sim.assetChanges.length === 0 ? (
                <p className="muted small">Nenhuma alteração de saldo prevista. Se esperavas receber fundos, NÃO assines — algo não bate certo.</p>
              ) : (
                <ul>
                  {sim.assetChanges.map((c) => {
                    const dec = c.decimals ?? 18;
                    const sign = c.diff > 0n ? '+' : '−';
                    const abs = c.diff > 0n ? c.diff : -c.diff;
                    return (
                      <li key={c.address} className={c.diff > 0n ? 'gain' : 'loss'}>
                        <b>{sign} {formatUnits(abs, dec)} {c.symbol ?? 'token'}</b>
                        <code>{shortAddr(c.address)}</code>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
          {sim && !sim.ok && (
            <Callout kind="danger" title={t('A simulação falhou — a transação iria falhar')}>
              {sim.error} <br />Não é possível enviar. Corrige os parâmetros ou lê o diagnóstico do contrato.
            </Callout>
          )}
        </section>

        {wrongChain && (
          <Callout kind="warn" title="A carteira está noutra rede">
            <button className="btn btn-xs btn-primary" onClick={async () => {
              try { await switchChain(provider!, plan.network); await refreshWalletChain(); }
              catch (e) { toast('error', explainRevert(e)); }
            }}>
              Mudar para {plan.network.name}
            </button>
          </Callout>
        )}

        {phase === 'review' && sim?.ok && (
          <section className="checks">
            <label><input type="checkbox" checked={checks.address} onChange={(e) => setChecks((c) => ({ ...c, address: e.target.checked }))} /> Confirmei o endereço do contrato numa <b>fonte oficial</b>.</label>
            <label><input type="checkbox" checked={checks.summary} onChange={(e) => setChecks((c) => ({ ...c, summary: e.target.checked }))} /> Li o resumo e os avisos e os fundos vão para <b>onde eu quero</b>.</label>
          </section>
        )}

        {phase === 'review' && sim?.ok && risk === 'danger' && (
          <section className="danger-confirm">
            <p>⚠ Esta transação tem <b>risco alto</b>. Vai interagir com:</p>
            <p className="big-addr">{plan.contract}</p>
            <label>
              {t('Para continuar, escreve')} <b>CONFIRMO</b> {t('(em maiúsculas):')}
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="CONFIRMO" autoComplete="off" spellCheck={false} />
            </label>
          </section>
        )}

        {err && <Callout kind="danger">{err}</Callout>}

        {phase === 'signing' && <Callout kind="info"><Spinner /> {t('Confirma a transação na tua carteira…')}</Callout>}
        {phase === 'pending' && <Callout kind="info"><Spinner /> {t('Transação enviada. A aguardar confirmação…')}</Callout>}
        {phase === 'success' && <Callout kind="ok" title={t('Sucesso!')}>A transação foi confirmada. Os fundos devem estar na tua carteira.</Callout>}
        {phase === 'reverted' && <Callout kind="danger" title="Revertida">A transação foi minerada mas falhou. O gas foi gasto; os fundos não se moveram.</Callout>}
        {hash && (
          <p className="mono-line">
            Hash: <code>{hash}</code> <CopyButton text={hash} />
            {txUrl && <> · <a href={txUrl} target="_blank" rel="noopener noreferrer">ver no explorer ↗</a></>}
          </p>
        )}

        <footer className="modal-foot">
          <button className="btn btn-ghost" onClick={onClose} disabled={phase === 'signing'}>
            {phase === 'success' || phase === 'reverted' ? t('Fechar') : t('Cancelar')}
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

function FragmentRow({ label, value, type }: { label: string; value: string; type: string }) {
  return (
    <>
      <dt>{label} <span className="muted">({type})</span></dt>
      <dd><code className="wrap">{value}</code></dd>
    </>
  );
}
