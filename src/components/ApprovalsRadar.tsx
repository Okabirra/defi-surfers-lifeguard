import { useMemo, useState } from 'react';
import { activeApprovals, fetchApprovalLogs, latestApprovals, type ActiveApproval } from '../engines/evm/approvals';
import { explorerLink } from '../engines/evm/chains';
import { makePlan } from '../engines/evm/recipes/common';
import { getPublicClient, shortError } from '../engines/evm/rpc';
import type { TxPlan } from '../engines/evm/tx';
import { fmt } from '../engines/evm/recipes/common';
import { shortAddr } from '../lib/format';
import { Badge, Callout, Card, Field, Spinner } from './ui';
import { TxReview } from './TxReview';
import { useApp } from '../state';
import { useT } from '../lib/i18n';

export function ApprovalsRadar() {
  const t = useT();
  const { networks, account, settings, setTab, toast } = useApp();
  const [chainId, setChainId] = useState(1);
  const network = networks.find((n) => n.chainId === chainId) ?? networks[0]!;
  const client = useMemo(() => getPublicClient(network), [network]);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<ActiveApproval[]>();
  const [err, setErr] = useState<string>();
  const [plan, setPlan] = useState<{ plan: TxPlan; key: string } | null>(null);

  const scan = async () => {
    if (!account) { toast('warn', 'Liga primeiro a carteira (botão no topo).'); return; }
    setBusy(true); setErr(undefined); setRows(undefined);
    try {
      const logs = await fetchApprovalLogs(chainId, account, settings.etherscanKey);
      const pairs = latestApprovals(logs, account);
      setRows(await activeApprovals(client, account, pairs));
    } catch (e) { setErr(shortError(e)); }
    finally { setBusy(false); }
  };

  const revoke = (a: ActiveApproval) => {
    if (!account) return;
    const p = makePlan({ client, network, account }, a.token, 'function approve(address spender, uint256 amount) returns (bool)', [a.spender, 0n]);
    setPlan({ plan: p, key: `${a.token}:${a.spender}` });
  };

  return (
    <Card title={t('🔭 Radar de aprovações')} info="Lista todos os contratos que ainda têm permissão para gastar tokens da tua carteira numa rede. Cada aprovação pode ser revogada com um clique (custa só gas). Usa o histórico de eventos do Etherscan e confirma o valor atual na própria blockchain.">
      <p className="muted">Descobre que contratos podem mexer nos teus tokens — e tira a permissão aos que já não usas ou em que não confias.</p>
      <Field label="Rede" info="A rede onde queres verificar as aprovações. É preciso verificar cada rede separadamente.">
        <select value={chainId} onChange={(e) => { setChainId(Number(e.target.value)); setRows(undefined); setErr(undefined); }}>
          {networks.filter((n) => !n.testnet).map((n) => <option key={n.chainId} value={n.chainId}>{n.name}</option>)}
        </select>
      </Field>
      {!settings.etherscanKey && (
        <Callout kind="warn" title="Falta a chave Etherscan">
          Esta função precisa de uma chave gratuita do Etherscan. <button className="btn btn-xs btn-ghost" onClick={() => setTab('settings')}>Ir às Definições</button>
        </Callout>
      )}
      <div className="input-row">
        <button className="btn btn-primary" disabled={busy || !settings.etherscanKey} onClick={() => void scan()}>
          {busy ? <><Spinner /> A procurar…</> : t('🔍 Procurar aprovações ativas')}
        </button>
      </div>
      {err && <Callout kind="danger" title="Não foi possível listar">{err}</Callout>}
      {rows && rows.length === 0 && <Callout kind="ok" title={t('Sem aprovações ativas')}>Nenhum contrato tem permissão para gastar tokens ERC-20 da tua carteira nesta rede (nos eventos que o Etherscan devolveu).</Callout>}
      {rows && rows.length > 0 && (
        <table className="table">
          <thead><tr><th>Token</th><th>{t('Permissão')}</th><th>Contrato (spender)</th><th></th></tr></thead>
          <tbody>
            {rows.map((a) => {
              const key = `${a.token}:${a.spender}`;
              const url = explorerLink(network, 'address', a.spender);
              return (
                <tr key={key}>
                  <td><b>{a.symbol}</b> <code>{shortAddr(a.token)}</code></td>
                  <td>{a.unlimited ? <Badge kind="danger">{t('ILIMITADA')}</Badge> : fmt(a.allowance, a.decimals, a.symbol)}</td>
                  <td>{url ? <a href={url} target="_blank" rel="noopener noreferrer"><code>{shortAddr(a.spender)}</code> ↗</a> : <code>{shortAddr(a.spender)}</code>}</td>
                  <td><button className="btn btn-xs btn-coral" onClick={() => revoke(a)}>{t('Revogar')}</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {plan && (
        <TxReview plan={plan.plan} client={client} onClose={() => setPlan(null)}
          onSuccess={() => setRows((r) => r?.filter((x) => `${x.token}:${x.spender}` !== plan.key))} />
      )}
    </Card>
  );
}
