export interface ProcessLogger {
  error: (obj: Record<string, unknown>, msg: string) => void;
}

/** Name and message only: stacks and error properties can carry request data or secrets. */
function describeError(reason: unknown): { errName: string; errMessage: string } {
  if (reason instanceof Error) {
    return { errName: reason.name, errMessage: reason.message };
  }
  return { errName: 'NonError', errMessage: typeof reason === 'string' ? reason : 'Non-error value thrown' };
}

export function createProcessErrorHandlers(
  logger: ProcessLogger,
  exit: (code: number) => void,
): {
  readonly onUnhandledRejection: (reason: unknown) => void;
  readonly onUncaughtException: (error: unknown) => void;
} {
  return {
    onUnhandledRejection(reason) {
      logger.error(describeError(reason), 'Unhandled promise rejection');
    },
    onUncaughtException(error) {
      logger.error(describeError(error), 'Uncaught exception, exiting');
      exit(1);
    },
  };
}
