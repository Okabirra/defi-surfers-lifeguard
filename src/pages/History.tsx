import { explorerLink } from '../engines/evm/chains';
import { CLUSTERS, explorerUrl } from '../engines/solana/rpc';
import { Badge, Card, CopyButton } from '../components/ui';
import { shortAddr } from '../lib/format';
import { saveHistory } from '../lib/storage';
import { useApp } from '../state';
import { useT } from '../lib/i18n';

export function History() {
  const { history, networks } = useApp();
  const t = useT();
  return (
    <div className="page">
      <Card title={t('🧾 Histórico de transações')} info="Transações enviadas pela Lifeguard neste browser. Guarda os hashes como comprovativo.">
        {history.length === 0 ? (
          <p className="muted">{t('Ainda não enviaste transações.')}</p>
        ) : (
          <table className="table">
            <thead>
              <tr><th>{t('Data')}</th><th>{t('Rede')}</th><th>{t('Função')}</th><th>{t('Contrato')}</th><th>{t('Estado')}</th><th>Hash</th></tr>
            </thead>
            <tbody>
              {history.map((h) => {
                const n = networks.find((x) => x.chainId === h.chainId);
                const solC = h.sol ? CLUSTERS.find((c) => c.id === h.sol!.cluster) : undefined;
                const url = solC ? explorerUrl(solC, 'tx', h.hash) : explorerLink(n, 'tx', h.hash);
                return (
                  <tr key={h.id}>
                    <td>{new Date(h.createdAt).toLocaleString('pt-PT')}</td>
                    <td>{solC?.name ?? n?.name ?? h.chainId}</td>
                    <td><code>{h.fn}</code></td>
                    <td><code>{shortAddr(h.contract)}</code></td>
                    <td>
                      <Badge kind={h.status === 'success' ? 'ok' : h.status === 'reverted' ? 'danger' : 'warn'}>
                        {h.status === 'success' ? t('confirmada') : h.status === 'reverted' ? t('revertida') : t('pendente')}
                      </Badge>
                    </td>
                    <td>
                      {url ? <a href={url} target="_blank" rel="noopener noreferrer">{shortAddr(h.hash)} ↗</a> : <code>{shortAddr(h.hash)}</code>}
                      <CopyButton text={h.hash} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {history.length > 0 && (
          <button className="btn btn-ghost btn-xs" onClick={() => { saveHistory([]); window.location.reload(); }}>{t('Limpar histórico')}</button>
        )}
      </Card>
    </div>
  );
}
