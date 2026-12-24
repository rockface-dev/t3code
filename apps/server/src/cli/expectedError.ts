import * as Cause from "effect/Cause";

/**
 * What a person at a terminal reads when a command ends on a failure it foresaw: its sentence, and
 * the reasons behind it, without the program's trace. Undefined for a fault in the program itself,
 * also one that a typed error wraps: when the innermost reason is an exception that is neither
 * typed nor the system's answer (no such host, no permission), only the trace says where it began.
 */
export function expectedErrorText(cause: Cause.Cause<unknown>): string | undefined {
  const [reason, ...others] = cause.reasons;
  if (reason === undefined || others.length > 0 || !Cause.isFailReason(reason)) return undefined;
  let text = "";
  let foreseen = false;
  let error = reason.error;
  for (let depth = 0; depth < 8 && error instanceof Error; depth += 1) {
    // An error often repeats the message of the one it wraps.
    if (!text.includes(error.message)) {
      text += text === "" ? error.message : `\n  Reason: ${error.message}`;
    } else if (text === "") {
      return undefined;
    }
    foreseen = "_tag" in error || isSystemError(error);
    error = error.cause;
  }
  return foreseen && error === undefined ? text : undefined;
}

/** ENOTFOUND, EACCES and the like. ERR_... is Node's name for a mistake in how it was called. */
function isSystemError(error: Error): boolean {
  return "code" in error && typeof error.code === "string" && !error.code.startsWith("ERR_");
}
