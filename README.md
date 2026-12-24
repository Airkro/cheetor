# cheetor

Build interactive command line tools.

[![npm][npm-badge]][npm-url]
[![github][github-badge]][github-url]
![node][node-badge]

[npm-url]: https://www.npmjs.com/package/cheetor
[npm-badge]: https://img.shields.io/npm/v/cheetor.svg?style=flat-square&logo=npm
[github-url]: https://github.com/airkro/cheetor
[github-badge]: https://img.shields.io/npm/l/cheetor.svg?style=flat-square&colorB=blue&logo=github
[node-badge]: https://img.shields.io/node/v/cheetor.svg?style=flat-square&colorB=green&logo=node.js

## Installation

```bash
npm install cheetor --save
```

## Exports

| Export              | Kind  | Description                                                   |
| ------------------- | ----- | ------------------------------------------------------------- |
| `Cheetor`           | class | CLI builder entry point.                                      |
| `Cli`               | type  | Commander `Command` type passed to `config()` callbacks.      |
| `Parsed`            | type  | `{ name, args, options }` result returned by `setup()`.       |
| `Pkg`               | type  | Parsed `package.json` fields accepted by the constructor.     |
| `SetupOptions`      | type  | `setup()` options; currently `{ argv?: readonly string[] }`.  |
| `Action`            | type  | Handler signature accepted by module and builder actions.     |
| `Module`            | type  | Command module object accepted by `command()` and loaders.    |
| `OptionSpec`        | type  | Readonly `[name, description, config?]` option tuple.         |
| `OptionConfig`      | type  | Option configuration object; only `{ default }` is supported. |
| `SubcommandBuilder` | type  | Fluent authoring surface passed to builder callbacks.         |
| `Bin`               | type  | Accepted `pkg.bin` shapes (string, record, or `undefined`).   |

## Usage

```mjs
import { readFileSync } from 'node:fs';
import { Cheetor } from 'cheetor';

const pkg = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
);

new Cheetor(pkg).setup();
```

## Commands

`command()` registers a top-level command. `cheetor` builds on
[`commander`](https://github.com/tj/commander.js), which matches a real command
tree, so subcommands nest directly with no folding. Declare the tree with a
builder callback (yargs-style): `command()` always returns the `Cheetor`
instance, and each level receives its own node to configure.

```mjs
new Cheetor(pkg, new URL('./', import.meta.url))
  .command('deploy', 'Deploy things', (deploy) => {
    deploy.option('-e, --env <env>', 'Target environment');

    deploy.command('rollout <name>', 'Rollout a service', (rollout) => {
      rollout.option('-f, --fast', 'Fast rollout').action((name, options) => {
        console.log(`env=${options.env} name=${name} fast=${options.fast}`);
      });
    });
  })
  .setup();
```

```bash
$ mycli deploy rollout api --env prod --fast
env=prod name=api fast=true
```

A parent's option can be passed after a subcommand token (note `--env prod`
above) and is read through Commander's merged option view.

### Metadata and help

`new Cheetor(pkg)` expects a plain parsed `package.json` object (strings/paths, arrays, and other
non-plain values throw) and reads `name`, `version`, `bin`, `homepage`, and `repository` from it.
Invalid metadata types throw a `TypeError` prefixed with `cheetor:`. An optional package `name`
must not be empty or whitespace-only. A `bin`
string must be non-empty and have no leading/trailing whitespace, and a `bin` record must contain
at least one entry with non-empty names and values; bin names must not contain whitespace, and
values must not have leading/trailing whitespace. A single-entry record names the CLI after its
key, while a multi-entry record falls back to the package name. A GitHub `repository` (string or `{ url }`) is normalized to
`https://github.com/owner/repo`, accepting `https://github.com/...`, `http://github.com/...`,
`git+https://github.com/...`, `git://github.com/...`, `ssh://git@github.com/...`,
`git@github.com:...`, and `github:owner/repo` forms. Host matching is case-insensitive,
surrounding whitespace is ignored, and other hosts or malformed values produce no repository link.

The `homepage`, `repository`, `root`, `site`, and `version` properties are read-only. Use
`website()` before `setup()` to set `site`; assigning metadata directly is rejected by TypeScript
and at runtime.

When `version` is set, `-h` starts with a `name/version` header. Help footers show `Website` from
`homepage` or `website()`, and `Repository` from `repository`; a website that resolves to the same
location as the repository is omitted.

