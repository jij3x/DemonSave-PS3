import type { EditorError, ErrorCode } from './generated';

// Commands reject with the same shape on either platform. A real Error also
// retains a local stack when the failure crosses an IPC or worker boundary.
export class BackendError extends Error implements EditorError {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly operation?: string,
  ) {
    super(message);
    this.name = 'BackendError';
  }

  static from(reason: unknown): BackendError {
    if (reason instanceof BackendError) return reason;
    if (reason instanceof DOMException) {
      const denied = reason.name === 'NotAllowedError' || reason.name === 'SecurityError';
      return new BackendError(denied ? 'permissionDenied' : 'io', reason.message);
    }
    if (reason && typeof reason === 'object' && 'message' in reason) {
      const { code, operation, message } = reason as Partial<BackendError>;
      return new BackendError(
        typeof code === 'string' ? code : 'internal',
        String(message),
        operation,
      );
    }
    return new BackendError('internal', String(reason));
  }

  // Structured cloning an Error can discard its custom properties.
  toJSON(): EditorError {
    return { code: this.code, message: this.message };
  }
}

export function backendMethod<Args extends unknown[], T>(run: (...args: Args) => Promise<T>) {
  return async (...args: Args): Promise<T> => {
    try {
      return await run(...args);
    } catch (reason) {
      throw BackendError.from(reason);
    }
  };
}
