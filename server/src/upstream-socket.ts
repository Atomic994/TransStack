import type { UpstreamSocketMessage } from "./common.ts";

export class UpstreamSocketError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

export class SocketMessageQueue {
  private readonly messages: UpstreamSocketMessage[] = [];
  private waiting?: {
    resolve: (message: UpstreamSocketMessage) => void;
    reject: (error: Error) => void;
    cleanup: () => void;
  };
  private failure?: Error;

  push(message: UpstreamSocketMessage) {
    if (this.waiting) {
      const { resolve, cleanup } = this.waiting;
      this.waiting = undefined;
      cleanup();
      resolve(message);
      return;
    }
    this.messages.push(message);
  }

  fail(error: Error) {
    this.failure = error;
    if (this.waiting) {
      const { reject, cleanup } = this.waiting;
      this.waiting = undefined;
      cleanup();
      reject(error);
    }
  }

  next(signal: AbortSignal): Promise<UpstreamSocketMessage> {
    const queued = this.messages.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    if (this.failure) return Promise.reject(this.failure);
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const abort = () => {
        if (this.waiting?.resolve !== resolve) return;
        const { cleanup } = this.waiting;
        this.waiting = undefined;
        cleanup();
        reject(signal.reason);
      };
      const cleanup = () => signal.removeEventListener("abort", abort);
      this.waiting = { resolve, reject, cleanup };
      signal.addEventListener("abort", abort, { once: true });
    });
  }
}