Running a node that only has children (no action) prints them:

```bash
$ mycli deploy
Available subcommands: rollout
```

That same parent's `-h` lists its subcommands under a `Commands:` section.
A leaf command without an action prints its own help instead of exiting silently.

### Nodes

Every node inside a builder callback exposes:

- `command(name, description?, builder?)` — add a child. `name` may carry positionals, e.g. `rollout <name>` or `rm [file]`. Duplicate sibling names throw.
- `option(name, description, config?)` — add an option, declared on this node only. `name` must start with `-` and define at most two flags, including at most one short flag, separated by comma, pipe, or space; value placeholders are separate tokens (e.g. `-f, --fast`, `--level <level>`). Descendants reach an ancestor's option through Commander's option
  inheritance (`optsWithGlobals()`): an explicitly passed value applies where it
  is read, while a flag that is not set resolves to the shallowest ancestor that
  declares a default.
- `action(fn)` — set the handler, called as `fn(...positionals, options)`.
- `alias(name)` — an alternate name that routes to this command. Command names and aliases must
  not start with `-`.
- `description(text)` — set or change the description.

`config` is `{ default }` — it sets the option's default value. Other keys throw.

Invalid arguments (wrong types, malformed flags, unsupported config keys, yargs-style module
fields) fail fast with a `TypeError` whose message starts with `cheetor:`.

## Command modules

A command can also be registered from a module object, or loaded from a file path.

```ts
type Module = {
  command: string;
  describe?: string;
  options?: Array<
    [name: string, description: string, config?: { default?: unknown }]
  >;
  action?: Action;
};
```

| Method               | Behaviour                                                                             |
| -------------------- | ------------------------------------------------------------------------------------- |
| `command(module)`    | Register a `Module` object passed inline; it must define a string `command`.          |
| `commandFrom(path)`  | Import the module at `path` and register it. Throws if missing.                       |
| `commandSafe(path)`  | Like `commandFrom`, but silently skips the command when the module cannot be found.   |
| `commandSmart(func)` | Register whatever `func()` returns (may be async); no-op when it returns `undefined`. |

`path` is resolved against the second constructor argument (`root`), which **must be a `file:`
directory URL** for relative paths. Use `new URL('./', import.meta.url)` — not a bare
`import.meta.url` (that is the entry _file_, so a `./` path would resolve beneath it and fail).
Absolute local paths are accepted as well. Invalid roots fail fast with
`cheetor: root must be a directory URL, e.g. new URL("./", import.meta.url)`.

Inline `command(module)` accepts module objects only; arrays, functions, modules without a string
`command`, and extra description/builder arguments fail fast. Loaded modules may use named
exports or a default-exported module object; imported namespaces may also
carry Node's runtime `default` export alongside named command fields.
`commandFrom()` throws when the module exports no command, while `commandSafe()`
skips it. Invalid loaded module shapes report the module path in the error.
`commandSmart()` skips `undefined`, but rejects a returned module without a
string `command`. Inline module objects are limited to `command`, `describe`,
`options`, and `action`; unknown fields throw.

All loaders are resolved in parallel during `setup()` (preserving registration order), and
duplicate top-level command names are rejected once every loader has resolved.

```mjs
new Cheetor(pkg, new URL('./', import.meta.url))
  .command({
    command: 'build',
    describe: 'Build the project',
    action: () => {}
  })
  .commandFrom('./commands/serve.mjs')
  .commandSafe('./commands/optional.mjs')
  .commandSmart(() =>
    process.env.SECRET
      ? { command: 'secret', describe: 'Secret command', action: () => {} }
      : undefined
  )
  .setup();
```

## Setup

`setup()` finalizes registration and parses `process.argv`. Pass an action to run instead of the
default parse result. Both forms accept an optional `{ argv }` setup option to parse an explicit
argv array instead of `process.argv` (useful for tests and embeddings). `argv` must contain at
least two strings: the node/executable entry and the script entry.

```mjs
await new Cheetor(pkg, new URL('./', import.meta.url)).setup((parsed) => {
  console.log(parsed);
});
```

```mjs
const parsed = await new Cheetor(pkg).setup({
  argv: ['node', 'mycli', 'echo', 'hi']
});
const result = await new Cheetor(pkg).setup((value) => value.args[0], {
  argv: ['node', 'mycli', 'echo', 'hi']
});
```

