import { useRef, useState } from 'react';
import { getFunctions } from '../engines/evm/abi';
import { Badge, Callout, Card } from '../components/ui';
import { toHex, type Address, type Hex } from 'viem';
import { exportProfiles, importProfiles, type ImportResult } from '../lib/storage';
import { shortAddr } from '../lib/format';
import { useApp } from '../state';

export function Protocols() {
  const { profiles, setProfiles, networks, openProfile, toast, provider, account, settings, updateSettings, setTab } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<ImportResult | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const netName = (id: number) => networks.find((n) => n.chainId === id)?.name ?? `chain ${id}`;

  async function doExport(signed: boolean) {
    let text: string;
    try {
      text = await exportProfiles(profiles, signed && provider && account ? async (message) => {
        const signature = (await provider.request({ method: 'personal_sign', params: [toHex(message), account] })) as Hex;
        return { signer: account as Address, signature };
      } : undefined);
    } catch (e) {
      toast('error', (e as { code?: number }).code === 4001 ? 'Assinatura cancelada na carteira.' : (e as Error).message);
      return;
    }
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lifeguard-kit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('ok', signed ? 'Kit exportado e assinado com a tua carteira.' : 'Kit de evacuação exportado. Guarda-o num local seguro (ex.: pen USB).');
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    try {
      setPending(await importProfiles(await f.text(), settings.trustedSigners));
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <div className="page">
      <Card
        title="🗂️ Os meus protocolos — kit de evacuação"
        info="Cada protocolo guardado tem a rede, o endereço, a ABI e as tuas notas. Tudo fica só neste browser. Exporta para teres uma cópia de segurança."
        actions={
          <>
            <button className="btn btn-ghost btn-xs" onClick={() => fileRef.current?.click()}>⬆ Importar</button>
            <button className="btn btn-ghost btn-xs" onClick={() => void doExport(false)} disabled={profiles.length === 0}>⬇ Exportar</button>
            <button className="btn btn-primary btn-xs" onClick={() => void doExport(true)} disabled={profiles.length === 0 || !account} title={profiles.length === 0 ? 'Guarda primeiro um protocolo na Consola' : account ? 'Assina o kit com a tua carteira para que outros confirmem que veio de ti' : 'Liga a carteira para assinar'}>✍️ Exportar assinado</button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
          </>
        }
      >
        {pending && (
          <Callout kind={!pending.hashOk || pending.signature.state === 'invalid' ? 'danger' : pending.signature.state === 'valid' && pending.signature.trusted ? 'ok' : 'info'} title={`Importar ${pending.profiles.length} protocolo(s)?`}>
            {pending.hashOk
              ? <>Integridade verificada ✓ (SHA-256 <code>{pending.sha256.slice(0, 16)}…</code>).</>
              : <>⚠ O hash NÃO corresponde: o ficheiro foi alterado depois de exportado. Só continues se confias totalmente na origem.</>}
            <ul>{pending.profiles.map((p) => <li key={p.id}>{p.name} — {netName(p.chainId)} — <code>{p.address}</code></li>)}</ul>
            {pending.signature.state === 'valid' && (
              <p className="signer">
                {pending.signature.trusted ? '✅' : '⚠️'} Assinatura válida de <code>{pending.signature.signer}</code>
                {pending.signature.trusted ? ' — autor de confiança.' : ' — este autor NÃO está na tua lista de confiança.'}
                {!pending.signature.trusted && (
                  <button className="btn btn-ghost btn-xs" onClick={() => {
                    const sg = pending.signature;
                    if (sg.state === 'valid') {
                      updateSettings({ trustedSigners: [...new Set([...settings.trustedSigners, sg.signer])] });
                      setPending({ ...pending, signature: { ...sg, trusted: true } });
                    }
                  }}>Confiar neste autor</button>
                )}
              </p>
            )}
            {pending.signature.state === 'invalid' && <p>❌ Assinatura INVÁLIDA: {pending.signature.reason} Não uses este ficheiro.</p>}
            {pending.signature.state === 'none' && <p className="muted small">Ficheiro sem assinatura: não é possível confirmar quem o criou.</p>}
            <p><b>Antes de usar, confirma cada endereço na fonte oficial do protocolo.</b></p>
            <button className="btn btn-primary btn-xs" onClick={() => { setProfiles([...profiles, ...pending.profiles]); setPending(null); toast('ok', 'Protocolos importados.'); }}>Importar</button>{' '}
            <button className="btn btn-ghost btn-xs" onClick={() => setPending(null)}>Cancelar</button>
          </Callout>
        )}

        {profiles.length === 0 ? (
          <div className="empty">
            <p>Ainda não tens protocolos guardados.</p>
            <p className="muted">Vai à <b>Consola</b>, carrega um contrato e clica em <b>Guardar protocolo</b>. Repete para cada protocolo onde tens fundos.</p>
            <p className="muted small">ⓘ Os botões <b>Exportar</b> e <b>Exportar assinado</b> só ficam ativos depois de guardares pelo menos um protocolo. Para assinar, liga também a carteira.</p>
            <button className="btn btn-primary btn-xs" onClick={() => setTab('console')}>Ir para a Consola →</button>
          </div>
        ) : (
          <div className="profile-grid">
            {profiles.map((p, i) => (
              <article key={p.id} className="profile" style={{ animationDelay: `${i * 60}ms` }}>
                <header>
                  <h3>{p.name}</h3>
                  <Badge kind="info">{netName(p.chainId)}</Badge>
                </header>
                <p className="mono">{shortAddr(p.address)}</p>
                <p className="muted small">{getFunctions(p.abi).length} funções · {p.favorites.length} favoritas · ABI {p.abiSource}</p>
                {p.notes && <p className="notes">{p.notes}</p>}
                {p.officialSource && <p className="muted small">Fonte: {p.officialSource}</p>}
                <footer>
                  <button className="btn btn-primary btn-xs" onClick={() => openProfile(p.id)}>Abrir na consola →</button>
                  {confirmDelete === p.id ? (
                    <>
                      <button className="btn btn-danger btn-xs" onClick={() => { setProfiles(profiles.filter((x) => x.id !== p.id)); setConfirmDelete(null); }}>Confirmar</button>
                      <button className="btn btn-ghost btn-xs" onClick={() => setConfirmDelete(null)}>Não</button>
                    </>
                  ) : (
                    <button className="btn btn-ghost btn-xs" onClick={() => setConfirmDelete(p.id)}>Apagar</button>
                  )}
                </footer>
              </article>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
