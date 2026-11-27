import { useMemo, useState } from 'react';
import { getPublicClient, shortError } from '../engines/evm/rpc';
import { RECIPES, RecipeError, type Recipe, type RecipeOutput } from '../engines/evm/recipes';
import type { TxPlan } from '../engines/evm/tx';
import { Badge, Callout, Card, Field, Spinner } from '../components/ui';
import { TxReview } from '../components/TxReview';
import { ApprovalsRadar } from '../components/ApprovalsRadar';
import { useApp } from '../state';
import { useT } from '../lib/i18n';

export function Recipes() {
  const t = useT();
  const { networks, account, walletChainId, toast } = useApp();
  const [recipeId, setRecipeId] = useState(RECIPES[0]!.id);
  const recipe = RECIPES.find((r) => r.id === recipeId)!;
  const [chainId, setChainId] = useState(1);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [out, setOut] = useState<RecipeOutput | null>(null);
  const [done, setDone] = useState<number>(0); // nº de passos já concluídos
  const [plan, setPlan] = useState<{ plan: TxPlan; index: number } | null>(null);

  const network = networks.find((n) => n.chainId === chainId) ?? networks[0]!;
  const client = useMemo(() => getPublicClient(network), [network]);
  const supported = recipe.supported(chainId);

  const reset = () => { setOut(null); setError(undefined); setDone(0); };
  const pickRecipe = (r: Recipe) => {
    setRecipeId(r.id); setValues({}); reset();
    if (!r.supported(chainId)) setChainId(networks.find((n) => r.supported(n.chainId))?.chainId ?? 1);
  };
  const valueOf = (key: string) => values[key] ?? recipe.fields.find((f) => f.key === key)?.defaultFor?.(chainId) ?? '';

  async function analyse(override?: Record<string, string>) {
    if (!account) { toast('warn', 'Liga primeiro a carteira (botão no topo).'); return; }
    setBusy(true); reset();
    const merged: Record<string, string> = {};
    for (const f of recipe.fields) merged[f.key] = (override?.[f.key] ?? valueOf(f.key)).trim();
    try {
      setOut(await recipe.run({ client, network, account }, merged));
    } catch (e) {
      setError(e instanceof RecipeError ? e.message : shortError(e));
    } finally { setBusy(false); }
  }

  return (
    <div className="page recipes">
      <ApprovalsRadar />
      <Card title={t('🪄 Receitas guiadas')} info="Atalhos para as emergências mais comuns. A receita lê o teu estado na blockchain, prepara as transações certas e passa cada uma pela revisão de segurança (simulação, avisos de risco). Nunca envia nada sem a tua confirmação.">
        <p className="muted">Escolhe o que queres fazer. A Lifeguard faz as contas e prepara os passos; tu confirmas cada um na carteira.</p>
        <div className="recipe-grid">
          {RECIPES.map((r) => (
            <button key={r.id} className={`recipe-card ${r.id === recipeId ? 'active' : ''}`} onClick={() => pickRecipe(r)}>
              <span className="recipe-icon">{r.icon}</span>
              <strong>{r.title}</strong>
              <span className="muted small">{r.summary}</span>
            </button>
          ))}
        </div>
      </Card>

      <Card step={1} title={recipe.title} info={recipe.info}>
        <Field label="Rede" info="A rede onde estão os teus fundos. Tem de ser a mesma onde fizeste o depósito.">
          <select value={chainId} onChange={(e) => { setChainId(Number(e.target.value)); setValues({}); reset(); }}>
            {networks.filter((n) => recipe.supported(n.chainId)).map((n) => <option key={n.chainId} value={n.chainId}>{n.name}</option>)}
          </select>
        </Field>
        {!supported && <Callout kind="warn">Esta receita ainda não está disponível nesta rede.</Callout>}
        {recipe.fields.map((f) => (
          <Field key={f.key} label={f.label + (f.optional ? ' (opcional)' : '')} info={f.info}>
            <input value={valueOf(f.key)} onChange={(e) => { setValues({ ...values, [f.key]: e.target.value }); reset(); }}
              placeholder={f.placeholder} spellCheck={false} autoComplete="off" inputMode={f.kind === 'uint' ? 'numeric' : undefined} />
          </Field>
        ))}
        <div className="input-row">
          <button className="btn btn-primary" disabled={busy || !supported} onClick={() => void analyse()}>
            {busy ? <><Spinner /> A analisar…</> : t('🔍 Analisar')}
          </button>
          {!account && <span className="muted small">Liga a carteira para analisar a tua posição.</span>}
        </div>
        {walletChainId !== undefined && walletChainId !== chainId && account && (
          <p className="muted small">ⓘ A carteira está noutra rede; ao rever a transação pedimos-te para mudar.</p>
        )}
      </Card>

      {error && <Callout kind="danger" title="Não foi possível continuar">{error}</Callout>}

      {out && (
        <Card step={2} title="Resultado da análise">
          {out.facts.length > 0 && (
            <dl className="facts">
              {out.facts.map((f, i) => <div key={i}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
            </dl>
          )}
          <ul className="findings">
            {out.findings.map((f, i) => (
              <li key={i} className={`finding f-${f.level}`}>
                <span className="f-dot" />
                <div><strong>{f.title}</strong><p>{f.detail}</p></div>
              </li>
            ))}
          </ul>
          {out.picks && out.picks.length > 0 && (
            <div className="picks">
              {out.picks.map((p) => (
                <button key={p.label} className="btn btn-ghost" onClick={() => { setValues({ ...values, ...p.values }); void analyse(p.values); }}>{p.label}</button>
              ))}
            </div>
          )}
        </Card>
      )}

      {out && out.steps.length > 0 && (
        <Card step={3} title={out.steps.length > 1 ? 'Passos (por ordem)' : 'Passo'} info="Cada passo abre a revisão completa: resumo, avisos de risco, simulação e confirmação. Os passos seguintes só ficam disponíveis depois de o anterior estar confirmado.">
          <ol className="recipe-steps">
            {out.steps.map((s, i) => {
              const finished = i < done;
              const locked = i > done;
              return (
                <li key={i} className={`recipe-step ${finished ? 'done' : ''} ${locked ? 'locked' : ''}`}>
                  <div>
                    <strong>{s.title}</strong> {finished && <Badge kind="ok">concluído ✓</Badge>}
                    <p className="muted small">{s.explain}</p>
                  </div>
                  <button className="btn btn-primary" disabled={finished || locked} onClick={() => setPlan({ plan: s.plan, index: i })}>
                    {finished ? 'Feito' : locked ? '🔒 Aguarda o passo anterior' : '🛟 Rever e enviar'}
                  </button>
                </li>
              );
            })}
          </ol>
          {done === out.steps.length && <Callout kind="ok" title="Tudo concluído 🏄">Confirma o saldo na tua carteira. O hash de cada transação ficou guardado no Histórico.</Callout>}
        </Card>
      )}

      {plan && (
        <TxReview plan={plan.plan} client={client} onClose={() => setPlan(null)}
          onSuccess={() => setDone((d) => Math.max(d, plan.index + 1))} />
      )}
    </div>
  );
}
