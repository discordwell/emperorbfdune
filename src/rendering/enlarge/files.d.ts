/** esbuild puts these files into the program as they are (esbuild.config.js). */
declare module '*.wasm' { const bytes: Uint8Array<ArrayBuffer>; export default bytes; }
declare module '*.net' { const bytes: Uint8Array<ArrayBuffer>; export default bytes; }
