/** How much of a log one answer may carry. A log is read from its end. */
export const MAX_OUTPUT_LINES = 500;
export const MAX_OUTPUT_CHARS = 40_000;

export const OUTPUT_REQUEST_CHANNEL = "container_output_request";
export const OUTPUT_REPLY_CHANNEL = "container_output";

export type OutputRequest = { id: string; deploymentId: string; lines: number };

/** The text arrives in pieces; the reply that carries `done` is the last one. */
export type OutputReply = {
  id: string;
  text?: string;
  error?: string;
  done?: true;
  /** With `done`: lines left out because the answer had reached its size. */
  omitted?: number;
};
