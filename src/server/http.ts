import type { IncomingMessage, ServerResponse } from 'node:http';
import type { z } from 'zod';
import { BriefstackError, type ErrorCode } from '../errors.js';
import type { Lang } from '../i18n/index.js';
import { formatError } from '../i18n/errors.js';

/** Headers on every response. */
export const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
} as const;

/** Largest JSON body an `/api` route accepts. */
export const MAX_BODY_BYTES = 64 * 1024;

export function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { ...BASE_HEADERS, 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

/** HTTP status per error code; any other coded error is a 400. */
const ERROR_STATUS: Partial<Record<ErrorCode, number>> = {
  'web.bodyTooLarge': 413,
  'web.unsupportedMediaType': 415,
  'library.noteNotFound': 404,
  'library.commitNotFound': 404,
  'library.dirtyTree': 409,
  'library.revertConflict': 409,
  'library.busy': 409,
  'library.noteChanged': 409,
  'library.pathProtected': 409,
  'events.sessionNotFound': 404,
  'sessions.notUnfinished': 409,
  'sessions.archiveUnreadable': 409,
  'creation.unavailable': 503,
  'creation.limit': 409,
  'creation.notFound': 404,
  'creation.noPending': 409,
  'creation.noReply': 409,
  'chat.unavailable': 503,
  'chat.threadNotFound': 404,
  'chat.busy': 409,
  'chat.noConfirmation': 409,
  'improve.unavailable': 503,
  'improve.busy': 409,
  'improve.notFound': 404,
  'improve.wrongState': 409,
  'improve.noRepo': 409,
  'improve.repoReadOnly': 409,
  'usage.repoReadOnly': 409,
  'improve.notOnBranch': 409,
  'improve.uncommitted': 409,
  'improve.conflict': 409,
  'improve.baseChanged': 409,
  'improve.staleReview': 409,
  'improve.moved': 409,
  'improve.noCheck': 409,
  'improve.checkBusy': 409,
  'improve.suggestionNotFound': 404,
  'codex.serverMode': 409,
  'provider.notFound': 404,
  'server.signInFailed': 401,
  'server.signInLocked': 429,
  'server.deviceNotFound': 404,
  'task.unavailable': 503,
  'task.notFound': 404,
  'task.wrongState': 409,
  'task.projectNotFound': 404,
  'task.notClaudeCode': 409,
  'task.archived': 409,
  'task.folderMissing': 409,
  'task.folderProtected': 409,
  'task.notFromBriefstack': 409,
  'task.gitMissing': 409,
  'task.gitTooOld': 409,
  'task.notGitRepo': 409,
  'task.alreadyRepo': 409,
  'task.insideOtherRepo': 409,
  'task.noCommit': 409,
  'task.detachedHead': 409,
  'task.projectBusy': 409,
  'task.creationOnFolder': 409,
  'task.limit': 409,
  'task.unsafeDefinitions': 409,
  'task.invalidCheck': 400,
  'task.notOnBranch': 409,
  'task.dirtyFolder': 409,
  'task.conflict': 409,
  'task.noChanges': 409,
  'task.blocked': 409,
  'task.mergeDrivers': 409,
  'task.unsafeChanges': 409,
  'task.worktreeChanged': 409,
  'task.branchChanged': 409,
  'task.noChecks': 409,
  'task.checksChanged': 409,
  'task.checksNotRunning': 409,
  'task.stopping': 503,
  'task.buildOnProject': 409,
  'task.inBuild': 409,
  'task.notInBuild': 409,
  'task.heldByBuild': 409,
  'build.unavailable': 503,
  'build.notFound': 404,
  'build.wrongState': 409,
  'build.noBrief': 409,
  'build.projectBusy': 409,
  'build.invalidStart': 400,
  'build.freeFiltered': 409,
  'build.branchExists': 409,
  'build.branchMoved': 409,
  'build.branchCheckedOut': 409,
  'build.nothingToApply': 409,
  'build.alreadyOnBranch': 409,
  'build.taskRunning': 409,
  'build.openTasks': 409,
  'build.attendedTask': 409,
  'build.planStopped': 409,
  'build.planSession': 409,
  'build.planNoOutput': 409,
  'build.planSchema': 409,
  'build.planLaterDependency': 409,
  'creation.wrongPending': 409,
  'creation.noSpec': 404,
  'skills.unavailable': 503,
  'skills.repoNotFound': 404,
  'skills.refNotFound': 404,
  'skills.pathNotFound': 404,
  'skills.rateLimited': 429,
  'skills.network': 502,
  'skills.notFound': 404,
  'skills.fileNotFound': 404,
  'skills.unreadable': 409,
  'skills.exists': 409,
  'skills.wrongStatus': 409,
  'skills.modified': 409,
  'skills.updatePending': 409,
  'skills.noUpdate': 409,
  'skills.notApproved': 409,
  'skills.projectNotFound': 404,
  'skills.alreadyInstalled': 409,
  'skills.notInSpec': 409,
  'skills.pathTooLong': 422,
  'skills.outsideProjects': 403,
  'skills.wouldOverwrite': 409,
  'usage.high': 409,
  'usage.presetExists': 409,
};

/** Error body of every `/api` route: `{ code, params, message }`, the message in the server's language. */
export function sendError(res: ServerResponse, error: BriefstackError, lang: Lang): void {
  sendJson(res, ERROR_STATUS[error.code] ?? 400, { code: error.code, params: error.params, message: formatError(error, lang) });
}

/**
 * Reads a JSON body (`Content-Type: application/json`, at most
 * `MAX_BODY_BYTES`) and checks it with `schema`. The whole body is read
 * even when too large, so the client always gets the 413.
 */
export async function readJsonBody<T>(req: IncomingMessage, schema: z.ZodType<T>, limit = MAX_BODY_BYTES): Promise<T> {
  const contentType = header(req, 'content-type') ?? '';
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') {
    req.resume();
    throw new BriefstackError('web.unsupportedMediaType', { contentType });
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
  }
  if (size > limit) throw new BriefstackError('web.bodyTooLarge', { limit });

  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new BriefstackError('web.invalidJson', { detail: (error as Error).message });
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) =>
      issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
    );
    throw new BriefstackError('web.invalidBody', { issues });
  }
  return parsed.data;
}
