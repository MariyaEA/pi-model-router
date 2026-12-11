import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export class TraceRecorder {
  constructor(private readonly file: string) {
    mkdirSync(dirname(file), { recursive: true });
  }

  write(
    type: string,
    data: Record<string, unknown>
  ): void {
    appendFileSync(
      this.file,
      JSON.stringify({
        ...data,
        timestamp: new Date().toISOString(),
        type,
      }) + "\n",
      { mode: 0o600 }
    );
  }
}
