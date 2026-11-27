import { useState } from 'react';
import { validateRpcUrl } from '../engines/evm/chains';
import { Callout, Card, Field } from '../components/ui';
import { isAddress } from 'viem';
import { validateCustomNetwork } from '../lib/storage';
import { useApp } from '../state';

export function Settings() {
  const { settings, updateSettings, networks, toast } = useApp();
  const [key, setKey] = useState(settings.etherscanKey);
  const [rpcChain, setRpcChain] = useState(1);
  const [rpcUrl, setRpcUrl] = useState('');
  const [author, setAuthor] = useState('');
  const [net, setNet] = useState({ chainId: '', name: '', nativeSymbol: 'ETH', rpc: '', explorer: '' });

  const rpcErr = rpcUrl ? validateRpcUrl(rpcUrl) : null;

  return (
    <div className="page settings">
      <Card title="⚙️ Definições" info="Tudo fica guardado apenas neste browser.">
        <Field
          label="Chave da API Etherscan (opcional)"
          info={<>Gratuita em etherscan.io → API Keys. Com a API V2, uma só chave serve para dezenas de redes. Aumenta a probabilidade de encontrar a ABI automaticamente. É uma chave de <b>leitura</b> — não dá acesso a fundos.</>}
        >
          <div className="input-row">
            <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="ABC123…" autoComplete="off" />
            <button className="btn btn-primary btn-xs" onClick={() => { updateSettings({ etherscanKey: key.trim() }); toast('ok', 'Chave guardada.'); }}>Guardar</button>
          </div>
        </Field>

        <Field label="Animações" info="Reduz o movimento no ecrã (também respeitamos a preferência do sistema operativo).">
          <label className="toggle">
            <input type="checkbox" checked={settings.reduceMotion} onChange={(e) => updateSettings({ reduceMotion: e.target.checked })} />
            Reduzir animações
          </label>
        </Field>
      </Card>

      <Card title="🔌 RPC privado / extra" info="Um RPC privado (Alchemy, Infura, QuickNode, nó próprio) é muito mais fiável quando há congestionamento. Fica em primeiro lugar na lista, com os públicos como reserva.">
        <div className="input-row">
          <select value={rpcChain} onChange={(e) => setRpcChain(Number(e.target.value))}>
            {networks.map((n) => <option key={n.chainId} value={n.chainId}>{n.name}</option>)}
          </select>
          <input value={rpcUrl} onChange={(e) => setRpcUrl(e.target.value)} placeholder="https://…" />
          <button className="btn btn-primary btn-xs" disabled={!rpcUrl || Boolean(rpcErr)} onClick={() => {
            const cur = settings.extraRpcs[rpcChain] ?? [];
            updateSettings({ extraRpcs: { ...settings.extraRpcs, [rpcChain]: [...new Set([rpcUrl.trim(), ...cur])] } });
            setRpcUrl('');
            toast('ok', 'RPC adicionado.');
          }}>Adicionar</button>
        </div>
        {rpcErr && <div className="field-error">⚠ {rpcErr}</div>}
        <Callout kind="warn">Uma chave no URL do RPC fica guardada no browser. Usa chaves com restrições de domínio/limites sempre que o fornecedor permitir.</Callout>
        <ul className="plain-list">
          {Object.entries(settings.extraRpcs).flatMap(([id, urls]) => urls.map((u) => (
            <li key={id + u}>
              <b>{networks.find((n) => n.chainId === Number(id))?.name ?? id}</b> — <code>{u.replace(/\/[^/]{16,}$/, '/••••')}</code>{' '}
              <button className="btn btn-ghost btn-xs" onClick={() => {
                const next = { ...settings.extraRpcs, [id]: urls.filter((x) => x !== u) };
                updateSettings({ extraRpcs: next });
              }}>remover</button>
            </li>
          )))}
        </ul>
      </Card>

      <Card title="🌐 Rede EVM personalizada" info="Para redes compatíveis com EVM que ainda não estão na lista. Confirma o Chain ID em chainlist.org ou na documentação oficial da rede.">
        <div className="save-grid">
          <Field label="Chain ID"><input value={net.chainId} onChange={(e) => setNet({ ...net, chainId: e.target.value })} inputMode="numeric" /></Field>
          <Field label="Nome"><input value={net.name} onChange={(e) => setNet({ ...net, name: e.target.value })} /></Field>
          <Field label="Símbolo nativo"><input value={net.nativeSymbol} onChange={(e) => setNet({ ...net, nativeSymbol: e.target.value })} /></Field>
          <Field label="RPC (https)"><input value={net.rpc} onChange={(e) => setNet({ ...net, rpc: e.target.value })} /></Field>
          <Field label="Explorer (opcional)"><input value={net.explorer} onChange={(e) => setNet({ ...net, explorer: e.target.value })} placeholder="https://…" /></Field>
        </div>
        <button className="btn btn-primary" onClick={() => {
          try {
            const n = validateCustomNetwork({ chainId: Number(net.chainId), name: net.name, nativeSymbol: net.nativeSymbol, rpcUrls: [net.rpc], explorerUrl: net.explorer });
            updateSettings({ customNetworks: [...settings.customNetworks.filter((x) => x.chainId !== n.chainId), n] });
            toast('ok', `Rede ${n.name} adicionada.`);
            setNet({ chainId: '', name: '', nativeSymbol: 'ETH', rpc: '', explorer: '' });
          } catch (e) { toast('error', (e as Error).message); }
        }}>Adicionar rede</button>
        {settings.customNetworks.length > 0 && (
          <ul className="plain-list">
            {settings.customNetworks.map((n) => (
              <li key={n.chainId}>{n.name} ({n.chainId}) <button className="btn btn-ghost btn-xs" onClick={() => updateSettings({ customNetworks: settings.customNetworks.filter((x) => x.chainId !== n.chainId) })}>remover</button></li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="✍️ Autores de confiança" info="Endereços de carteira cujos kits assinados aceitas como de confiança (ex.: a carteira oficial da comunidade DeFi Surfers). Confirma o endereço num canal oficial.">
        <div className="input-row">
          <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="0x… (carteira do autor)" spellCheck={false} />
          <button className="btn btn-primary btn-xs" disabled={!isAddress(author.trim())} onClick={() => {
            updateSettings({ trustedSigners: [...new Set([...settings.trustedSigners, author.trim()])] });
            setAuthor(''); toast('ok', 'Autor adicionado.');
          }}>Adicionar</button>
        </div>
        <ul className="plain-list">
          {settings.trustedSigners.map((a) => (
            <li key={a}><code>{a}</code> <button className="btn btn-ghost btn-xs" onClick={() => updateSettings({ trustedSigners: settings.trustedSigners.filter((x) => x !== a) })}>remover</button></li>
          ))}
          {settings.trustedSigners.length === 0 && <li className="muted">Nenhum autor adicionado.</li>}
        </ul>
      </Card>

      <Card title="🧹 Dados locais">
        <p className="muted">Apaga protocolos, histórico e definições deste browser. Exporta o teu kit antes!</p>
        <button className="btn btn-danger" onClick={() => {
          if (window.confirm('Apagar TODOS os dados locais da Lifeguard?')) {
            localStorage.removeItem('dsl.profiles.v1');
            localStorage.removeItem('dsl.history.v1');
            localStorage.removeItem('dsl.settings.v1');
            window.location.reload();
          }
        }}>Apagar tudo</button>
      </Card>
    </div>
  );
}
