const BUILT_INS = {
  engine: 'MSBuild',
  verbosity: 'normal',
  failonwarning: false,
  failonhint: false,
};
const FIELDS = Object.keys(BUILT_INS);
const VERBOSITY = new Set(['quiet','minimal','normal','detailed','diagnostic']);
const ENGINES = new Set(['msbuild','dccbuild']);
const LOW = new Set(['quiet','minimal']);
const own = (obj,k) => Object.prototype.hasOwnProperty.call(obj,k);
const label = (key) => key === 'failonwarning' ? 'failOnWarning' :
  key === 'failonhint' ? 'failOnHint' : key;
const pointer = value => String(value).replaceAll('~','~0').replaceAll('/','~1');

function fields(obj, location) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new TypeError('expected object at '+(location || '(root)'));
  }
  const result = new Map();
  for (const [key,value] of Object.entries(obj)) {
    const lower = key.toLowerCase();
    if (result.has(lower)) throw new TypeError('case-insensitive duplicate property at '+location+'/'+pointer(key));
    result.set(lower,{key,value});
  }
  return result;
}

function get(map,key) { return map.get(key)?.value; }
function layer(base,map,path) {
  const result = {...base};
  const seen = new Set();
  // Case-insensitive scalar field overrides (the four properties this audit knows).
  // Delphi's merge also supports ! as array replacement. On a scalar field
  // that would be invalid for the diagnostic contract; keep it as an array.
  for (const [raw,{key,value}] of map) {
    const effective = raw.replace(/!+$/u,'');
    if (!FIELDS.includes(effective)) continue;
    if (seen.has(effective)) throw new TypeError('ambiguous override at '+path+'/'+pointer(key));
    seen.add(effective);
    const original = result[effective]?.value;
    const replaced = raw.endsWith('!') ? (Array.isArray(value) ? value : [value]) :
      Array.isArray(original) ? [...original,...(Array.isArray(value) ? value : [value])] : value;
    result[effective]={value:replaced,source:path+'/'+pointer(key)};
  }
  return result;
}

/**
 * Audit only the diagnostic gate/verbosity/engine contract for JSON-file
 * Delphi PowerShell CI pipelines (no CLI overrides, no workflow execution).
 */
export function auditDiagnosticGates(document,{requireWarningGate=false}={}) {
  if (typeof requireWarningGate !== 'boolean') throw new TypeError('requireWarningGate must be boolean');
  const root=fields(document,'');
  let defaults=Object.fromEntries(Object.entries(BUILT_INS).map(([key,value])=>[key,{value,source:'built-in default'}]));
  if (root.has('defaults')) {
    const defaultsPath='/'+pointer(root.get('defaults').key);
    const d=fields(get(root,'defaults'),defaultsPath);
    if (d.has('build')) {
      const loc=defaultsPath+'/'+pointer(d.get('build').key);
      defaults=layer(defaults,fields(get(d,'build'),loc),loc);
    }
  }
  const pipeline=get(root,'pipeline');
  if (!Array.isArray(pipeline)) throw new TypeError('pipeline must be an array (file audit; no CLI pipeline)');
  const ppath='/'+pointer(root.get('pipeline').key);
  const violations=[], scopes=[];
  let buildActions=0, buildJobs=0, warningScopes=0, hintScopes=0;
  let warningExecutions=0, hintExecutions=0;

  function inspect(config,scope,kind,execution) {
    const values=Object.fromEntries(FIELDS.map(k=>[label(k),config[k].value]));
    const sources=Object.fromEntries(FIELDS.map(k=>[label(k),config[k].source]));
    const {engine,verbosity,failOnWarning,failOnHint}=values;
    const warning=failOnWarning===true;
    const hint=failOnHint===true;
    if (warning) warningScopes++;
    if (hint) hintScopes++;
    if (warning && execution) warningExecutions++;
    if (hint && execution) hintExecutions++;
    scopes.push({scope,kind,execution,values,sources});
    const add=(code,field)=>violations.push({code,scope,field,sources,values});
    if (typeof engine !== 'string' || !ENGINES.has(engine.toLowerCase())) add('invalid-engine','engine');
    if (typeof verbosity !== 'string' || !VERBOSITY.has(verbosity.toLowerCase())) add('invalid-verbosity','verbosity');
    if (typeof failOnWarning !== 'boolean') add('invalid-gate','failOnWarning');
    if (typeof failOnHint !== 'boolean') add('invalid-gate','failOnHint');
    if ((warning || hint) && typeof verbosity === 'string' && LOW.has(verbosity.toLowerCase())) {
      add('gate-hidden-by-verbosity','verbosity');
    }
  }

  for (let i=0; i<pipeline.length; i++) {
    const location=ppath+'/'+i;
    if (!own(pipeline,i)) throw new TypeError('sparse pipeline array');
    const entry=fields(pipeline[i],location);
    const action=get(entry,'action');
    if (typeof action !== 'string' || !action.trim()) throw new TypeError('missing action at '+location);
    if (action.toLowerCase() !== 'build') continue;
    buildActions++;
    const effective=layer(defaults,entry,location);
    const jobs=get(entry,'jobs');
    if (jobs!==null && jobs!==undefined && !Array.isArray(jobs)) throw new TypeError('expected jobs array at '+location);
    inspect(effective,location,'action',!jobs?.length);
    if (jobs===null || jobs===undefined) continue;
    for (let j=0; j<jobs.length; j++) {
      if (!own(jobs,j)) throw new TypeError('sparse jobs array');
      const jp=location+'/'+pointer(entry.get('jobs').key)+'/'+j;
      buildJobs++;
      inspect(layer(effective,fields(jobs[j],jp),jp),jp,'job',true);
    }
  }
  if (!buildActions) violations.push({code:'no-build-actions',scope:ppath});
  if (requireWarningGate && warningExecutions===0) violations.push({code:'no-warning-gate',scope:ppath});
  return {pipelineEntries:pipeline.length,buildActions,buildJobs,warningScopes,hintScopes,warningExecutions,hintExecutions,violations,scopes};
}
