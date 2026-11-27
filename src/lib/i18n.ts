import { useApp } from '../state';

export type Lang = 'pt' | 'en' | 'de';
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'pt', label: 'Português' },
  { id: 'en', label: 'English' },
  { id: 'de', label: 'Deutsch' },
];

/**
 * As chaves são os textos originais em português: se faltar uma tradução, aparece o português
 * (nunca fica um texto vazio ou uma chave técnica). Texto com {nome} aceita variáveis.
 */
const EN: Record<string, string> = {
  // navegação e estrutura
  'Guia': 'Guide', 'Consola': 'Console', 'Receitas': 'Recipes', 'Protocolos': 'Protocols', 'Histórico': 'History', 'Definições': 'Settings',
  'Secções': 'Sections', 'Ir para o guia': 'Go to the guide',
  '🔒 100% local · sem servidores · nunca pedimos a seed phrase ou chave privada': '🔒 100% local · no servers · we never ask for your seed phrase or private key',
  'Ligar carteira': 'Connect wallet', 'sair': 'disconnect',
  'Nenhuma carteira detetada. Instala uma extensão (ex.: Rabby ou MetaMask) e recarrega a página.': 'No wallet detected. Install an extension (e.g. Rabby or MetaMask) and reload the page.',
  'A Lifeguard nunca vê as tuas chaves. A carteira só assina o que aprovares.': 'Lifeguard never sees your keys. The wallet only signs what you approve.',
  'Idioma': 'Language',
  // revisão de transações
  '🛟 Revisão da transação': '🛟 Transaction review', '☀️ Revisão da transação Solana': '☀️ Solana transaction review',
  'fechar ✕': 'close ✕', 'Risco baixo': 'Low risk', 'Atenção — lê os avisos': 'Caution — read the warnings',
  'PERIGO — verifica tudo com muito cuidado': 'DANGER — check everything very carefully',
  'O que vai acontecer': 'What will happen', 'Análise de risco': 'Risk analysis', 'Simulação': 'Simulation',
  'Rede': 'Network', 'Contrato': 'Contract', 'Função': 'Function', 'Programa': 'Program', 'Instrução': 'Instruction',
  'Assinada por': 'Signed by', '(a tua carteira)': '(your wallet)',
  'A simular na blockchain (não custa nada)…': 'Simulating on the blockchain (costs nothing)…',
  'A simulação passou': 'The simulation passed', 'A simulação falhou — a transação iria falhar': 'The simulation failed — the transaction would fail',
  'O que a simulação prevê que mude na tua carteira:': 'What the simulation predicts will change in your wallet:',
  'Assinar e enviar 🚀': 'Sign and send 🚀', 'Assinar mesmo assim': 'Sign anyway', 'Tentar novamente': 'Try again',
  'Cancelar': 'Cancel', 'Fechar': 'Close',
  'Confirma a transação na tua carteira…': 'Confirm the transaction in your wallet…',
  'Transação enviada. A aguardar confirmação…': 'Transaction sent. Waiting for confirmation…',
  'Sucesso!': 'Success!', 'Transação confirmada! 🛟': 'Transaction confirmed! 🛟',
  'Para continuar, escreve': 'To continue, type', '(em maiúsculas):': '(in capitals):',
  'Confirmei o endereço do contrato numa': 'I checked the contract address on an', 'fonte oficial': 'official source',
  'Confirmei o endereço do programa numa': 'I checked the program address on an',
  'Li o resumo e os avisos e os fundos vão para': 'I read the summary and warnings and the funds go to', 'onde eu quero': 'where I want',
  // páginas
  '🪄 Receitas guiadas': '🪄 Guided recipes', '🔭 Radar de aprovações': '🔭 Approvals radar', '🔍 Procurar aprovações ativas': '🔍 Find active approvals',
  'Revogar': 'Revoke', 'Permissão': 'Allowance', 'Token': 'Token', 'ILIMITADA': 'UNLIMITED',
  'Sem aprovações ativas': 'No active approvals', '🔍 Analisar': '🔍 Analyse',
  '☀️ Solana': '☀️ Solana', 'Ligação': 'Connection', 'A minha carteira': 'My wallet', '🪄 Receitas rápidas': '🪄 Quick recipes',
  '🧹 Limpar contas de token': '🧹 Clean up token accounts', '🥩 Stake nativo (SOL em validadores)': '🥩 Native staking (SOL with validators)',
  '🔍 Procurar as minhas contas de stake': '🔍 Find my stake accounts', 'Desativar': 'Deactivate', 'Levantar': 'Withdraw',
  'Falar com um programa (Anchor)': 'Talk to a program (Anchor)', '🔎 Procurar IDL na blockchain': '🔎 Look for the IDL on-chain',
  'Ler IDL colado': 'Read pasted IDL', 'Argumentos': 'Arguments', 'Contas': 'Accounts', '🛟 Rever e enviar': '🛟 Review and send',
  'Tudo limpo': 'All clean', 'concluído ✓': 'done ✓', 'Feito': 'Done', 'guardar': 'save', '↻ atualizar': '↻ refresh', 'copiar': 'copy', 'desligar': 'disconnect',
  '🧾 Histórico de transações': '🧾 Transaction history', 'Data': 'Date', 'Estado': 'Status', 'Hash': 'Hash',
  'confirmada': 'confirmed', 'revertida': 'reverted', 'pendente': 'pending', 'Limpar histórico': 'Clear history',
  'Ainda não enviaste transações.': "You haven't sent any transactions yet.",
  // guia
  'Passo 8 — Receitas guiadas (atalho)': 'Step 8 — Guided recipes (shortcut)', 'Para as emergências mais comuns, a Lifeguard faz as contas por ti.': 'For the most common emergencies, Lifeguard does the maths for you.',
  'Passo 9 — Solana (se os teus fundos estão lá)': 'Step 9 — Solana (if your funds are there)', 'Mesmo método, separador próprio.': 'Same method, its own tab.',
  'Passo 10 — Guarda vários protocolos (kit de evacuação)': 'Step 10 — Save several protocols (evacuation kit)', 'Prepara tudo hoje, para não improvisares amanhã.': "Prepare everything today so you don't improvise tomorrow.",
  'Passo 11 — Treina sem risco': 'Step 11 — Practise risk-free', 'Faz um simulacro na testnet Sepolia.': 'Do a dry run on the Sepolia testnet.',
  '🧪 Começar o exercício na Sepolia': '🧪 Start the exercise on Sepolia',
};

