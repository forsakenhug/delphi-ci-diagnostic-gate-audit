# Delphi CI Diagnostic Gate Audit

A small dependency-free, read-only check for a Delphi PowerShell CI JSON-file
pipeline. A build warning/hint gate is not useful if its selected verbosity hides
what the gate counts. A schema-only test can still pass in that situation.

This checker walks the four relevant fields (engine, verbosity,
failOnWarning, failOnHint) through the built-in defaults, file defaults, each
Build action and its jobs. It reports each incompatible effective scope and the
JSON location that supplied each value. It does not start PowerShell, MSBuild,
DCCBuild or the pipeline itself.

## Usage

Node.js 20+; tested on Windows Node v24.20.0.

```sh
node cli.mjs path/to/delphi-ci.json
node cli.mjs path/to/annotated-example.json --require-warning-gate
npm test
```

Use `--require-warning-gate` for examples expected to demonstrate this feature.
It rejects a gate turned off in every executable job or a pipeline without a
build. Action-level diagnostics are still checked even if every job overrides
the action, because the resolver validates the action before its jobs.

JSON output has pipeline/build/job counts, warning and hint scopes and execution
counts, effective fields with input-source pointers, and violations. Exit codes:
0 = checked diagnostic contract satisfied; 1 = a violation (including no build);
2 = unreadable or malformed input. API users can import `auditDiagnosticGates`
from `audit.mjs` and pass a parsed document.

### Why the layers matter

```json
{
  "defaults": { "build": { "verbosity": "normal" } },
  "pipeline": [
    {
      "action": "Build",
      "failOnWarning": true,
      "jobs": [{ "name": "Main", "verbosity": "minimal" }]
    }
  ]
}
```

The action is valid; the job inherits the warning gate and overrides the
verbosity. The audit points to the job's `verbosity` and the action's
`failOnWarning`. It never silently flips the gate or edits the config.

## Validated issue

[continuous-delphi/delphi-powershell-ci #32](https://github.com/continuous-delphi/delphi-powershell-ci/issues/32)
was reproduced on Windows using the exact example and the reviewed read-only
resolver definitions from
[8262bea](https://github.com/continuous-delphi/delphi-powershell-ci/commit/8262bea4420e5ba916f46549a7368e6ea522fc04):
the example passes Test-Json against the supplied schema, but
Resolve-DelphiCiConfig rejects the combination of minimal verbosity and a
warning gate. Correcting only the action still fails because its "Main App" job
overrides the verbosity. Correcting both resolves 8 actions and 2 build jobs,
with the warning gate still enabled in the action and both jobs.

The audit matches those controls:

| Example input | Static violations | Exit |
| --- | ---: | ---: |
| Original | 3 (action, both inherited jobs) | 1 |
| Action verbosity corrected only | 1 (Main App job) | 1 |
| Both verbosity values corrected | 0 | 0 |

No real Delphi installation, compilation or diagnostic logging was performed;
this is an independent static audit plus a read-only resolver reproduction.

## Scope and limitations

The four audited properties follow the pinned resolver's scalar override
semantics, case-insensitive names, actual Boolean requirements and allowed
verbosity/engine values. Ambiguous key casing or array replacement on scalar
fields is rejected rather than silently interpreted. Low verbosity
(`quiet` / `minimal`) conflicts with an enabled warning or hint gate for both
engines in that resolver. It does not purport to be a universal MSBuild
or Delphi logging rule; a different resolver or version may define other
semantics.

The check is not a substitute for the project's schema validation or full
runtime resolver regression test. It does not validate unrelated settings,
external project paths, toolchain availability, command-line overrides,
generated CLI-only pipelines, or actual compiler output. JSON input should be
well-formed and free of duplicate keys. The check makes no filesystem changes.

MIT.
