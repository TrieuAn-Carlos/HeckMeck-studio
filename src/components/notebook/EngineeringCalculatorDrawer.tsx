import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, X } from 'lucide-react';
import { StudioSelect } from '../ui/StudioSelect';

type MathInstance = {
  evaluate: (expr: string) => unknown;
  format: (val: unknown, opts?: { precision?: number }) => string;
  det: (m: unknown) => unknown;
  inv: (m: unknown) => unknown;
  multiply: (a: unknown, b: unknown) => unknown;
  add: (a: unknown, b: unknown) => unknown;
  dot: (a: unknown, b: unknown) => unknown;
};

let mathLoader: Promise<MathInstance> | null = null;

function loadMathEngine(): Promise<MathInstance> {
  if (!mathLoader) {
    mathLoader = import('mathjs').then((mod) => mod.create(mod.all, {}) as unknown as MathInstance);
  }
  return mathLoader;
}

interface EngineeringCalculatorDrawerProps {
  open: boolean;
  onClose: () => void;
  onInsertSnippet: (markdownSnippet: string) => void;
}

export const EngineeringCalculatorDrawer: React.FC<EngineeringCalculatorDrawerProps> = ({
  open,
  onClose,
  onInsertSnippet,
}) => {
  const [tab, setTab] = useState<'expr' | 'prob' | 'linear'>('expr');
  const [mathEngine, setMathEngine] = useState<MathInstance | null>(null);
  const [engineLoading, setEngineLoading] = useState(false);

  // Dynamically load mathjs ONLY when the Calculator drawer is actually opened
  useEffect(() => {
    if (!open || mathEngine) return;
    let alive = true;
    setEngineLoading(true);
    loadMathEngine()
      .then((inst) => {
        if (alive) setMathEngine(inst);
      })
      .finally(() => {
        if (alive) setEngineLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, mathEngine]);

  // Tab 1: General Expression Evaluator
  const [expr, setExpr] = useState('(4 / 6)^3');
  const exprResult = useMemo(() => {
    if (!expr.trim()) return { ok: true, value: '' };
    if (!mathEngine) return { ok: true, value: engineLoading ? 'Loading math engine…' : '—' };
    try {
      const res = mathEngine.evaluate(expr);
      const formatted = typeof res === 'number' ? mathEngine.format(res, { precision: 8 }) : String(res);
      return { ok: true, value: formatted };
    } catch (err) {
      return { ok: false, value: err instanceof Error ? err.message : 'Invalid expression' };
    }
  }, [expr, mathEngine, engineLoading]);

  // Tab 2: Heckmeck Dice & Bust Probability (zero external dependency — instant)
  const [usedFaces, setUsedFaces] = useState(3);
  const [remainingDice, setRemainingDice] = useState(4);
  const probStats = useMemo(() => {
    const k = Math.max(0, Math.min(6, usedFaces));
    const n = Math.max(1, Math.min(8, remainingDice));
    const bustProb = Math.pow(k / 6, n);
    const surviveProb = 1 - bustProb;
    const atLeastOneWorm = 1 - Math.pow(5 / 6, n);
    const expectedSingleDie = 20 / 6;
    return {
      bustPct: (bustProb * 100).toFixed(2),
      survivePct: (surviveProb * 100).toFixed(2),
      wormPct: (atLeastOneWorm * 100).toFixed(2),
      expectedRollSum: (n * expectedSingleDie).toFixed(2),
    };
  }, [usedFaces, remainingDice]);

  // Tab 3: General Vector & Matrix Arithmetic
  const [matA, setMatA] = useState('[[1, 2], [3, 4]]');
  const [matB, setMatB] = useState('[[2, 0], [1, 2]]');
  const [matOp, setMatOp] = useState<'multiply' | 'add' | 'det' | 'inv' | 'dot'>('multiply');

  const linearResult = useMemo(() => {
    if (!mathEngine) return { ok: true, value: engineLoading ? 'Loading math engine…' : '—' };
    try {
      const a = mathEngine.evaluate(matA);
      if (matOp === 'det') {
        return { ok: true, value: String(mathEngine.format(mathEngine.det(a), { precision: 6 })) };
      }
      if (matOp === 'inv') {
        return { ok: true, value: mathEngine.format(mathEngine.inv(a), { precision: 4 }) };
      }
      const b = mathEngine.evaluate(matB);
      if (matOp === 'multiply') {
        return { ok: true, value: mathEngine.format(mathEngine.multiply(a, b), { precision: 5 }) };
      }
      if (matOp === 'add') {
        return { ok: true, value: mathEngine.format(mathEngine.add(a, b), { precision: 5 }) };
      }
      return { ok: true, value: String(mathEngine.format(mathEngine.dot(a, b), { precision: 6 })) };
    } catch (err) {
      return { ok: false, value: err instanceof Error ? err.message : 'Check matrix/vector syntax' };
    }
  }, [matA, matB, matOp, mathEngine, engineLoading]);

  if (!open) return null;

  return (
    <aside className="studio-drawer-right-in w-[310px] shrink-0 border-l border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex flex-col">
      <div className="h-12 px-3.5 border-b border-[#DFE1DC] dark:border-[#252A34] flex items-center justify-between">
        <span className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
          Calculator
        </span>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] cursor-pointer"
          aria-label="Close calculator"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex border-b border-[#DFE1DC] dark:border-[#252A34] px-2 pt-1.5 gap-1">
        {(
          [
            { id: 'expr', label: 'Expression' },
            { id: 'prob', label: 'Heckmeck Prob.' },
            { id: 'linear', label: 'Matrix / Vec' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`flex-1 pb-2 text-[11px] font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              tab === t.id
                ? 'border-blue-500 text-[#14171C] dark:text-[#ECEFF4]'
                : 'border-transparent text-[#5B6370] dark:text-[#8E98A8]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs">
        {tab === 'expr' && (
          <div className="space-y-3">
            <div>
              <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">
                Formula (mathjs syntax)
              </label>
              <textarea
                rows={3}
                value={expr}
                onChange={(e) => setExpr(e.target.value)}
                placeholder="combinations(8, 3) * (1/6)^3"
                className="w-full px-2.5 py-2 font-mono text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="p-3 rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]">
              <div className="text-[10px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Result</div>
              <div
                className={`font-mono text-sm tabular-nums break-all ${
                  exprResult.ok ? 'text-[#14171C] dark:text-[#ECEFF4]' : 'text-red-500 text-xs'
                }`}
              >
                {exprResult.value || '—'}
              </div>
            </div>

            {mathEngine && exprResult.ok && exprResult.value && (
              <button
                type="button"
                onClick={() => onInsertSnippet(`\n\`${expr.trim()} = ${exprResult.value}\`\n`)}
                className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                Insert into Page
              </button>
            )}
          </div>
        )}

        {tab === 'prob' && (
          <div className="space-y-4">
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-[#5B6370] dark:text-[#8E98A8]">Already-used faces (k)</span>
                <span className="font-mono tabular-nums font-medium">{usedFaces} / 6</span>
              </div>
              <input
                type="range"
                min={0}
                max={5}
                value={usedFaces}
                onChange={(e) => setUsedFaces(Number(e.target.value))}
                className="w-full accent-blue-600 cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-[#5B6370] dark:text-[#8E98A8]">Remaining dice (n)</span>
                <span className="font-mono tabular-nums font-medium">{remainingDice}</span>
              </div>
              <input
                type="range"
                min={1}
                max={8}
                value={remainingDice}
                onChange={(e) => setRemainingDice(Number(e.target.value))}
                className="w-full accent-blue-600 cursor-pointer"
              />
            </div>

            <div className="divide-y divide-[#DFE1DC] dark:divide-[#252A34] border border-[#DFE1DC] dark:border-[#252A34] rounded-md">
              <div className="flex items-center justify-between px-3 py-2">
                <span className="text-[#5B6370] dark:text-[#8E98A8]">Bust risk (k/6)^n</span>
                <span className="font-mono tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                  {probStats.bustPct}%
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2">
                <span className="text-[#5B6370] dark:text-[#8E98A8]">Safe continuation</span>
                <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                  {probStats.survivePct}%
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2">
                <span className="text-[#5B6370] dark:text-[#8E98A8]">At least 1 Worm</span>
                <span className="font-mono tabular-nums">{probStats.wormPct}%</span>
              </div>
              <div className="flex items-center justify-between px-3 py-2">
                <span className="text-[#5B6370] dark:text-[#8E98A8]">E[sum of n dice]</span>
                <span className="font-mono tabular-nums">{probStats.expectedRollSum}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                onInsertSnippet(
                  `\n$$P(\\text{bust} \\mid k=${usedFaces}, n=${remainingDice}) = \\left(\\frac{${usedFaces}}{6}\\right)^{${remainingDice}} \\approx ${probStats.bustPct}\\%$$\n`
                )
              }
              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              Insert LaTeX Formula
            </button>
          </div>
        )}

        {tab === 'linear' && (
          <div className="space-y-3">
            <div>
              <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">
                Operation
              </label>
              <StudioSelect<typeof matOp>
                value={matOp}
                onChange={(val) => setMatOp(val)}
                size="sm"
                ariaLabel="Matrix or vector operation"
                options={[
                  { value: 'multiply', label: 'A × B (Matrix / Scalar)' },
                  { value: 'add', label: 'A + B' },
                  { value: 'dot', label: 'dot(A, B) (Vectors)' },
                  { value: 'det', label: 'det(A)' },
                  { value: 'inv', label: 'inv(A)' },
                ]}
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">A</label>
              <input
                type="text"
                value={matA}
                onChange={(e) => setMatA(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]"
              />
            </div>

            {matOp !== 'det' && matOp !== 'inv' && (
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">B</label>
                <input
                  type="text"
                  value={matB}
                  onChange={(e) => setMatB(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]"
                />
              </div>
            )}

            <div className="p-3 rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]">
              <div className="text-[10px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Output</div>
              <div
                className={`font-mono text-xs tabular-nums break-all ${
                  linearResult.ok ? 'text-[#14171C] dark:text-[#ECEFF4]' : 'text-red-500'
                }`}
              >
                {linearResult.value}
              </div>
            </div>

            {mathEngine && linearResult.ok && (
              <button
                type="button"
                onClick={() =>
                  onInsertSnippet(
                    `\n\`\`\`text\n${matOp}(A${matOp !== 'det' && matOp !== 'inv' ? ', B' : ''}) = ${linearResult.value}\n\`\`\`\n`
                  )
                }
                className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                Insert Result
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
