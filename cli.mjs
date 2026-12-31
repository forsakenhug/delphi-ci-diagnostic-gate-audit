import { readFileSync } from 'node:fs';
import { auditDiagnosticGates } from './audit.mjs';

function main(args) {
  if (args.length===1 && ['-h','--help'].includes(args[0])) {
    console.log('Usage: node cli.mjs ci.json [--require-warning-gate]');
    return 0;
  }
  if (!args[0] || args[0].startsWith('--') || args.length>2 ||
      (args.length===2 && args[1]!=='--require-warning-gate')) throw new Error('expected ci.json [--require-warning-gate]');
  const doc=JSON.parse(readFileSync(args[0],'utf8').replace(/^\uFEFF/u,''));
  const result=auditDiagnosticGates(doc,{requireWarningGate:args.length===2});
  console.log(JSON.stringify(result,null,2));
  return result.violations.length ? 1 : 0;
}
try { process.exitCode=main(process.argv.slice(2)); }
catch(error) { console.error(error.message);process.exitCode=2; }
