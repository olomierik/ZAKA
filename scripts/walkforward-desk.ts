// Walk-forward the multi-market desk on its deterministic replay.
//   bun scripts/walkforward-desk.ts [--steps 80] [--split 0.6]
import { runWalkForward } from '../src/core/walkforward'

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? Number(process.argv[i + 1]) || fallback : fallback
}
const steps = arg('--steps', 80)
const split = arg('--split', 0.6)
const run = runWalkForward('all', steps, split)
const show = (label: string, m: typeof run.train) => {
  console.log(`${label}: ${m.trades} trades  Sharpe ${m.sharpe.toFixed(2)}  Sortino ${m.sortino.toFixed(2)}  PF ${m.factor.toFixed(2)}  expectancy ${m.expectancy.toFixed(2)}  max DD ${m.drawdown.toFixed(1)}%  vs luck ${m.luckDelta.toFixed(2)}`)
}
console.log(`Walk-forward ${steps} steps, train ${(split * 100).toFixed(0)}% then out of sample.`)
show('train', run.train)
show('test ', run.test)
if (!(run.test.expectancy > 0 && run.test.luckDelta > 0)) console.log('Out of sample does not beat Sense Luck after costs. Live stays locked.')
else console.log('Out of sample beat Sense Luck on this replay. The live proof gate still needs 300 trades.')
