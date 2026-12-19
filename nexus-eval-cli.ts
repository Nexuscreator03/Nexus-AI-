import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { NEXUS_EVAL_SUITE, aggregateEvalResults, EvalRunSummary } from './nexus-engine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BASE_URL = process.env.EVAL_BASE_URL || 'http://localhost:3000';
const VERSION_LABEL = process.argv[2] || 'baseline';
const HISTORY_PATH = path.resolve(__dirname, '.nexus-eval-history.json');

async function run() {
  console.log(`\n[NEXUS EVAL] Running ${NEXUS_EVAL_SUITE.length} real tests (${VERSION_LABEL}) against ${BASE_URL}...\n`);

  const results: EvalRunSummary['results'] = [];
  for (const test of NEXUS_EVAL_SUITE) {
    const t0 = Date.now();
    try {
      const resp = await fetch(`${BASE_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: test.prompt }],
          useSearch: false,
          systemPersona: 'concise',
        }),
      });
      const data: any = await resp.json();
      const latencyMs = Date.now() - t0;
      const answer = String(data?.text || '').trim();
      const passed = resp.ok && test.check(answer);
      const model = String(data?.model || 'unknown');
      const level = (data?.intelligence?.level || test.level) as 1 | 2 | 3 | 4;
      results.push({
        id: test.id,
        category: test.category,
        level,
        model,
        passed,
        latencyMs,
        expectedSummary: test.expectedSummary,
        sampleAnswer: answer.replace(/\s+/g, ' ').slice(0, 140),
      });
      console.log(
        `${passed ? 'PASS' : 'FAIL'} [${test.category}] L${level} (${model}, ${latencyMs}ms) -> "${answer
          .replace(/\s+/g, ' ')
          .slice(0, 90)}"`
      );
    } catch (err: any) {
      const latencyMs = Date.now() - t0;
      results.push({
        id: test.id,
        category: test.category,
        level: test.level,
        model: 'error',
        passed: false,
        latencyMs,
        expectedSummary: test.expectedSummary,
        sampleAnswer: String(err?.message || err).slice(0, 120),
      });
      console.log(`ERR  [${test.category}] (${latencyMs}ms) -> ${String(err?.message || err).slice(0, 90)}`);
    }
  }

  const summary = aggregateEvalResults(VERSION_LABEL, results);
  console.log('\n========================================');
  console.log(
    `RESULT (${summary.version}): ${summary.overallPassed}/${summary.overallTotal} (${summary.overallAccuracyPct}%) | Avg latency: ${summary.avgLatencyMs}ms`
  );
  console.log('========================================\n');

  let history: EvalRunSummary[] = [];
  try {
    if (fs.existsSync(HISTORY_PATH)) {
      history = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf-8'));
      if (!Array.isArray(history)) history = [];
    }
  } catch {
    history = [];
  }
  history.push(summary);
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(history.slice(-20), null, 2));
  console.log(`Saved run to ${path.basename(HISTORY_PATH)}`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