`parsed` has the shape `{ name: string; args: string[]; options: Record<string, unknown> }`, where
`name` is the matched command's canonical name, `args` are its positional arguments, and `options`
are the command's own options merged with its ancestors'.

`setup()` parses once and caches the result: later calls return the same `parsed` without
re-parsing. The effective `argv` (explicit `{ argv }` or `process.argv`) is fixed on the first
parse; later calls may omit `argv` or repeat the same value, but a different `argv` throws.
If you pass an action, it runs on every `setup()` call with that cached `parsed`.
Whether a leaf command without an action prints its help is decided by the first `setup()` call
(an action callback silences it). Commands, `config()`, and `website()` must be registered before
`setup()`; calling them afterwards throws. `config()` runs its callback immediately and requires it
to return the same Commander instance; a configured help option is preserved. Commands added
directly through Commander inherit the root help option label unless configured in the callback.
`config()` is an
escape hatch for Commander-specific setup: commands added directly through Commander participate in
top-level name/alias conflict checks and `Parsed` tracking (through Commander's `preAction` hook),
but their options and actions are not validated by cheetor; prefer `command()`/`command*()` for full
validation. A failure during validation before commands are built (for example a loader, module, or
conflict error) resets setup state so the instance can be configured or retried; once building
starts, failures (including build, help decoration, or parse-time errors) remain cached and the
instance stays locked.

The `Cli` type exported from `cheetor` is Commander's `Command` class, for typing the value passed
to `config()`.

## Errors and lifecycle

- Invalid arguments and package metadata fail fast with a `TypeError` whose message starts with
  `cheetor:`. This includes wrong types, malformed or duplicate option flags (including duplicates
  within one option spec), reserved built-in flags (`-h`/`--help`, plus `-v`/`--version` when a
  version is set), conflicting aliases (nested or top-level), alias whitespace, command/alias
  names starting with `-`, unsupported config
  keys, unknown module fields, missing module `command` strings, empty loader paths, duplicate or
  empty command/alias names, empty or invalid `bin` shapes, invalid `repository` shapes, and
  non-plain package objects.
  Wrapped loader and `commandSmart()` errors keep the original error as `cause`: module import
  failures (`commandFrom()`/`commandSafe()`) report `command module "<path>" failed to load` and
  `commandSmart()` factory failures report `commandSmart() factory failed` as plain `Error`s,
  while invalid loaded module shapes report `command module "<path>" is invalid` and invalid
  `commandSmart()` modules report `commandSmart() module is invalid` as `TypeError`s.
- `middleware()` was removed and throws a plain `Error` with migration guidance; use Commander hooks
  through `config()`.
- `command*()`, `config()`, and `website()` must run before `setup()`; calling them afterwards throws
  `cheetor: setup() has already been called; ...`. `setup()` rejects invalid action arguments and
  setup options (which must be an object supporting only `argv`, an array of at least two
  strings), rejects a different `argv` after parsing has started, and `config()` callbacks must
  return the same Commander instance.
- Relative `commandFrom()` and `commandSafe()` paths require a `file:` directory URL `root`; an
  invalid root throws `cheetor: root must be a directory URL, e.g. new URL("./", import.meta.url)`.
- `homepage`, `repository`, `root`, `site`, and `version` are read-only. Set the website with
  `website()` before `setup()` instead of assigning metadata directly.

## Migrating from yargs

- `middleware()` is removed; use Commander hooks through `config()`, e.g.
  `config((cli) => cli.hook('preAction', ...))`. Calling `middleware()` throws with this guidance.
- `config()` receives a Commander `Command`; yargs-only chaining APIs are not available.
- Command modules use `options` / `action`; yargs `builder` / `handler` fields and non-string
  `command` values are rejected. Option config only supports `{ default }`; other keys throw.
- Validation is fail-fast: wrong types, malformed option flags (must start with `-`), unsupported
  config keys, and duplicate command names throw a `TypeError` prefixed with `cheetor:`. Register
  commands and call `config()` before `setup()`; mutating afterwards throws.
- `Parsed` is `{ name, args, options }` instead of the yargs argv object.
- Help follows Commander: `-h` includes the version header and footer on every command, the built-in
  `help [command]` appears in the commands list, and invoking a program that has subcommands without
  arguments prints the full help and exits with status 1. A leaf command without an action prints
  its own help (unless the first `setup()` call passed an action callback).
- Node.js `>= 22.12.0` is required, matching Commander.
