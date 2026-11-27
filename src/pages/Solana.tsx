import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatUnits } from 'viem';
import { suggestAccounts, type AutoKind } from '../engines/solana/accounts';
import { BorshError, buildIxData, coerceInput } from '../engines/solana/borsh';
import { fetchOnchainIdl, IdlError, parseIdl, type Idl, type IdlInstruction, type IdlType } from '../engines/solana/idl';
import { isValidPubkey, KNOWN_PROGRAMS, shortKey } from '../engines/solana/pubkey';
import { checkHealth, CLUSTERS, getBalance, getTokenAccounts, type TokenAccountInfo } from '../engines/solana/rpc';
import { closeAccountIx, KNOWN_MINTS, revokeIx } from '../engines/solana/spl';
import type { SolPlan } from '../engines/solana/tx';
import { Badge, Callout, Card, CopyButton, Field, Spinner } from '../components/ui';
import { SolReview } from '../components/SolReview';
import { SolRecipes } from '../components/SolRecipes';
import { useApp } from '../state';
import { useT } from '../lib/i18n';
import { useSol, validCustomRpc } from '../solState';

const KIND_LABEL: Record<AutoKind, string> = { wallet: 'a tua carteira', fixed: 'fixo no IDL', known: 'programa conhecido', pda: 'calculado (PDA)' };

function typeLabel(t: IdlType): string {
  if (typeof t === 'string') return t;
  if ('option' in t) return `opcional ${typeLabel(t.option)}`;
  if ('vec' in t) return `lista de ${typeLabel(t.vec)}`;
  if ('array' in t) return `${typeLabel(t.array[0])}[${t.array[1]}]`;
  return t.defined;
}

function argHint(t: IdlType): string {
  if (typeof t === 'string') {
    if (/^[ui](8|16|32|64|128|256)$/.test(t)) return 'Número inteiro, sem decimais. Atenção às casas decimais do token (ex.: 1 USDC = 1000000).';
    if (t === 'pubkey') return 'Endereço Solana (base58).';
    if (t === 'bool') return 'true ou false.';
    if (t === 'string') return 'Texto.';
    return '';
  }
  if ('option' in t) return 'Deixa vazio para "nenhum".';
  return 'Escreve em formato JSON, por exemplo [1,2,3] ou {"campo": 5}.';
}

