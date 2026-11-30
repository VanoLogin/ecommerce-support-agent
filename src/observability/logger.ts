/** Structured logger: one JSON object per line, written to every configured sink. */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogThreshold = LogLevel | "silent";
export type LogFields = Record<string, unknown>;

export interface LogEntry extends LogFields {
  time: string;
  level: LogLevel;
  event: string;
}

export type LogSink = (entry: LogEntry) => void;

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  /** Returns a logger that adds the given fields to every entry. */
  child(fields: LogFields): Logger;
}

const SEVERITY: Record<LogThreshold, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export function createLogger(options: { level: LogThreshold; sinks: LogSink[]; fields?: LogFields }): Logger {
  const write = (level: LogLevel, event: string, fields?: LogFields) => {
    if (SEVERITY[level] < SEVERITY[options.level]) return;
    const entry: LogEntry = { time: new Date().toISOString(), level, event, ...options.fields, ...fields };
    for (const sink of options.sinks) sink(entry);
  };
  return {
    debug: (event, fields) => write("debug", event, fields),
    info: (event, fields) => write("info", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
    child: (fields) => createLogger({ ...options, fields: { ...options.fields, ...fields } }),
  };
}

/** Writes entries to stdout. */
export const consoleSink: LogSink = (entry) => {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
};

/** Appends entries to a JSON-lines file. */
export function fileSink(file: string): LogSink {
  mkdirSync(path.dirname(file), { recursive: true });
  return (entry) => appendFileSync(file, `${JSON.stringify(entry)}\n`, "utf8");
}

/** Keeps entries in memory; used by tests to assert on logs. */
export function memorySink(): { sink: LogSink; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  return { entries, sink: (entry) => entries.push(entry) };
}

/** Logger that drops everything. */
export const silentLogger: Logger = createLogger({ level: "silent", sinks: [] });

/** Log fields describing an error. */
export function errorFields(error: unknown): LogFields {
  if (error instanceof Error) return { error: error.message, errorName: error.name };
  return { error: String(error) };
}
