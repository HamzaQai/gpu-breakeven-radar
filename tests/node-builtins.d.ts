declare module 'node:fs' {
  export interface Dirent {
    name: string;
    isDirectory(): boolean;
    isFile(): boolean;
  }
  export interface BinaryBuffer extends Uint8Array {
    subarray(start?: number, end?: number): BinaryBuffer;
    toString(encoding?: 'ascii' | 'utf-8' | 'hex'): string;
    readUInt32BE(offset?: number): number;
  }
  export function existsSync(p: string): boolean;
  export function readFileSync(p: string, enc: 'utf-8'): string;
  export function readFileSync(p: string): BinaryBuffer;
  export function readdirSync(p: string, opts: { withFileTypes: true }): Dirent[];
  export function statSync(p: string): { size: number; mtimeMs: number };
  const fsDefault: {
    existsSync: typeof existsSync;
    readFileSync: typeof readFileSync;
    readdirSync: typeof readdirSync;
    statSync: typeof statSync;
  };
  export default fsDefault;
}

declare module 'node:path' {
  export const sep: string;
  export function dirname(p: string): string;
  export function join(...parts: string[]): string;
  export function relative(from: string, to: string): string;
  export function resolve(...parts: string[]): string;
  const pathDefault: {
    sep: string;
    dirname: typeof dirname;
    join: typeof join;
    relative: typeof relative;
    resolve: typeof resolve;
  };
  export default pathDefault;
}

declare module 'node:child_process' {
  export function execSync(cmd: string, opts?: { cwd?: string; stdio?: 'pipe' | 'inherit' | 'ignore' }): unknown;
}

declare module 'node:url' {
  export function fileURLToPath(u: string | URL): string;
}
