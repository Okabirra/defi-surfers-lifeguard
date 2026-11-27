import { useState } from 'react';
import { Background } from './components/Background';
import { Spinner } from './components/ui';
import { shortAddr } from './lib/format';
import { Console } from './pages/Console';
import { Guide } from './pages/Guide';
import { History } from './pages/History';
import { Protocols } from './pages/Protocols';
import { Recipes } from './pages/Recipes';
import { Settings } from './pages/Settings';
import { Solana } from './pages/Solana';
import { useApp, type Tab } from './state';
import { LANGS, useT } from './lib/i18n';

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'guide', label: 'Guia', icon: '🧭' },
  { id: 'console', label: 'Consola', icon: '🛟' },
  { id: 'recipes', label: 'Receitas', icon: '🪄' },
  { id: 'solana', label: 'Solana', icon: '☀️' },
  { id: 'protocols', label: 'Protocolos', icon: '🗂️' },
  { id: 'history', label: 'Histórico', icon: '🧾' },
  { id: 'settings', label: 'Definições', icon: '⚙️' },
];

export function App() {
  const { tab, setTab, toasts, dismissToast, networks, settings, updateSettings } = useApp();
  const t = useT();
  return (
    <>
      <Background />
      <header className="topbar">
        <button className="brand" onClick={() => setTab('guide')} aria-label={t('Ir para o guia')}>
          <img src="./logo.png" alt="" />
          <span className="brand-text">
            <span className="grad-text">DeFi Surfers</span> <span className="coral-text">Lifeguard</span>
          </span>
        </button>
        <nav className="tabs" aria-label={t('Secções')}>
          {TABS.map((tb) => (
            <button key={tb.id} className={`tab ${tab === tb.id ? 'active' : ''}`} onClick={() => setTab(tb.id)} aria-current={tab === tb.id ? 'page' : undefined}>
              <span aria-hidden="true">{tb.icon}</span> {t(tb.label)}
            </button>
          ))}
        </nav>
        <select className="lang-select" aria-label={t('Idioma')} value={settings.lang} onChange={(e) => updateSettings({ lang: e.target.value as typeof settings.lang })}>
          {LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
        <WalletButton netName={(id) => networks.find((n) => n.chainId === id)?.name} />
      </header>

      <main className="main">
        {tab === 'guide' && <Guide />}
        {tab === 'console' && <Console />}
        {tab === 'recipes' && <Recipes />}
        {tab === 'solana' && <Solana />}
        {tab === 'protocols' && <Protocols />}
        {tab === 'history' && <History />}
        {tab === 'settings' && <Settings />}
      </main>

      <footer className="foot">
        <span>{t('🔒 100% local · sem servidores · nunca pedimos a seed phrase ou chave privada')}</span>
        <span>DeFi Surfers Lifeguard v0.2 · EVM + Solana · build {__BUILD__}</span>
      </footer>

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`} onClick={() => dismissToast(t.id)}>{t.text}</div>
        ))}
      </div>
    </>
  );
}

function WalletButton({ netName }: { netName: (id: number) => string | undefined }) {
  const { wallets, account, walletName, walletChainId, connect, disconnect, toast } = useApp();
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  if (account) {
    return (
      <div className="wallet">
        <span className="wallet-chip" title={`${walletName} · ${account}`}>
          <span className="dot ok" /> {shortAddr(account)}
          <span className="muted small">{walletChainId ? netName(walletChainId) ?? `chain ${walletChainId}` : ''}</span>
        </span>
        <button className="btn btn-ghost btn-xs" onClick={disconnect}>{t('sair')}</button>
      </div>
    );
  }
  return (
    <div className="wallet">
      <button className="btn btn-coral" onClick={() => setOpen((o) => !o)} disabled={busy}>
        {busy ? <Spinner /> : '👛'} {t('Ligar carteira')}
      </button>
      {open && (
        <div className="wallet-menu" role="menu">
          {wallets.length === 0 && (
            <p className="muted small">{t('Nenhuma carteira detetada. Instala uma extensão (ex.: Rabby ou MetaMask) e recarrega a página.')}</p>
          )}
          {wallets.map((w) => (
            <button key={w.uuid} role="menuitem" className="wallet-opt" onClick={async () => {
              setBusy(true);
              try { await connect(w); setOpen(false); toast('ok', `${w.name} ligada.`); }
              catch (e) { toast('error', (e as { code?: number }).code === 4001 ? 'Ligação recusada na carteira.' : (e as Error).message); }
              finally { setBusy(false); }
            }}>
              {w.icon ? <img src={w.icon} alt="" /> : <span>👛</span>} {w.name}
            </button>
          ))}
          <p className="muted tiny">{t('A Lifeguard nunca vê as tuas chaves. A carteira só assina o que aprovares.')}</p>
        </div>
      )}
    </div>
  );
}
