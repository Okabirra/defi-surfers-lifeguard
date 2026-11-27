import { useT } from '../lib/i18n';
import { useState } from 'react';
import { formatUnits } from 'viem';
import { getEpoch, getProgramAccounts, type SolCluster, type TokenAccountInfo } from '../engines/solana/rpc';
import { STAKE_PROGRAM, shortKey } from '../engines/solana/pubkey';
import {
  isLocked, parseStakeAccount, planStake, planTokenCleanup, STAKE_ACCOUNT_SIZE, STAKE_WITHDRAWER_OFFSET, summarizeCleanup,
  type StakeInfo,
} from '../engines/solana/recipes';
import type { SolPlan } from '../engines/solana/tx';
import { Badge, Callout, Card, Spinner } from './ui';

interface Props {
  address?: string;
  needsRpc?: boolean;
  cluster: SolCluster;
  rpcUrls: string[];
  tokens?: TokenAccountInfo[];
  onPlan: (p: SolPlan) => void;
  /** Passos já concluídos nesta sessão (para dar feedback visual). */
  done: Set<string>;
}

export function SolRecipes({ needsRpc, address, cluster, rpcUrls, tokens, onPlan, done }: Props) {
  const t = useT();
  const [stakes, setStakes] = useState<StakeInfo[]>();
  const [epoch, setEpoch] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();

  const cleanup = tokens ? summarizeCleanup(tokens) : undefined;
  const cleanupPlans = address && tokens ? planTokenCleanup(address, tokens, cluster, rpcUrls) : [];

  const loadStakes = async () => {
    if (!address || needsRpc) return;
    setBusy(true); setErr(undefined); setStakes(undefined);
    try {
      const [{ epoch: ep }, list] = await Promise.all([
        getEpoch(rpcUrls),
        getProgramAccounts(rpcUrls, STAKE_PROGRAM, [
          { dataSize: STAKE_ACCOUNT_SIZE }, { memcmp: { offset: STAKE_WITHDRAWER_OFFSET, bytes: address } },
        ]),
      ]);
      setEpoch(ep);
      setStakes(list.map((a) => parseStakeAccount(a.pubkey, a.account.lamports, a.account.data, ep)).filter((s): s is StakeInfo => !!s));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const nowSec = Math.floor(Date.now() / 1000);

  return (
    <Card step={3} title={t('🪄 Receitas rápidas')} info="Atalhos para limpezas e levantamentos comuns na Solana. Cada passo abre a revisão completa (simulação, avisos, confirmação) antes de pedir a assinatura à carteira.">
      {!address && <p className="muted">Liga a carteira (passo 1) para usar as receitas.</p>}

      {address && (
        <>
          <h3>{t('🧹 Limpar contas de token')}</h3>
          <p className="muted small">Revoga permissões que deixaste a outras contas e fecha contas de token vazias para recuperares a renda (~0,002 SOL por conta). Contas com saldo, congeladas e wSOL não são tocadas.</p>
          {needsRpc && <p className="muted">Precisas de um RPC gratuito para esta função (ver o cartão no topo).</p>}
          {!tokens && !needsRpc && <p><Spinner /> A ler contas…</p>}
          {cleanup && cleanupPlans.length === 0 && <Callout kind="ok" title={t('Tudo limpo')}>Não há delegações a revogar nem contas vazias para fechar.</Callout>}
          {cleanup && cleanupPlans.length > 0 && (
            <>
              <p>
                {cleanup.revokes.length > 0 && <><Badge kind="warn">{cleanup.revokes.length} delegação(ões)</Badge>{' '}</>}
                {cleanup.closes.length > 0 && <><Badge kind="info">{cleanup.closes.length} conta(s) vazia(s)</Badge>{' '}</>}
                {cleanup.rentBack > 0n && <span className="muted small">recuperas ~{formatUnits(cleanup.rentBack, 9)} SOL</span>}
              </p>
              <ol className="recipe-steps">
                {cleanupPlans.map((p, i) => {
                  const key = `cleanup:${p.display.map((d) => d.value).join(',')}`;
                  const finished = done.has(key);
                  return (
                    <li key={key} className={`recipe-step ${finished ? 'done' : ''}`}>
                      <div>
                        <strong>Lote {i + 1} de {cleanupPlans.length}</strong> {finished && <Badge kind="ok">concluído ✓</Badge>}
                        <p className="muted small">{p.explain}</p>
                      </div>
                      <button className="btn btn-primary" disabled={finished} onClick={() => onPlan({ ...p, labels: { ...p.labels, __key: key } })}>
                        {finished ? t('Feito') : t('🛟 Rever e enviar')}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </>
          )}

          <hr className="sep" />
          <h3>{t('🥩 Stake nativo (SOL em validadores)')}</h3>
          <p className="muted small">Procura contas de stake que controlas. Para levantar, primeiro <b>desativas</b> o stake, esperas até à época seguinte (~2–3 dias) e depois <b>levantas</b>.</p>
          <button className="btn btn-primary" disabled={busy} onClick={() => void loadStakes()}>
            {busy ? <><Spinner /> A procurar…</> : t('🔍 Procurar as minhas contas de stake')}
          </button>
          {err && <Callout kind="danger" title="Não foi possível procurar">{err}<br />Esta pesquisa é pesada: os RPCs públicos costumam recusá-la. Usa um RPC próprio (passo 1).</Callout>}
          {stakes && stakes.length === 0 && <p className="muted">Não encontrei contas de stake com esta carteira como autoridade de levantamento.</p>}
          {stakes && stakes.length > 0 && (
            <table className="table">
              <thead><tr><th>Conta</th><th>SOL</th><th>Estado</th><th>Validador</th><th>Ação</th></tr></thead>
              <tbody>
                {stakes.map((s) => {
                  const locked = isLocked(s, address, nowSec, epoch);
                  const canDeactivate = s.state === 'ativa' && s.staker === address;
                  const canWithdraw = (s.state === 'inicializada' || s.state === 'inativa' || s.state === 'a desativar') && !locked;
                  return (
                    <tr key={s.pubkey}>
                      <td><code>{shortKey(s.pubkey)}</code></td>
                      <td>{formatUnits(s.lamports, 9)}</td>
                      <td>
                        <Badge kind={s.state === 'ativa' ? 'ok' : s.state === 'a desativar' ? 'warn' : 'muted'}>{s.state}</Badge>
                        {locked && <> <Badge kind="danger">bloqueada</Badge></>}
                      </td>
                      <td>{s.voter ? <code>{shortKey(s.voter)}</code> : '—'}</td>
                      <td className="actions">
                        {canDeactivate && <button className="btn btn-xs btn-primary" onClick={() => onPlan(planStake('deactivate', s, address, cluster, rpcUrls))}>{t('Desativar')}</button>}
                        {canWithdraw && <button className="btn btn-xs btn-coral" onClick={() => onPlan(planStake('withdraw', s, address, cluster, rpcUrls))}>{t('Levantar')}</button>}
                        {s.state === 'a desativar' && <span className="muted small">pode precisar de mais épocas — a simulação avisa</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}
    </Card>
  );
}
