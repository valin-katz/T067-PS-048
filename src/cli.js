import path from 'node:path';
import { loadInputsFromDir, runEngine, writeOutputs } from './engine.js';

function parseArgs(argv) {
  let input = 'sample-data/T067-PS-048-sample-data';
  let output = 'outputs';
  for (let i = 0; i < argv.length; i++) {
    if ((argv[i] === '--input' || argv[i] === '-i') && argv[i + 1]) {
      input = argv[++i];
    } else if ((argv[i] === '--output' || argv[i] === '-o') && argv[i + 1]) {
      output = argv[++i];
    }
  }
  return { input: path.resolve(input), output: path.resolve(output) };
}

const { input, output } = parseArgs(process.argv.slice(2));
const inputs = loadInputsFromDir(input);
const result = runEngine(inputs);
writeOutputs(output, result.outputs);

console.log(`Processed input from: ${input}`);
console.log(`Wrote outputs to:     ${output}`);
for (const [name, rows] of Object.entries(result.outputs)) {
  console.log(`  ${name}: ${rows.length} rows`);
}
console.log(`Rejected returns: ${result.audit.rejectedReturns.length}`);
console.log(`Accepted returns: ${result.audit.acceptedReturns.length}`);
console.log(`Bounced cheques:  ${result.audit.bouncedCheques.length}`);
