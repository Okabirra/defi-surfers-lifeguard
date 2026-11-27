import { useEffect, useMemo, useRef, useState } from 'react';
import { getAddress, isAddress, type Abi, type Address } from 'viem';
import { fetchAbi, fnSignature, getFunctions, isReadFn, mergeAbis, parseAbi, type AbiSource } from '../engines/evm/abi';
import { explorerLink, type NetworkConfig } from '../engines/evm/chains';
import { diagKey, inspectContract, proxyLabel, type Diagnostics } from '../engines/evm/inspect';
import { checkRpcHealth, getPublicClient, runCrossChecked, shortError, type RpcHealth } from '../engines/evm/rpc';
import { STANDARD_ABIS } from '../engines/evm/standardAbis';
import { assessLegitimacy } from '../engines/evm/legitimacy';
import type { Finding } from '../engines/evm/inspect';
import type { TxPlan } from '../engines/evm/tx';
import { formatNative } from '../engines/evm/tx';
import { FunctionCard } from '../components/FunctionCard';
import { TxReview } from '../components/TxReview';
import { Badge, Callout, Card, CopyButton, Field, Spinner } from '../components/ui';
import { newId, type ProtocolProfile } from '../lib/storage';
import { useApp } from '../state';

type AbiMode = 'auto' | 'standard' | 'manual';

interface Loaded {
  network: NetworkConfig;
  address: Address;
  abi: Abi;
  abiSource: AbiSource | string;
  contractName?: string;
  diag: Diagnostics;
  verification?: { source: string; match?: string; deploymentBlock?: bigint };
  cross?: { responded: number; verified: boolean; disagree: boolean; detail: string };
}

