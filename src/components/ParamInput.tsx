import { useState } from 'react';
import { maxUint256, type AbiParameter, type Address } from 'viem';
import { humanToRaw, isArrayType, paramKey, parseParam, typeHelp, type FormValue } from '../engines/evm/inputs';
import { groupDigits } from '../lib/format';
import { Field } from './ui';

interface Props {
  param: AbiParameter;
  index: number;
  value: FormValue;
  onChange: (v: FormValue) => void;
  account?: Address;
  showErrors: boolean;
}

export function ParamInput({ param, index, value, onChange, account, showErrors }: Props) {
  const label = `${param.name || `parâmetro ${index + 1}`}`;
  const typeLabel = (param as { internalType?: string }).internalType ?? param.type;

  if (param.type === 'tuple' && typeof value === 'object') {
    const comps = (param as { components?: readonly AbiParameter[] }).components ?? [];
    return (
      <fieldset className="tuple">
        <legend>{label} <code>struct</code></legend>
        {comps.map((c, i) => {
          const k = paramKey(c, i);
          return (
            <ParamInput
              key={k}
              param={c}
              index={i}
              value={value[k] ?? ''}
              onChange={(v) => onChange({ ...value, [k]: v })}
              account={account}
              showErrors={showErrors}
            />
          );
        })}
      </fieldset>
    );
  }

  const str = typeof value === 'string' ? value : '';
  let error: string | null = null;
  const touched = str !== '' || showErrors;
  if (touched) {
    try { parseParam(param, str, label); } catch (e) { error = (e as Error).message; }
  }

  const info = (
    <>
      <span>{typeHelp(param.type)}</span>
      <span className="muted">Tipo técnico: <code>{typeLabel}</code></span>
    </>
  );

  if (param.type === 'bool') {
    return (
      <Field label={label} info={info}>
        <select value={str || 'false'} onChange={(e) => onChange(e.target.value)}>
          <option value="false">false (falso)</option>
          <option value="true">true (verdadeiro)</option>
        </select>
      </Field>
    );
  }

  if (isArrayType(param.type)) {
    return (
      <Field label={`${label} (lista)`} info={info} error={error} hint={<>Exemplo: <code>["valor1", "valor2"]</code></>}>
        <textarea rows={3} spellCheck={false} value={str} placeholder='["…"]' onChange={(e) => onChange(e.target.value)} />
      </Field>
    );
  }

  const isUint = /^uint\d*$/.test(param.type);
  const isDeadline = /deadline|expir|until/i.test(param.name ?? '');

  return (
    <Field
      label={label}
      info={info}
      error={error}
      hint={isUint && /^\d+$/.test(str) && str.length > 3 ? <>Leitura: {groupDigits(str)}</> : undefined}
    >
      <div className="input-row">
        <input
          type="text"
          inputMode={isUint ? 'numeric' : undefined}
          spellCheck={false}
          autoComplete="off"
          value={str}
          placeholder={param.type === 'address' ? '0x…' : param.type}
          onChange={(e) => onChange(e.target.value)}
        />
        {param.type === 'address' && account && (
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => onChange(account)} title="Preencher com a tua carteira ligada">
            a minha carteira
          </button>
        )}
        {isUint && isDeadline && (
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => onChange(String(Math.floor(Date.now() / 1000) + 1800))} title="Agora + 30 minutos">
            +30 min
          </button>
        )}
        {isUint && (
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            title="Valor máximo do tipo. Em funções como collect (amountMax) significa 'tudo'. NUNCA uses em approve."
            onClick={() => {
              const bits = Number(/^uint(\d*)$/.exec(param.type)?.[1] || 256);
              onChange(bits === 256 ? maxUint256.toString() : ((1n << BigInt(bits)) - 1n).toString());
            }}
          >
            máx
          </button>
        )}
      </div>
      {isUint && <DecimalsHelper onApply={onChange} />}
    </Field>
  );
}

/** Conversor: "1.5 com 6 decimais" → 1500000. Elimina o erro mais comum (zeros a mais/menos). */
function DecimalsHelper({ onApply }: { onApply: (raw: string) => void }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [decimals, setDecimals] = useState('18');
  const [err, setErr] = useState<string | null>(null);
  if (!open) {
    return (
      <button type="button" className="link-btn" onClick={() => setOpen(true)}>
        ⇄ conversor de decimais
      </button>
    );
  }
  return (
    <div className="decimals">
      <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="quantidade (ex.: 1.5)" />
      <select value={decimals} onChange={(e) => setDecimals(e.target.value)} aria-label="Decimais do token">
        <option value="18">18 dec. (ETH, maioria dos tokens)</option>
        <option value="6">6 dec. (USDC, USDT)</option>
        <option value="8">8 dec. (WBTC)</option>
        <option value="0">0 dec. (IDs, NFTs)</option>
        {['1', '2', '4', '9', '12', '24', '27'].map((d) => <option key={d} value={d}>{d} dec.</option>)}
      </select>
      <button
        type="button"
        className="btn btn-xs btn-primary"
        onClick={() => {
          try {
            onApply(humanToRaw(amount, Number(decimals)));
            setErr(null);
          } catch (e) { setErr((e as Error).message); }
        }}
      >
        aplicar
      </button>
      <button type="button" className="btn btn-xs btn-ghost" onClick={() => setOpen(false)}>fechar</button>
      {err && <div className="field-error">⚠ {err}</div>}
      <div className="field-hint">Dica: lê <code>decimals()</code> no contrato do token para saberes o valor exato.</div>
    </div>
  );
}
