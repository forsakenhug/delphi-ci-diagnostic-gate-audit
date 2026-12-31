import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {auditDiagnosticGates as audit} from './audit.mjs';

const doc=(action,defaults)=>({...(defaults?{defaults:{build:defaults}}:{}),pipeline:[{action:'Build',...action}]});
const codes=r=>r.violations.map(v=>v.code);
test('built-in defaults are normal and gate-off',()=>{
  const r=audit(doc({jobs:[{}]}));
  assert.equal(r.buildActions,1);
  assert.equal(r.buildJobs,1);
  assert.equal(r.warningScopes,0);
  assert.equal(r.scopes[1].values.verbosity,'normal');
  assert.deepEqual(r.violations,[]);
});
test('source-shaped action minimal + warning gate propagates into both jobs',()=>{
  const d=doc({verbosity:'minimal',failOnWarning:true,jobs:[{name:'Main',verbosity:'minimal'},{name:'Tests'}]},{verbosity:'normal'});
  const r=audit(d,{requireWarningGate:true});
  assert.equal(r.warningScopes,3);
  assert.deepEqual(codes(r),Array(3).fill('gate-hidden-by-verbosity'));
  assert.equal(r.violations[1].sources.verbosity,'/pipeline/0/jobs/0/verbosity');
  assert.equal(r.violations[2].sources.verbosity,'/pipeline/0/verbosity');
  assert.equal(r.violations[2].sources.failOnWarning,'/pipeline/0/failOnWarning');
});
test('repairing action only leaves job override incompatible',()=>{
  const r=audit(doc({verbosity:'normal',failOnWarning:true,jobs:[{verbosity:'minimal'},{}]}));
  assert.deepEqual(r.violations.map(v=>v.scope),['/pipeline/0/jobs/0']);
});
test('repairing both keeps warnings gated, no violations',()=>{
  const r=audit(doc({verbosity:'normal',failOnWarning:true,jobs:[{verbosity:'normal'},{}]}),{requireWarningGate:true});
  assert.deepEqual(r.violations,[]);
  assert.equal(r.warningScopes,3);
});
test('defaults inherit and action override wins',()=>{
  const r=audit(doc({verbosity:'normal',jobs:[{verbosity:'quiet'}]},{verbosity:'minimal',failOnHint:true}));
  assert.equal(r.violations.length,1);
  assert.equal(r.violations[0].sources.failOnHint,'/defaults/build/failOnHint');
  assert.equal(r.violations[0].scope,'/pipeline/0/jobs/0');
});
test('job opt-out cannot make an already-invalid action valid',()=>{
  const r=audit(doc({verbosity:'minimal',failOnWarning:true,jobs:[{failOnWarning:false}]}));
  assert.deepEqual(r.violations.map(v=>v.scope),['/pipeline/0']);
});
test('a job can enable a gate on inherited quiet output; false parent is respected',()=>{
  const r=audit(doc({verbosity:'quiet',jobs:[{failOnHint:true},{failOnWarning:false}]}));
  assert.deepEqual(r.violations.map(v=>v.scope),['/pipeline/0/jobs/0']);
});
test('both build engines reject quiet and minimal when either gate enabled',()=>{
  for(const engine of ['MSBuild','DCCBuild']) for(const verbosity of ['quiet','minimal']) {
    assert.deepEqual(codes(audit(doc({engine,verbosity,failOnHint:true}))),['gate-hidden-by-verbosity']);
  }
});
test('both engines accept normal, detailed, diagnostic while gate enabled',()=>{
  for(const engine of ['MSBuild','DCCBuild']) for(const verbosity of ['normal','detailed','diagnostic']) {
    assert.deepEqual(audit(doc({engine,verbosity,failOnWarning:true})).violations,[]);
  }
});
test('quiet or minimal without enabled gates is allowed',()=>{
  for(const verbosity of ['quiet','minimal']) assert.deepEqual(audit(doc({verbosity,failOnWarning:false,failOnHint:false})).violations,[]);
});
test('strings, numbers and null are not coerced into booleans',()=>{
  for(const failOnWarning of ['false','true',1,0,null,[]]) {
    assert.deepEqual(codes(audit(doc({failOnWarning}))),['invalid-gate']);
  }
});
test('unknown engine or verbosity and scalar bang suffix are invalid',()=>{
  assert.deepEqual(codes(audit(doc({engine:'Other',verbosity:'tiny'}))),['invalid-engine','invalid-verbosity']);
  assert.deepEqual(codes(audit(doc({'failOnHint!':true}))),['invalid-gate']);
});
test('case-insensitive PowerShell lookup preserves source spelling',()=>{
  const r=audit({DEFAULTS:{BUILD:{FailOnWarning:true}},PIPELINE:[{Action:'BUILD',Verbosity:'MINIMAL',Jobs:[]}]});
  assert.deepEqual(codes(r),['gate-hidden-by-verbosity']);
  assert.equal(r.violations[0].sources.failOnWarning,'/DEFAULTS/BUILD/FailOnWarning');
  assert.equal(r.violations[0].sources.verbosity,'/PIPELINE/0/Verbosity');
});
test('case duplicate or conflicting scalar bang replacement fails instead of guessing',()=>{
  assert.throws(()=>audit(doc({verbosity:'normal',Verbosity:'quiet'})),TypeError);
  assert.throws(()=>audit(doc({verbosity:'normal','verbosity!':'quiet'})),TypeError);
});
test('ignores non-build actions, enumerates multiple builds at their actual locations',()=>{
  const r=audit({pipeline:[{action:'Run',failOnWarning:true,verbosity:'quiet'},
    {action:'Build',failOnHint:true,verbosity:'minimal'},
    {action:'Clean'},
    {action:'build',jobs:[{failOnWarning:true,verbosity:'quiet'}]}]});
  assert.equal(r.pipelineEntries,4);assert.equal(r.buildActions,2);
  assert.deepEqual(r.violations.map(v=>v.scope),['/pipeline/1','/pipeline/3/jobs/0']);
});
test('no build and missing requested gate cannot make example vacuously green',()=>{
  assert.deepEqual(codes(audit({pipeline:[]})),['no-build-actions']);
  assert.deepEqual(codes(audit(doc({}),{requireWarningGate:true})),['no-warning-gate']);
});
test('malformed pipeline or jobs are not reported as success',()=>{
  for(const malformed of [{}, {pipeline:{}},{pipeline:[{}]},{pipeline:[{action:'Build',jobs:{}}]},{defaults:[],pipeline:[]}]) {
    assert.throws(()=>audit(malformed),TypeError);
  }
  assert.throws(()=>audit({pipeline:Array(1)}),TypeError);
});
test('supports null jobs and empty jobs as action-only config',()=>{
  for(const jobs of [null,[]]) {
    const r=audit(doc({jobs,failOnWarning:true,verbosity:'normal'}));
    assert.equal(r.buildJobs,0);
    assert.equal(r.warningScopes,1);
    assert.deepEqual(r.violations,[]);
  }
});
test('CLI exit codes: zero pass, one incompatible/empty gate, two malformed',()=>{
  const base=fileURLToPath(new URL('./validation/',import.meta.url));mkdirSync(base,{recursive:true});
  const dir=mkdtempSync(join(base,'fixture-'));
  const path=join(dir,'sample.json');
  const cli=fileURLToPath(new URL('./cli.mjs',import.meta.url));
  const run=(input,...opts)=> {
    writeFileSync(path,JSON.stringify(input));return spawnSync(process.execPath,[cli,path,...opts],{encoding:'utf8',windowsHide:true});
  };
  const good=run(doc({failOnWarning:true}),'--require-warning-gate');
  assert.equal(good.status,0,good.stderr);assert.equal(JSON.parse(good.stdout).warningScopes,1);
  assert.equal(run(doc({failOnHint:true,verbosity:'minimal'})).status,1);
  assert.equal(run(doc({}),'--require-warning-gate').status,1);
  assert.equal(run({pipeline:'invalid'}).status,2);
});
test('warning gate in defaults alone does not count if all executable jobs disable it',()=>{
  const r=audit(doc({verbosity:'normal',failOnWarning:true,jobs:[{failOnWarning:false},{failOnWarning:false}]}),{requireWarningGate:true});
  assert.equal(r.warningScopes,1);
  assert.equal(r.warningExecutions,0);
  assert.deepEqual(codes(r),['no-warning-gate']);
  assert.equal(audit(doc({failOnWarning:true,jobs:[{}, {failOnWarning:false}]}),{requireWarningGate:true}).warningExecutions,1);
});
