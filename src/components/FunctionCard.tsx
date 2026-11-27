import { useState } from 'react';
import { parseEther, type Abi, type AbiFunction, type Address, type PublicClient } from 'viem';
import { emptyValue, parseParam, type FormValue } from '../engines/evm/inputs';
import type { TxPlan } from '../engines/evm/tx';
import { explainRevert } from '../engines/evm/tx';
import type { NetworkConfig } from '../engines/evm/chains';
import { fnSignature, isReadFn } from '../engines/evm/abi';
import { formatValue, groupDigits } from '../lib/format';
import { ParamInput } from './ParamInput';
import { CopyButton, Field, Spinner } from './ui';

interface Props {
  fn: AbiFunction;
  abi: Abi;
  address: Address;
  network: NetworkConfig;
  client: PublicClient;
  account?: Address;
  favorite?: boolean;
  onToggleFavorite?: () => void;
  onReview: (plan: TxPlan) => void;
  onNeedWallet: () => void;
}

export function FunctionCard(p: Props) {
  const { fn } = p;
  const read = isReadFn(fn);
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<FormValue[]>(() => fn.inputs.map((i) => emptyValue(i)));
  const [value, setValue] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; parts?: [string, string][] } | null>(null);

  const buildArgs = (): unknown[] | null => {
    setShowErrors(true);
    try {
      return fn.inputs.map((inp, i) => parseParam(inp, values[i] ?? '', inp.name || `parâmetro ${i + 1}`));
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
      return null;
    }
  };

  const doRead = async () => {
    const args = buildArgs();
    if (!args) return;
    setLoading(true);
    setResult(null);
    try {
      const r = await p.client.readContract({
        address: p.address, abi: p.abi, functionName: fn.name, args, account: p.account,
      } as Parameters<PublicClient['readContract']>[0]);
      const outs = fn.outputs ?? [];
      let parts: [string, string][] | undefined;
      if (outs.length > 1 && Array.isArray(r)) {
        parts = outs.map((o, i) => [o.name || `#${i}`, formatValue((r as unknown[])[i])]);
      } else if (outs.length === 1) {
        parts = [[outs[0]?.name || 'resultado', formatValue(r)]];
      }
      setResult({ ok: true, text: formatValue(r), parts });
    } catch (e) {
      setResult({ ok: false, text: explainRevert(e) });
    } finally {
      setLoading(false);
    }
  };

  const doReview = () => {
    if (!p.account) { p.onNeedWallet(); return; }
    const args = buildArgs();
    if (!args) return;
    let v = 0n;
    if (fn.stateMutability === 'payable' && value.trim()) {
      try { v = parseEther(value.trim().replace(',', '.')); } catch {
        setResult({ ok: false, text: `Valor em ${p.network.nativeSymbol} inválido.` });
        return;
      }
    }
    setResult(null);
    p.onReview({ network: p.network, contract: p.address, abi: p.abi, fn, args, value: v, account: p.account });
  };

  const recovery = /^(withdraw|redeem|collect|decreaseLiquidity|exit|unstake|claim|emergencyWithdraw|removeLiquidity|burn|repay|getReward|leave)/i.test(fn.name);
  const danger = /^(approve|setApprovalForAll|transferOwnership|renounceOwnership|upgradeTo|initialize|permit)/i.test(fn.name);
  // Funções típicas de administração: normalmente só o dono/admin do protocolo as pode chamar.
  const adminOnly = !danger && !recovery && !read
    && /^(pause|unpause|mint|blacklist|unBlacklist|set[A-Z_]|update[A-Z]|configure|change[A-Z]|grantRole|revokeRole|add[A-Z]|remove[A-Z]|rescue|sweep|kill|migrate)/.test(fn.name);

  return (
    <div className={`fn ${open ? 'open' : ''} ${read ? 'fn-read' : 'fn-write'}`}>
      <div className="fn-head">
        <button className="fn-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <span className="fn-name">{fn.name}</span>
          <span className="fn-sig">{fnSignature(fn).replace(/^function /, '').replace(fn.name, '')}</span>
          {recovery && <span className="tag tag-ok">recuperação</span>}
          {danger && <span className="tag tag-danger">sensível</span>}
          {adminOnly && <span className="tag tag-muted" title="Normalmente só o dono/admin do protocolo pode chamar esta função. Para recuperar fundos, procura antes funções de levantamento.">admin</span>}
          {fn.stateMutability === 'payable' && <span className="tag tag-warn">payable</span>}
        </button>
        {p.onToggleFavorite && (
          <button className={`star ${p.favorite ? 'on' : ''}`} onClick={p.onToggleFavorite} title={p.favorite ? 'Remover dos favoritos' : 'Marcar como favorita'} aria-label="Favorito">
            ★
          </button>
        )}
      </div>

      {open && (
        <div className="fn-body">
          {fn.inputs.length === 0 && <p className="muted">Esta função não tem parâmetros.</p>}
          {fn.inputs.map((inp, i) => (
            <ParamInput
              key={`${inp.name}-${i}`}
              param={inp}
              index={i}
              value={values[i] ?? ''}
              account={p.account}
              showErrors={showErrors}
              onChange={(v) => setValues((vals) => vals.map((x, j) => (j === i ? v : x)))}
            />
          ))}
          {fn.stateMutability === 'payable' && (
            <Field
              label={`Valor a enviar (${p.network.nativeSymbol})`}
              info={<>Moeda nativa a enviar junto com a transação. Em funções de levantamento quase sempre deve ficar <b>vazio (0)</b>.</>}
              hint="Deixa vazio para enviar 0."
            >
              <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="0" inputMode="decimal" />
            </Field>
          )}
          <div className="fn-actions">
            {read ? (
              <button className="btn btn-primary" onClick={doRead} disabled={loading}>
                {loading ? <Spinner /> : '🔎'} Ler
              </button>
            ) : (
              <button className="btn btn-coral" onClick={doReview}>
                🛟 Rever transação
              </button>
            )}
          </div>
          {result && (
            <div className={`result ${result.ok ? 'result-ok' : 'result-err'}`}>
              {result.ok && result.parts ? (
                <table>
                  <tbody>
                    {result.parts.map(([k, v]) => (
                      <tr key={k}>
                        <th>{k}</th>
                        <td><code>{groupDigits(v)}</code></td>
                        <td><CopyButton text={v} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <span>{result.ok ? '' : '⚠ '}{result.text}</span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
