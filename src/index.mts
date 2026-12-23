/*
Public authoring types: exported so consumers can annotate reusable command
objects, option lists, `setup()` handlers, and the `pkg` passed to `Cheetor`.
*/
export type {
  Module,
  OptionConfig,
  OptionSpec,
  SubcommandBuilder,
} from './command-builder.mts';
export type { Cli, Parsed, Pkg } from './cheetor.mts';
export type { Bin } from './metadata.mts';
export { Cheetor } from './cheetor.mts';