const DE: Record<string, string> = {
  'Guia': 'Anleitung', 'Consola': 'Konsole', 'Receitas': 'Rezepte', 'Protocolos': 'Protokolle', 'Histórico': 'Verlauf', 'Definições': 'Einstellungen',
  'Secções': 'Bereiche', 'Ir para o guia': 'Zur Anleitung',
  '🔒 100% local · sem servidores · nunca pedimos a seed phrase ou chave privada': '🔒 100 % lokal · keine Server · wir fragen nie nach Seed-Phrase oder privatem Schlüssel',
  'Ligar carteira': 'Wallet verbinden', 'sair': 'trennen',
  'Nenhuma carteira detetada. Instala uma extensão (ex.: Rabby ou MetaMask) e recarrega a página.': 'Keine Wallet gefunden. Installiere eine Erweiterung (z. B. Rabby oder MetaMask) und lade die Seite neu.',
  'A Lifeguard nunca vê as tuas chaves. A carteira só assina o que aprovares.': 'Lifeguard sieht deine Schlüssel nie. Die Wallet signiert nur, was du freigibst.',
  'Idioma': 'Sprache',
  '🛟 Revisão da transação': '🛟 Transaktionsprüfung', '☀️ Revisão da transação Solana': '☀️ Solana-Transaktionsprüfung',
  'fechar ✕': 'schließen ✕', 'Risco baixo': 'Geringes Risiko', 'Atenção — lê os avisos': 'Achtung — Warnungen lesen',
  'PERIGO — verifica tudo com muito cuidado': 'GEFAHR — alles sehr sorgfältig prüfen',
  'O que vai acontecer': 'Was passieren wird', 'Análise de risco': 'Risikoanalyse', 'Simulação': 'Simulation',
  'Rede': 'Netzwerk', 'Contrato': 'Vertrag', 'Função': 'Funktion', 'Programa': 'Programm', 'Instrução': 'Anweisung',
  'Assinada por': 'Signiert von', '(a tua carteira)': '(deine Wallet)',
  'A simular na blockchain (não custa nada)…': 'Simulation auf der Blockchain (kostet nichts)…',
  'A simulação passou': 'Die Simulation war erfolgreich', 'A simulação falhou — a transação iria falhar': 'Die Simulation ist fehlgeschlagen — die Transaktion würde scheitern',
  'O que a simulação prevê que mude na tua carteira:': 'Was sich laut Simulation in deiner Wallet ändert:',
  'Assinar e enviar 🚀': 'Signieren und senden 🚀', 'Assinar mesmo assim': 'Trotzdem signieren', 'Tentar novamente': 'Erneut versuchen',
  'Cancelar': 'Abbrechen', 'Fechar': 'Schließen',
  'Confirma a transação na tua carteira…': 'Bestätige die Transaktion in deiner Wallet…',
  'Transação enviada. A aguardar confirmação…': 'Transaktion gesendet. Warte auf Bestätigung…',
  'Sucesso!': 'Erfolg!', 'Transação confirmada! 🛟': 'Transaktion bestätigt! 🛟',
  'Para continuar, escreve': 'Zum Fortfahren schreibe', '(em maiúsculas):': '(in Großbuchstaben):',
  'Confirmei o endereço do contrato numa': 'Ich habe die Vertragsadresse in einer', 'fonte oficial': 'offiziellen Quelle geprüft',
  'Confirmei o endereço do programa numa': 'Ich habe die Programmadresse in einer',
  'Li o resumo e os avisos e os fundos vão para': 'Ich habe Zusammenfassung und Warnungen gelesen und die Gelder gehen', 'onde eu quero': 'dorthin, wohin ich will',
  '🪄 Receitas guiadas': '🪄 Geführte Rezepte', '🔭 Radar de aprovações': '🔭 Freigaben-Radar', '🔍 Procurar aprovações ativas': '🔍 Aktive Freigaben suchen',
  'Revogar': 'Widerrufen', 'Permissão': 'Berechtigung', 'Token': 'Token', 'ILIMITADA': 'UNBEGRENZT',
  'Sem aprovações ativas': 'Keine aktiven Freigaben', '🔍 Analisar': '🔍 Analysieren',
  '☀️ Solana': '☀️ Solana', 'Ligação': 'Verbindung', 'A minha carteira': 'Meine Wallet', '🪄 Receitas rápidas': '🪄 Schnellrezepte',
  '🧹 Limpar contas de token': '🧹 Token-Konten aufräumen', '🥩 Stake nativo (SOL em validadores)': '🥩 Natives Staking (SOL bei Validatoren)',
  '🔍 Procurar as minhas contas de stake': '🔍 Meine Stake-Konten suchen', 'Desativar': 'Deaktivieren', 'Levantar': 'Abheben',
  'Falar com um programa (Anchor)': 'Mit einem Programm sprechen (Anchor)', '🔎 Procurar IDL na blockchain': '🔎 IDL on-chain suchen',
  'Ler IDL colado': 'Eingefügtes IDL lesen', 'Argumentos': 'Argumente', 'Contas': 'Konten', '🛟 Rever e enviar': '🛟 Prüfen und senden',
  'Tudo limpo': 'Alles sauber', 'concluído ✓': 'erledigt ✓', 'Feito': 'Erledigt', 'guardar': 'speichern', '↻ atualizar': '↻ aktualisieren', 'copiar': 'kopieren', 'desligar': 'trennen',
  '🧾 Histórico de transações': '🧾 Transaktionsverlauf', 'Data': 'Datum', 'Estado': 'Status', 'Hash': 'Hash',
  'confirmada': 'bestätigt', 'revertida': 'zurückgesetzt', 'pendente': 'ausstehend', 'Limpar histórico': 'Verlauf löschen',
  'Ainda não enviaste transações.': 'Du hast noch keine Transaktionen gesendet.',
  'Passo 8 — Receitas guiadas (atalho)': 'Schritt 8 — Geführte Rezepte (Abkürzung)', 'Para as emergências mais comuns, a Lifeguard faz as contas por ti.': 'Bei den häufigsten Notfällen rechnet Lifeguard für dich.',
  'Passo 9 — Solana (se os teus fundos estão lá)': 'Schritt 9 — Solana (wenn deine Gelder dort liegen)', 'Mesmo método, separador próprio.': 'Gleiche Methode, eigener Tab.',
  'Passo 10 — Guarda vários protocolos (kit de evacuação)': 'Schritt 10 — Mehrere Protokolle speichern (Notfall-Kit)', 'Prepara tudo hoje, para não improvisares amanhã.': 'Bereite alles heute vor, damit du morgen nicht improvisieren musst.',
  'Passo 11 — Treina sem risco': 'Schritt 11 — Risikofrei üben', 'Faz um simulacro na testnet Sepolia.': 'Mach einen Probelauf im Sepolia-Testnet.',
  '🧪 Começar o exercício na Sepolia': '🧪 Übung auf Sepolia starten',
};

export const DICTS: Record<Lang, Record<string, string>> = { pt: {}, en: EN, de: DE };

export function translate(lang: Lang, pt: string, vars?: Record<string, string | number>): string {
  let s = DICTS[lang][pt] ?? pt;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export function useT(): (pt: string, vars?: Record<string, string | number>) => string {
  const { settings } = useApp();
  return (pt, vars) => translate(settings.lang, pt, vars);
}
