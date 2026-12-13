import { BackendError } from '../backend/errors';
import init from '../../target/wasm32-unknown-unknown/release/demonsave_wasm.wasm?init';

interface EditorExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  input(size: number): number;
  execute(jsonSize: number): number;
  output(): number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Mirrors crates/demonsave-wasm. Each call owns the buffer until the next one.
// Either Rust call can grow memory, so obtain a fresh view after each call.
export async function loadEditor() {
  const wasm = (await init()).exports as EditorExports;
  function bytes(command: object, payload?: Uint8Array) {
    const header = encoder.encode(JSON.stringify(command));
    const size = header.length + (payload?.length ?? 0);
    const start = wasm.input(size);
    const input = new Uint8Array(wasm.memory.buffer, start, size);
    input.set(header);
    if (payload) input.set(payload, header.length);
    const length = wasm.execute(header.length);
    const result = new Uint8Array(wasm.memory.buffer, wasm.output(), Math.abs(length));
    if (length < 0) throw BackendError.from(JSON.parse(decoder.decode(result)));
    return result;
  }
  function json<T>(command: object, payload?: Uint8Array): T {
    return JSON.parse(decoder.decode(bytes(command, payload)));
  }
  return { bytes, json };
}
export type Editor = Awaited<ReturnType<typeof loadEditor>>;