export function Console() {
  const app = useApp();
  const { networks, settings, profiles, setProfiles, account, toast, openProfileId } = app;

  const [chainId, setChainId] = useState<number>(1);
  const [address, setAddress] = useState('');
  const [officialSource, setOfficialSource] = useState('');
  const [abiMode, setAbiMode] = useState<AbiMode>('auto');
  const [standardId, setStandardId] = useState(STANDARD_ABIS[0]!.id);
  const [manualAbi, setManualAbi] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [legit, setLegit] = useState<Finding[] | null>(null);
  const [legitLoading, setLegitLoading] = useState(false);
  const [health, setHealth] = useState<RpcHealth[] | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [fnTab, setFnTab] = useState<'read' | 'write'>('write');
  const [search, setSearch] = useState('');
  const [plan, setPlan] = useState<TxPlan | null>(null);
  const [profileId, setProfileId] = useState<string | undefined>();
  const [saveName, setSaveName] = useState('');
  const [saveNotes, setSaveNotes] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const network = networks.find((n) => n.chainId === chainId) ?? networks[0]!;
  const client = useMemo(() => getPublicClient(network), [network]);
  const profile = profiles.find((p) => p.id === profileId);

  const addressError = address && !isAddress(address.trim(), { strict: false })
    ? 'Endereço inválido: tem de começar por 0x e ter 42 caracteres.'
    : null;

  // Abrir um protocolo guardado (vindo do separador Protocolos).
  useEffect(() => {
    if (!openProfileId) return;
    const p = profiles.find((x) => x.id === openProfileId);
    if (p) applyProfile(p, true);
    app.openProfile(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openProfileId]);

  function applyProfile(p: ProtocolProfile, autoload: boolean) {
    setProfileId(p.id);
    setChainId(p.chainId);
    setAddress(p.address);
    setOfficialSource(p.officialSource);
    setManualAbi(JSON.stringify(p.abi));
    setAbiMode('manual');
    setSaveName(p.name);
    setSaveNotes(p.notes);
    setLoaded(null);
    if (autoload) {
      const n = networks.find((x) => x.chainId === p.chainId);
      if (n) void load(n, p.address, 'manual', JSON.stringify(p.abi), p.abiSource);
    }
  }

  async function load(n = network, addr = address, mode = abiMode, manual = manualAbi, sourceLabel?: string) {
    setLoadErr(null);
    setLoaded(null);
    const a = addr.trim();
    if (!isAddress(a, { strict: false })) {
      setLoadErr('Indica um endereço de contrato válido.');
      return;
    }
    const checksummed = getAddress(a);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    try {
      const cc = await runCrossChecked(n, (c) => inspectContract(c, checksummed), diagKey);
      if (ctrl.signal.aborted) return;
      const diag = cc.value;
      const cross = { responded: cc.responded, verified: cc.verified, disagree: cc.disagree, detail: cc.detail };
      if (cc.disagree) {
        diag.findings.unshift({ level: 'danger', title: 'Os RPCs discordam entre si', detail: cc.detail + ' Não assines nada até perceberes porquê: troca de RPC nas Definições e volta a diagnosticar.' });
      } else if (!cc.verified) {
        diag.findings.unshift({ level: 'warn', title: 'Diagnóstico com uma só fonte', detail: cc.detail });
      } else {
        diag.findings.push({ level: 'ok', title: 'Confirmado em vários RPCs', detail: cc.detail });
      }
      if (!diag.hasCode) {
        setLoaded({ network: n, address: checksummed, abi: [], abiSource: 'manual', diag, cross });
        return;
      }
      let abi: Abi | null = null;
      let abiSource: AbiSource | string = mode;
      let contractName: string | undefined;
      // Metadados de verificação (idade, tipo de match) — úteis em qualquer modo.
      const own = await fetchAbi(n.chainId, checksummed, settings.etherscanKey, ctrl.signal);
      const verification = own ? { source: own.source, match: own.match, deploymentBlock: own.deploymentBlock } : undefined;

      if (mode === 'manual') {
        abi = parseAbi(manual);
        abiSource = sourceLabel ?? 'manual';
      } else if (mode === 'standard') {
        abi = STANDARD_ABIS.find((s) => s.id === standardId)!.abi;
        abiSource = 'standard';
      } else {
        if (own) { abi = own.abi; abiSource = own.source; contractName = own.contractName; }
      }

      // Proxy: juntar a ABI da implementação para mostrar as funções reais.
      if (diag.implementation && mode !== 'standard') {
        const impl = await fetchAbi(n.chainId, diag.implementation, settings.etherscanKey, ctrl.signal);
        if (impl) {
          abi = abi ? mergeAbis(abi, impl.abi) : impl.abi;
          contractName = impl.contractName ?? contractName;
          if (!abiSource || abiSource === 'auto') abiSource = impl.source;
        }
      }

      if (ctrl.signal.aborted) return;
      if (!abi || getFunctions(abi).length === 0) {
        setLoadErr('Não encontrámos a ABI automaticamente (o contrato pode não estar verificado). Escolhe uma ABI Standard ou cola a ABI manualmente.');
        setLoaded({ network: n, address: checksummed, abi: [], abiSource: 'manual', diag, cross, verification });
        return;
      }
      setLoaded({ network: n, address: checksummed, abi, abiSource, contractName, diag, cross, verification });
      if (!saveName && contractName) setSaveName(contractName);
    } catch (e) {
      if (!ctrl.signal.aborted) setLoadErr(`Não foi possível carregar: ${shortError(e)}`);
    } finally {
      setLoading(false);
    }
  }

  async function testRpcs() {
    setHealthLoading(true);
    setHealth(null);
    try { setHealth(await checkRpcHealth(network)); } finally { setHealthLoading(false); }
  }

  function saveProfile() {
    if (!loaded || loaded.abi.length === 0) return;
    const name = saveName.trim() || loaded.contractName || `Contrato ${loaded.address.slice(0, 8)}`;
    const now = Date.now();
    if (profile && profile.address === loaded.address && profile.chainId === loaded.network.chainId) {
      setProfiles(profiles.map((p) => (p.id === profile.id
        ? { ...p, name, notes: saveNotes, officialSource, abi: loaded.abi, updatedAt: now } : p)));
      toast('ok', `Protocolo "${name}" atualizado.`);
    } else {
      const p: ProtocolProfile = {
        id: newId(), name, notes: saveNotes, ecosystem: 'evm', chainId: loaded.network.chainId,
        address: loaded.address, abi: loaded.abi, abiSource: String(loaded.abiSource),
        officialSource, favorites: [], createdAt: now, updatedAt: now,
      };
      setProfiles([...profiles, p]);
      setProfileId(p.id);
      toast('ok', `Protocolo "${name}" guardado no teu kit de evacuação.`);
    }
  }

  function toggleFav(sig: string) {
    if (!profile) return;
    const favs = profile.favorites.includes(sig) ? profile.favorites.filter((f) => f !== sig) : [...profile.favorites, sig];
    setProfiles(profiles.map((p) => (p.id === profile.id ? { ...p, favorites: favs } : p)));
  }

  // Sinais de legitimidade: corre em segundo plano depois do diagnóstico (e quando a carteira muda).
  useEffect(() => {
    if (!loaded || !loaded.diag.hasCode) { setLegit(null); return; }
    let alive = true;
    setLegitLoading(true);
    assessLegitimacy({
      client: getPublicClient(loaded.network), address: loaded.address, diag: loaded.diag,
      abi: loaded.abi, verification: loaded.verification, account,
    }).then((f) => { if (alive) setLegit(f); }).catch(() => { if (alive) setLegit(null); })
      .finally(() => { if (alive) setLegitLoading(false); });
    return () => { alive = false; };
  }, [loaded, account]);

  const fns = useMemo(() => {
    if (!loaded) return [];
    const q = search.trim().toLowerCase();
    return getFunctions(loaded.abi)
      .filter((f) => (fnTab === 'read' ? isReadFn(f) : !isReadFn(f)))
      .filter((f) => !q || f.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const fa = profile?.favorites.includes(fnSignature(a)) ? 0 : 1;
        const fb = profile?.favorites.includes(fnSignature(b)) ? 0 : 1;
        return fa - fb || a.name.localeCompare(b.name);
      });
  }, [loaded, fnTab, search, profile]);

  const counts = useMemo(() => {
    const all = loaded ? getFunctions(loaded.abi) : [];
    return { read: all.filter(isReadFn).length, write: all.filter((f) => !isReadFn(f)).length };
  }, [loaded]);

  const mainnets = networks.filter((n) => !n.testnet);
  const testnets = networks.filter((n) => n.testnet);

  return (
    <div className="page console">
      {profiles.length > 0 && (
        <div className="quick-profiles">
          <span className="muted">Os teus protocolos:</span>
          {profiles.map((p) => (
            <button key={p.id} className={`chip ${p.id === profileId ? 'active' : ''}`} onClick={() => applyProfile(p, true)}>
              {p.name}
            </button>
          ))}
        </div>
      )}

      <div className="console-grid">
        <Card step={1} title="Rede" info="A blockchain onde o contrato está. Se escolheres a rede errada, o endereço não terá contrato (ou será outro contrato!).">
          <Field label="Ecossistema / rede" info="EVM: Ethereum e todas as redes compatíveis. Solana chega na Fase 2.">
            <select value={chainId} onChange={(e) => { setChainId(Number(e.target.value)); setLoaded(null); setHealth(null); }}>
              <optgroup label="EVM — Mainnets">
                {mainnets.map((n) => <option key={n.chainId} value={n.chainId}>{n.name} · {n.chainId}{n.custom ? ' (personalizada)' : ''}</option>)}
              </optgroup>
              <optgroup label="EVM — Testnets (para treinar)">
                {testnets.map((n) => <option key={n.chainId} value={n.chainId}>{n.name} · {n.chainId}</option>)}
              </optgroup>
              <optgroup label="Solana — em breve (Fase 2)">
                <option disabled value={-1}>Solana Mainnet (brevemente)</option>
              </optgroup>
            </select>
          </Field>
          <div className="rpc-box">
            <div className="rpc-head">
              <span className="muted">{network.rpcUrls.length} RPC(s) com troca automática</span>
              <button className="btn btn-ghost btn-xs" onClick={testRpcs} disabled={healthLoading}>
                {healthLoading ? <Spinner /> : '⚡'} Testar RPCs
              </button>
            </div>
            {health && (
              <ul className="rpc-list">
                {health.map((h) => (
                  <li key={h.url} className={h.ok ? 'ok' : 'bad'}>
                    <span className="dot" />
                    <code>{h.url.replace(/^https?:\/\//, '').slice(0, 42)}</code>
                    <span>{h.ok ? `${h.latencyMs} ms · bloco ${h.block?.toString()}` : h.error}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <Card step={2} title="Contrato" info="O endereço do smart contract onde estão os teus fundos e a sua ABI (lista de funções).">
          <Field
            label="Endereço do contrato"
            error={addressError}
            info={<>Copia-o <b>apenas</b> da documentação oficial do protocolo ou do histórico da tua carteira no explorer. Nunca de mensagens privadas.</>}
            hint="Confirma os primeiros e os últimos 6 caracteres com a fonte oficial."
          >
            <input value={address} onChange={(e) => { setAddress(e.target.value); setLoaded(null); }} placeholder="0x…" spellCheck={false} autoComplete="off" />
          </Field>
          <Field label="Fonte oficial (opcional)" info="Onde confirmaste o endereço (link da documentação). Fica guardado para referência futura e para quem importar o teu perfil.">
            <input value={officialSource} onChange={(e) => setOfficialSource(e.target.value)} placeholder="https://docs.protocolo.xyz/contracts" />
          </Field>

          <div className="seg" role="tablist" aria-label="Origem da ABI">
            {(['auto', 'standard', 'manual'] as AbiMode[]).map((m) => (
              <button key={m} role="tab" aria-selected={abiMode === m} className={abiMode === m ? 'on' : ''} onClick={() => setAbiMode(m)}>
                {m === 'auto' ? '✨ Automático' : m === 'standard' ? '📐 Standard' : '✍️ Manual'}
              </button>
            ))}
          </div>
          {abiMode === 'auto' && (
            <p className="muted small">Procura a ABI verificada no Sourcify{settings.etherscanKey ? ' e no Etherscan' : ' (adiciona uma chave Etherscan nas Definições para mais cobertura)'}. Proxies são resolvidos automaticamente.</p>
          )}
          {abiMode === 'standard' && (
            <Field label="Standard" info="Usa quando o contrato não está verificado mas segue um padrão conhecido.">
              <select value={standardId} onChange={(e) => setStandardId(e.target.value)}>
                {STANDARD_ABIS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <p className="muted small">{STANDARD_ABIS.find((s) => s.id === standardId)?.description}</p>
            </Field>
          )}
          {abiMode === 'manual' && (
            <Field label="ABI (JSON)" info={<>No Etherscan: separador <b>Contract</b> → <b>Contract ABI</b> → copiar. Também aceitamos artefactos Hardhat/Foundry.</>}>
              <textarea rows={5} spellCheck={false} value={manualAbi} onChange={(e) => setManualAbi(e.target.value)} placeholder='[{"type":"function","name":"withdraw",…}]' />
            </Field>
          )}
          <button className="btn btn-primary btn-wide" onClick={() => void load()} disabled={loading || !address || Boolean(addressError)}>
            {loading ? <><Spinner /> A analisar o contrato…</> : '🔍 Carregar e diagnosticar'}
          </button>
          {loading && (
            <button className="btn btn-ghost btn-xs" onClick={() => { abortRef.current?.abort(); setLoading(false); setLoadErr('Cancelado.'); }}>
              ✕ Cancelar
            </button>
          )}
          {loadErr && <Callout kind="warn">{loadErr}</Callout>}
        </Card>
      </div>

      {loaded && (
        <Card step={3} title="Diagnóstico do contrato" className="appear" info="Análise automática feita diretamente na blockchain.">
          <div className="diag-meta">
            <span><b>{loaded.contractName ?? 'Contrato'}</b></span>
            <code>{loaded.address}</code> <CopyButton text={loaded.address} />
            {explorerLink(loaded.network, 'address', loaded.address) && (
              <a href={explorerLink(loaded.network, 'address', loaded.address)} target="_blank" rel="noopener noreferrer">explorer ↗</a>
            )}
            <Badge kind="muted">ABI: {String(loaded.abiSource)}</Badge>
            {loaded.diag.proxy !== 'none' && <Badge kind="warn">proxy {proxyLabel(loaded.diag.proxy)}</Badge>}
            {loaded.diag.nativeBalance !== undefined && <Badge kind="info">saldo do contrato: {formatNative(loaded.diag.nativeBalance, loaded.network.nativeSymbol, 4)}</Badge>}
          </div>
          <ul className="findings">
            {loaded.diag.findings.map((f, i) => (
              <li key={i} className={`finding f-${f.level}`} style={{ animationDelay: `${i * 80}ms` }}>
                <span className="f-dot" />
                <div><strong>{f.title}</strong><p>{f.detail}</p></div>
              </li>
            ))}
          </ul>
          <h3 className="sub-h">🕵️ Sinais de legitimidade {legitLoading && <Spinner />}</h3>
          <p className="muted small">Nenhum sinal prova que um contrato é seguro, mas ajudam a detetar contratos suspeitos.</p>
          {legit && (
            <ul className="findings">
              {legit.map((f, i) => (
                <li key={i} className={`finding f-${f.level}`} style={{ animationDelay: `${i * 80}ms` }}>
                  <span className="f-dot" />
                  <div><strong>{f.title}</strong><p>{f.detail}</p></div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {loaded && loaded.abi.length > 0 && (
        <Card
          step={4}
          title="Funções do contrato"
          className="appear"
          info="Ler = consultar dados (grátis, sem carteira). Escrever = transações (precisa da carteira e custa gas)."
          actions={!account && <Badge kind="warn">liga a carteira para escrever</Badge>}
        >
          <div className="fn-toolbar">
            <div className="seg">
              <button className={fnTab === 'write' ? 'on' : ''} onClick={() => setFnTab('write')}>✍️ Escrever ({counts.write})</button>
              <button className={fnTab === 'read' ? 'on' : ''} onClick={() => setFnTab('read')}>🔎 Ler ({counts.read})</button>
            </div>
            <input className="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Procurar função (ex.: withdraw)" />
          </div>
          {fnTab === 'write' && (
            <Callout kind="info">
              Dica: lê primeiro o teu saldo/posição no separador <b>Ler</b>. Funções marcadas <span className="tag tag-ok">recuperação</span> são as típicas para levantar fundos;
              <span className="tag tag-danger">sensível</span> dão permissões — evita-as salvo para <b>revogar</b>.
            </Callout>
          )}
          <div className="fn-list">
            {fns.length === 0 && <p className="muted">Nenhuma função encontrada.</p>}
            {fns.map((f) => (
              <FunctionCard
                key={`${loaded.address}-${f.name}-${f.inputs.map((i) => i.type).join(',')}`}
                fn={f}
                abi={loaded.abi}
                address={loaded.address}
                network={loaded.network}
                client={client}
                account={account}
                favorite={profile?.favorites.includes(fnSignature(f))}
                onToggleFavorite={profile ? () => toggleFav(fnSignature(f)) : undefined}
                onReview={setPlan}
                onNeedWallet={() => toast('warn', 'Liga primeiro a tua carteira (botão no topo).')}
              />
            ))}
          </div>
        </Card>
      )}

      {loaded && loaded.abi.length > 0 && (
        <Card step={5} title={profile ? 'Atualizar protocolo guardado' : 'Guardar no kit de evacuação'} className="appear" info="Guarda esta configuração para a abrires num clique numa emergência. Fica só no teu browser.">
          <div className="save-grid">
            <Field label="Nome" hint="Ex.: Aave V3 · Arbitrum · Pool">
              <input value={saveName} onChange={(e) => setSaveName(e.target.value)} maxLength={80} placeholder="Nome do protocolo" />
            </Field>
            <Field label="Notas / plano de saída" info="Escreve aqui os passos para sair (ex.: 1. ler balanceOf; 2. withdraw(asset, max, minha carteira)).">
              <textarea rows={3} value={saveNotes} onChange={(e) => setSaveNotes(e.target.value)} maxLength={2000} />
            </Field>
          </div>
          <button className="btn btn-primary" onClick={saveProfile}>💾 {profile ? 'Atualizar' : 'Guardar protocolo'}</button>
          {profile && <span className="muted small"> · ★ marca funções favoritas para aparecerem primeiro.</span>}
        </Card>
      )}

      {plan && <TxReview plan={plan} client={client} onClose={() => setPlan(null)} />}
    </div>
  );
}