export function Solana() {
  const t = useT();
  const { settings, updateSettings, toast } = useApp();
  const sol = useSol();
  const { cluster, rpcUrls, address, wallets, session } = sol;
  const needsRpc = cluster.id === 'mainnet-beta' && !sol.customRpcOk;

  // ---- Ligação / estado da rede
  const [health, setHealth] = useState<Awaited<ReturnType<typeof checkHealth>>>();
  const [rpcDraft, setRpcDraft] = useState(sol.customRpc);
  useEffect(() => setRpcDraft(sol.customRpc), [sol.customRpc, cluster.id]);
  const [busyConnect, setBusyConnect] = useState(false);
  useEffect(() => {
    let alive = true; setHealth(undefined);
    checkHealth(rpcUrls).then((h) => alive && setHealth(h));
    return () => { alive = false; };
  }, [rpcUrls]);

  // ---- A minha carteira
  const [balance, setBalance] = useState<bigint>();
  const [tokens, setTokens] = useState<TokenAccountInfo[]>();
  const [loadErr, setLoadErr] = useState<string>();
  const [plan, setPlan] = useState<SolPlan | null>(null);
  const [doneKeys, setDoneKeys] = useState<Set<string>>(new Set());
  const refresh = useCallback(async () => {
    if (!address) { setBalance(undefined); setTokens(undefined); return; }
    setLoadErr(undefined);
    // Na Mainnet sem RPC próprio, as chamadas de tokens falham sempre (RPCs públicos bloqueiam-nas): não as fazemos.
    if (needsRpc) {
      setTokens(undefined);
      try { setBalance(await getBalance(rpcUrls, address)); } catch { /* o saldo é opcional aqui */ }
      return;
    }
    const [b, t] = await Promise.allSettled([getBalance(rpcUrls, address), getTokenAccounts(rpcUrls, address)]);
    if (b.status === 'fulfilled') setBalance(b.value);
    if (t.status === 'fulfilled') setTokens(t.value);
    else { setTokens([]); }
    const failed = b.status === 'rejected' ? b.reason : t.status === 'rejected' ? t.reason : undefined;
    if (failed) setLoadErr(failed instanceof Error ? failed.message : String(failed));
  }, [address, rpcUrls, needsRpc]);
  useEffect(() => { void refresh(); }, [refresh]);

  const tokenPlan = (t: TokenAccountInfo, kind: 'revoke' | 'close'): SolPlan => ({
    cluster, rpcUrls, wallet: address!, programId: t.program,
    title: kind === 'revoke' ? 'Revoke' : 'CloseAccount',
    explain: kind === 'revoke'
      ? 'Retira a permissão que outra conta tinha para gastar os teus tokens desta conta.'
      : 'Fecha esta conta de token (que está vazia) e devolve a renda (~0,002 SOL) à tua carteira.',
    instructions: [kind === 'revoke' ? revokeIx(t.program, t.pubkey, address!) : closeAccountIx(t.program, t.pubkey, address!, address!)],
    labels: { [t.pubkey]: 'conta de token', [address!]: 'a tua carteira' },
    display: [
      { label: 'Conta de token', value: t.pubkey },
      { label: 'Token (mint)', value: t.mint },
      ...(kind === 'revoke' && t.delegate ? [{ label: 'Delegado atual', value: t.delegate }] : []),
    ],
    protective: true,
  });

  // ---- Programa Anchor
  const [programId, setProgramId] = useState('');
  const [idl, setIdl] = useState<Idl | null>(null);
  const [idlText, setIdlText] = useState('');
  const [idlBusy, setIdlBusy] = useState(false);
  const [idlMsg, setIdlMsg] = useState<{ kind: 'ok' | 'warn' | 'danger'; text: string }>();
  const [ixName, setIxName] = useState('');
  const [argText, setArgText] = useState<Record<string, string>>({});
  const [acctText, setAcctText] = useState<Record<string, string>>({});
  const [formErr, setFormErr] = useState<string>();

  const ix: IdlInstruction | undefined = idl?.instructions.find((i) => i.name === ixName);
  const programOk = isValidPubkey(programId.trim());

  const loadOnchain = async () => {
    setIdlBusy(true); setIdlMsg(undefined);
    try {
      const found = await fetchOnchainIdl(rpcUrls, programId.trim());
      if (!found) setIdlMsg({ kind: 'warn', text: 'Este programa não publicou o IDL na blockchain. Cola o IDL (JSON) manualmente — normalmente está no repositório ou na documentação do protocolo.' });
      else { acceptIdl(found); setIdlMsg({ kind: 'ok', text: `IDL "${found.name}" lido da blockchain (${found.instructions.length} instruções).` }); }
    } catch (e) {
      setIdlMsg({ kind: 'danger', text: e instanceof Error ? e.message : String(e) });
    } finally { setIdlBusy(false); }
  };
  const loadManual = () => {
    try {
      const parsed = parseIdl(idlText);
      acceptIdl(parsed);
      const mismatch = parsed.address && parsed.address !== programId.trim();
      setIdlMsg(mismatch
        ? { kind: 'warn', text: `O IDL indica o programa ${parsed.address}, diferente do que escreveste. Confirma o endereço.` }
        : { kind: 'ok', text: `IDL "${parsed.name}" lido (${parsed.instructions.length} instruções).` });
    } catch (e) {
      setIdlMsg({ kind: 'danger', text: e instanceof IdlError ? e.message : 'Não consegui ler este IDL.' });
    }
  };
  const acceptIdl = (i: Idl) => {
    setIdl(i); setIxName(i.instructions[0]?.name ?? ''); setArgText({}); setAcctText({}); setFormErr(undefined);
    if (!programId && i.address && isValidPubkey(i.address)) setProgramId(i.address);
  };

  // Valores dos argumentos que já dá para interpretar (para calcular PDAs).
  const parsedArgs = useMemo(() => {
    const out: Record<string, unknown> = {};
    if (!ix || !idl) return out;
    for (const a of ix.args) {
      const raw = argText[a.name];
      if (raw === undefined || raw === '') continue;
      try { out[a.name] = coerceInput(a.type, raw, idl, a.name); } catch { /* ainda incompleto */ }
    }
    return out;
  }, [ix, idl, argText]);

  const auto = useMemo(
    () => (ix && programOk ? suggestAccounts(ix, programId.trim(), address, Object.fromEntries(Object.entries(acctText).filter(([, v]) => isValidPubkey(v.trim())).map(([k, v]) => [k, v.trim()])), parsedArgs) : {}),
    [ix, programOk, programId, address, acctText, parsedArgs],
  );
  const acct = (path: string) => acctText[path] ?? auto[path]?.value ?? '';

  const buildPlan = (): SolPlan | null => {
    setFormErr(undefined);
    if (!ix || !idl || !address) return null;
    try {
      if (!programOk) throw new Error('Endereço do programa inválido.');
      const values: Record<string, unknown> = Object.create(null);
      for (const a of ix.args) values[a.name] = coerceInput(a.type, argText[a.name] ?? '', idl, a.name);
      const data = buildIxData(idl, ix, values);
      const keys = ix.accounts.map((a) => {
        const v = acct(a.path).trim();
        if (!v && a.optional) return { pubkey: programId.trim(), isSigner: false, isWritable: false }; // convenção Anchor: opcional ausente = ID do programa
        if (!isValidPubkey(v)) throw new Error(`Conta "${a.path}": endereço inválido ou em falta.`);
        if (a.signer && v !== address) throw new Error(`Conta "${a.path}" tem de assinar, mas só a tua carteira (${shortKey(address)}) pode assinar aqui.`);
        return { pubkey: v, isSigner: a.signer, isWritable: a.writable };
      });
      const labels: Record<string, string> = {};
      ix.accounts.forEach((a, i) => { labels[keys[i]!.pubkey] ??= a.path; });
      return {
        cluster, rpcUrls, wallet: address, programId: programId.trim(), title: ix.name,
        instructions: [{ programId: programId.trim(), keys, data }], labels,
        display: ix.args.map((a) => ({ label: `${a.name} (${typeLabel(a.type)})`, value: argText[a.name] || '(vazio)' })),
      };
    } catch (e) {
      setFormErr(e instanceof BorshError || e instanceof Error ? e.message : String(e));
      return null;
    }
  };

  const connectWith = async (w: (typeof wallets)[number]) => {
    setBusyConnect(true);
    try { await sol.connect(w); toast('ok', `${w.name} ligada.`); }
    catch (e) { toast('error', /reject|denied|cancel/i.test(String(e)) ? 'Ligação recusada na carteira.' : (e as Error).message); }
    finally { setBusyConnect(false); }
  };

  return (
    <div className="page solana">
      <Card title={t('☀️ Solana')} info="Interage diretamente com programas Solana e limpa a tua carteira, mesmo que o site do protocolo esteja em baixo. Tudo corre no teu browser: a carteira assina, a Lifeguard nunca vê as tuas chaves.">
        <Callout kind="info" title="Novo — modo Solana">
          Ainda não testámos com fundos reais. Começa pela <b>Devnet</b> (moedas de teste, sem valor) para ganhares confiança, e usa montantes pequenos na Mainnet.
        </Callout>
      </Card>

      {needsRpc && (
        <Card title="🔑 Para ver os teus tokens, precisas de um RPC gratuito">
          <Callout kind="info" title="Demora 2 minutos e é grátis">
            Os servidores públicos da Solana bloqueiam a leitura de tokens a sites como este. Um RPC próprio resolve — nunca pede chaves da carteira.
            <ol>
              <li>Cria uma conta gratuita em <a href="https://www.helius.dev" target="_blank" rel="noopener noreferrer">helius.dev</a>.</li>
              <li>No painel, copia o teu endereço <b>RPC Mainnet</b> (começa por <code>https://</code>).</li>
              <li>Cola-o abaixo em <b>RPC personalizado</b> (passo 1) e grava.</li>
            </ol>
          </Callout>
        </Card>
      )}

      <Card step={1} title={t('Ligação')} info="Escolhe a rede e liga a tua carteira Solana (Phantom, Backpack, Solflare…). A rede da carteira tem de ser a mesma.">
        <div className="grid-2">
          <Field label="Rede" info="Mainnet é a rede real. Devnet é só para testes.">
            <select value={cluster.id} onChange={(e) => sol.setClusterId(e.target.value as typeof cluster.id)}>
              {CLUSTERS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label={`RPC personalizado — ${cluster.name} (opcional)`} info="O RPC é o servidor por onde a Lifeguard fala com a Solana. Os públicos são lentos; um RPC próprio (Helius, QuickNode…) é mais fiável. Só aceitamos https. Cada rede tem o seu próprio RPC (o da Mainnet não serve para a Devnet). O endereço fica guardado apenas neste browser."
            error={rpcDraft && !validCustomRpc(rpcDraft) ? 'Tem de ser um endereço https válido, sem utilizador/palavra-passe.' : null}
            hint="Não coloques chaves a que não confias — o RPC vê os endereços que consultas.">
            <div className="input-row">
              <input value={rpcDraft} onChange={(e) => setRpcDraft(e.target.value.trim())} placeholder="https://…" spellCheck={false} autoComplete="off" />
              <button className="btn btn-ghost btn-xs" disabled={rpcDraft !== '' && !validCustomRpc(rpcDraft)} onClick={() => { updateSettings({ solRpcs: { ...settings.solRpcs, [cluster.id]: rpcDraft } }); toast('ok', rpcDraft ? `RPC guardado para ${cluster.name}.` : 'A usar os RPCs públicos desta rede.'); }}>{t('guardar')}</button>
            </div>
          </Field>
        </div>
        <p className="small">
          {health === undefined ? <><Spinner /> A testar a ligação…</> : health.ok
            ? <><span className="dot ok" /> Rede acessível · versão {health.version} · {health.ms} ms</>
            : <><span className="dot bad" /> RPC sem resposta ({health.error ?? 'erro'}). Tenta outro RPC.</>}
        </p>
        {session ? (
          <div className="input-row">
            <span className="wallet-chip"><span className="dot ok" /> {session.wallet.name} · <code>{address}</code></span>
            <CopyButton text={address!} />
            <button className="btn btn-ghost btn-xs" onClick={sol.disconnect}>{t('desligar')}</button>
          </div>
        ) : wallets.length === 0 ? (
          <Callout kind="warn" title="Nenhuma carteira Solana detetada">Instala uma extensão (Phantom, Backpack, Solflare…) e recarrega a página. A Rabby não suporta Solana.</Callout>
        ) : (
          <div className="input-row">
            {wallets.map((w) => (
              <button key={w.name} className="btn btn-coral" disabled={busyConnect} onClick={() => void connectWith(w)}>
                {w.icon.startsWith('data:image/') ? <img src={w.icon} alt="" width={18} height={18} /> : '👛'} Ligar {w.name}
              </button>
            ))}
          </div>
        )}
      </Card>

      <Card step={2} title={t('A minha carteira')} info="Mostra o teu SOL e as tuas contas de token. Aqui podes revogar permissões antigas (delegações) e fechar contas vazias para recuperar o SOL da renda."
        actions={address && <button className="btn btn-ghost btn-xs" onClick={() => void refresh()}>{t('↻ atualizar')}</button>}>
        {!address && <p className="muted">Liga a carteira para ver o saldo e as contas de token.</p>}
        {needsRpc && address && <Callout kind="warn" title="Falta o RPC gratuito">Para listar os teus tokens precisas de um RPC personalizado (ver o cartão no topo). O saldo de SOL já aparece abaixo.</Callout>}
        {loadErr && <Callout kind="danger" title="Erro ao ler a carteira">{loadErr}</Callout>}
        {address && balance !== undefined && <p><b>{formatUnits(balance, 9)} SOL</b></p>}
        {address && tokens === undefined && !loadErr && !needsRpc && <p><Spinner /> A ler contas de token…</p>}
        {tokens && tokens.length === 0 && !loadErr && <p className="muted">Sem contas de token.</p>}
        {tokens && tokens.length > 0 && (
          <table className="table">
            <thead><tr><th>Token</th><th>Saldo</th><th>Conta</th><th>Estado</th><th>Ações</th></tr></thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.pubkey}>
                  <td>{KNOWN_MINTS[t.mint] ?? <code>{shortKey(t.mint)}</code>}</td>
                  <td>{t.uiAmount}</td>
                  <td><code>{shortKey(t.pubkey)}</code></td>
                  <td>
                    {t.delegate && t.delegatedAmount !== undefined && t.delegatedAmount > 0n
                      ? <Badge kind="warn">delegado a {shortKey(t.delegate)}</Badge>
                      : t.state === 'frozen' ? <Badge kind="danger">congelada</Badge> : <Badge kind="muted">normal</Badge>}
                  </td>
                  <td className="actions">
                    {t.delegate && t.delegatedAmount !== undefined && t.delegatedAmount > 0n && (
                      <button className="btn btn-xs btn-primary" onClick={() => setPlan(tokenPlan(t, 'revoke'))}>Revogar</button>
                    )}
                    {t.amount === 0n && t.state !== 'frozen' && !t.isNative && (
                      <button className="btn btn-xs btn-ghost" onClick={() => setPlan(tokenPlan(t, 'close'))}>Fechar (+{(t.lamports / 1e9).toFixed(4)} SOL)</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <SolRecipes needsRpc={needsRpc} address={address} cluster={cluster} rpcUrls={rpcUrls} tokens={tokens} onPlan={setPlan} done={doneKeys} />

      <Card step={4} title={t('Falar com um programa (Anchor)')} info="Para quando o site de um protocolo está em baixo: indicas o endereço do programa, a Lifeguard lê as instruções disponíveis (IDL), tu escolhes a de levantamento e preenches. A maioria dos programas Solana usa Anchor.">
        <Field label="Endereço do programa" info="O 'Program ID' do protocolo. Copia-o sempre de uma fonte oficial (documentação, GitHub ou o site do protocolo). Um endereço errado pode ser um programa malicioso."
          error={programId && !programOk ? 'Endereço inválido (base58, 32 bytes).' : null}
          hint={programOk && KNOWN_PROGRAMS[programId.trim()] ? <>Programa conhecido: <b>{KNOWN_PROGRAMS[programId.trim()]}</b></> : undefined}>
          <input value={programId} onChange={(e) => { setProgramId(e.target.value.trim()); setIdl(null); setIdlMsg(undefined); }} placeholder="ex.: Vote111…" spellCheck={false} autoComplete="off" />
        </Field>
        <div className="input-row">
          <button className="btn btn-primary" disabled={!programOk || idlBusy} onClick={() => void loadOnchain()}>
            {idlBusy ? <><Spinner /> A procurar…</> : t('🔎 Procurar IDL na blockchain')}
          </button>
        </div>
        <Field label="…ou cola o IDL (JSON)" info="O IDL é o 'manual de instruções' do programa: lista as instruções, contas e argumentos. Muitos protocolos publicam-no no GitHub. A Lifeguard só o lê — não executa nada do que lá estiver.">
          <textarea rows={4} value={idlText} onChange={(e) => setIdlText(e.target.value)} placeholder='{"address":"…","metadata":{…},"instructions":[…]}' spellCheck={false} />
        </Field>
        <button className="btn btn-ghost" disabled={!idlText.trim()} onClick={loadManual}>{t('Ler IDL colado')}</button>
        {idlMsg && <Callout kind={idlMsg.kind} title={idlMsg.kind === 'ok' ? 'IDL carregado' : idlMsg.kind === 'warn' ? 'Atenção' : 'Erro'}>{idlMsg.text}</Callout>}
      </Card>

      {idl && (
        <Card step={5} title="Instrução" info="Escolhe a instrução que queres executar. Para recuperar fundos, procura nomes como withdraw, redeem, claim, unstake ou close.">
          <Field label="Instrução" info="Lista tirada do IDL. Nomes de levantamento aparecem normalmente como 'withdraw', 'redeem', 'claim' ou 'close'.">
            <select value={ixName} onChange={(e) => { setIxName(e.target.value); setArgText({}); setAcctText({}); setFormErr(undefined); }}>
              {idl.instructions.map((i) => <option key={i.name} value={i.name}>{i.name}</option>)}
            </select>
          </Field>
          {ix && ix.docs.length > 0 && <p className="muted small">{ix.docs.join(' ')}</p>}

          {ix && ix.args.length > 0 && <h3>{t('Argumentos')}</h3>}
          {ix?.args.map((a) => (
            <Field key={a.name} label={`${a.name} · ${typeLabel(a.type)}`} info={<>Valor do argumento <code>{a.name}</code> ({typeLabel(a.type)}). {argHint(a.type)}</>}>
              <input value={argText[a.name] ?? ''} onChange={(e) => setArgText({ ...argText, [a.name]: e.target.value })} spellCheck={false} autoComplete="off" />
            </Field>
          ))}

          {ix && <h3>{t('Contas')}</h3>}
          {ix?.accounts.map((a) => {
            const v = acct(a.path);
            const k = auto[a.path]?.kind;
            const bad = v.trim() !== '' && !isValidPubkey(v.trim());
            return (
              <Field key={a.path} label={`${a.path}${a.signer ? ' · assina' : ''}${a.writable ? ' · altera' : ''}${a.optional ? ' · opcional' : ''}`}
                info={<>Conta <code>{a.path}</code> usada pela instrução. {a.signer ? 'Tem de ser a tua carteira — é ela que assina. ' : ''}{a.writable ? 'Esta conta vai ser alterada pela instrução. ' : 'Só é lida. '}Os valores sugeridos são calculados a partir do IDL; confirma-os.</>}
                error={bad ? 'Endereço inválido.' : null}
                hint={k && acctText[a.path] === undefined ? `Preenchido automaticamente: ${KIND_LABEL[k]}` : undefined}>
                <input value={v} onChange={(e) => setAcctText({ ...acctText, [a.path]: e.target.value.trim() })} spellCheck={false} autoComplete="off" placeholder={a.optional ? '(vazio = não usar)' : 'endereço'} />
              </Field>
            );
          })}
          {formErr && <Callout kind="danger">{formErr}</Callout>}
          <div className="input-row">
            <button className="btn btn-coral" disabled={!ix || !address} onClick={() => { const p = buildPlan(); if (p) setPlan(p); }}>{t('🛟 Rever e enviar')}</button>
            {!address && <span className="muted small">Liga a carteira (passo 1).</span>}
          </div>
        </Card>
      )}

      {plan && (
        <SolReview plan={plan} onClose={() => setPlan(null)}
          onSuccess={() => { const k = plan.labels.__key; if (k) setDoneKeys((d) => new Set(d).add(k)); void refresh(); }} />
      )}
    </div>
  );
}
