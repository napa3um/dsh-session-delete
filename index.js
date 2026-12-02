/**
 * Host half of the session-delete bundle: one authenticated Fetch route that
 * permanently removes a stored Session after confirming it is not running work.
 *
 * Deleting means: remove the Session-owned log directory that the mounted
 * persistence backend reported, then drop durable artifacts that belong to that
 * Session alone — attachment objects no other stored Session references, the
 * reminders that target it, its cached projection checkpoint and that cache's
 * `.bak` generation copies — then drop the Session from the archive and pin
 * sets. The backend has no delete verb, so the JSONL session directory is
 * removed through the filesystem; the exact path is validated against the
 * Session id before anything is removed.
 *
 * A Session stays resident in this process after it has been opened once, so
 * mere liveness cannot block deletion: an idle resident Session writes nothing
 * and the durable record is what the list reads. Only running work refuses.
 * @module dsh-session-delete
 */

import { readdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

/** Bundle-level plugin name (the Loader row carries its own id). */
export const name = 'session-delete'

/** Durable storage is mandatory; the route itself needs a Web connection. */
export const inject = ['sessionPersistence']

/** Absolute route below `/api` that deletes one Session named in a JSON body. */
const DELETION_ROUTE = '/api/session-delete/delete'

/** Largest accepted request body, in bytes; the body names one Session id. */
const MAX_BODY_BYTES = 4096

/** Longest accepted Session id, in UTF-16 code units. */
const MAX_SESSION_ID_LENGTH = 256

/** Durable attachment identity: a content digest below the attachment root. */
const ATTACHMENT_ID = /^sha256:[a-f0-9]{64}$/

/** A content digest as the attachment layouts spell it. */
const ATTACHMENT_DIGEST = /^[a-f0-9]{64}$/

/**
 * Wall-clock budget for reading every other stored Session while deciding
 * whether an attachment is still referenced. Exceeding it keeps the attachment:
 * an unproven orphan is never deleted.
 */
const ATTACHMENT_SCAN_BUDGET_MS = 10_000

/** A destructive refusal that the dialog states to the user. */
class DeletionRefusal extends Error {
  /**
   * @param code - stable failure code the Client maps to its own copy.
   * @param message - operator-facing reason, shown when no copy maps the code.
   */
  constructor(code, message) {
    super(message)
    this.name = 'DeletionRefusal'
    this.code = code
  }
}

/** @param scope - Context that owns the Connection route. */
export function apply(scope) {
  scope.inject(['connection'], (ctx) => {
    ctx.effect(() => ctx.connection.fetch.register({
      path: DELETION_ROUTE,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => handleDeletion(ctx, request),
    }), 'session-delete: deletion route')
  })
}

/**
 * Read one Session id from the request and run the deletion.
 * @param ctx - Context carrying `sessionPersistence` and the optional peers.
 * @param request - buffered Fetch request.
 * @returns the outcome as JSON; refusals keep a 200 status so the Client can
 * state its own localized copy.
 */
async function handleDeletion(ctx, request) {
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (mediaType !== 'application/json') return answer(415, 'bad-request', 'content type must be application/json')
  const body = await request.text().catch(() => undefined)
  if (body === undefined) return answer(400, 'bad-request', 'the request body could not be read')
  if (body.length > MAX_BODY_BYTES) return answer(413, 'bad-request', `the request body exceeds ${MAX_BODY_BYTES} bytes`)
  let payload
  try {
    payload = JSON.parse(body)
  } catch {
    return answer(400, 'bad-request', 'the request body is not JSON')
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return answer(400, 'bad-request', 'the request body must be a JSON object')
  }
  const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''
  if (sessionId === '' || sessionId.length > MAX_SESSION_ID_LENGTH) {
    return answer(400, 'bad-request', 'sessionId must be a non-empty Session id')
  }
  try {
    const removed = await deleteStoredSession(ctx, sessionId)
    return json({ ok: true, removed }, 200)
  } catch (error) {
    if (error instanceof DeletionRefusal) return answer(200, error.code, error.message)
    ctx.logger?.error?.(`session-delete: deleting session '${sessionId}' failed: ${String(error)}`)
    return answer(500, 'failed', error instanceof Error ? error.message : String(error))
  }
}

/**
 * What the deletion removed, for the Client's completion notice.
 * @typedef {object} RemovalSummary
 * @property {string[]} sessions - every removed Session id: the target first,
 * then the subagent Sessions that descended from it.
 * @property {number} attachments - attachment objects deleted.
 * @property {number} keptAttachments - attachment objects kept because another
 * stored Session still references them, or because the reference scan could not
 * prove them unused.
 * @property {number} schedules - scheduled reminders deleted.
 * @property {number} backups - projection-cache `.bak` copies deleted.
 */

/**
 * Delete one Session and every subagent Session that descends from it.
 *
 * Every target is validated before anything is removed, so a refusal leaves the
 * whole tree intact. Log directories are then removed first, because that is the
 * authoritative act; the dependent artifacts cannot leave a surviving Session in
 * a half-dismantled state when a removal fails.
 * @param ctx - Host context.
 * @param sessionId - Session to remove.
 * @returns what was removed with the Session.
 * @throws {DeletionRefusal} when a Session in the tree is busy, missing, or
 * stored somewhere this bundle cannot safely delete.
 */
async function deleteStoredSession(ctx, sessionId) {
  await assertInactive(ctx, sessionId)
  const root = await storedTarget(ctx, sessionId)
  if (root === undefined) throw new DeletionRefusal('missing', 'no stored session has this id')
  const targets = [root]
  for (const descendant of await descendantIds(ctx, sessionId)) {
    await assertInactive(ctx, descendant)
    const target = await storedTarget(ctx, descendant)
    // A descendant whose log is already gone has nothing left to delete.
    if (target !== undefined) targets.push(target)
  }
  // The checks above awaited storage reads, so a turn or a job can have started
  // meanwhile. Re-assert them at the moment of the authoritative act.
  for (const target of targets) await assertInactive(ctx, target.id)
  // The logs are the only record of which attachments the tree used, so read
  // them before they disappear.
  const attachments = new Map()
  for (const target of targets) {
    for (const [id, objects] of await sessionAttachments(ctx, target.id)) {
      const found = attachments.get(id)
      if (found === undefined) attachments.set(id, [...objects])
      else found.push(...objects.filter(object => !found.includes(object)))
    }
  }
  for (const target of targets) await rm(target.directory, { recursive: true, force: true })
  const attachmentResult = await removeOrphanAttachments(ctx, targets.map(target => target.id), attachments)
  let schedules = 0
  let backups = 0
  for (const target of targets) {
    schedules += await removeSessionSchedules(ctx, target.id)
    await releaseWorkspaceReferences(ctx, target.id)
    backups += await forgetCachedProjections(ctx, target.id, target.logPath)
    // Tell every connected Client to drop the row now; the list also reconciles
    // on its next read.
    ctx.emit('api-session/removed', target.id)
  }
  return {
    sessions: targets.map(target => target.id),
    attachments: attachmentResult.removed,
    keptAttachments: attachmentResult.kept,
    schedules,
    backups,
  }
}

/**
 * Stat one Session and validate the log directory this bundle may remove.
 * @param ctx - Host context.
 * @param sessionId - Session to resolve.
 * @returns the target, or undefined when the backend holds no such Session.
 * @throws {DeletionRefusal} when the stored location is not a session directory
 * this bundle understands.
 */
async function storedTarget(ctx, sessionId) {
  const snapshot = await ctx.sessionPersistence.stat(sessionId)
  if (snapshot === undefined) return undefined
  const location = snapshot.location
  if (location === undefined || location.kind !== 'jsonl') {
    throw new DeletionRefusal('unsupported', `session '${sessionId}' has no stored JSONL log this bundle can delete`)
  }
  return {
    id: sessionId,
    logPath: location.path,
    directory: safeSessionDirectory(location.path, sessionId),
  }
}

/**
 * Collect every stored subagent Session that descends from one Session,
 * parents before their own children.
 *
 * Lineage is the immutable `parentSession` recorded in each Session header, so
 * nested subagent runs are included without activating anything. The `origin`
 * check keeps ordinary forked conversations out of the sweep: historical
 * ordinary forks also record their source in `parentSession`, but a fork is a
 * separate conversation the user still wants.
 * @param ctx - Host context.
 * @param sessionId - Session whose descendants are collected.
 * @returns descendant subagent Session ids.
 */
async function descendantIds(ctx, sessionId) {
  const headers = new Map()
  const remember = (header) => {
    if (typeof header?.id === 'string') headers.set(header.id, header)
  }
  try {
    for (const snapshot of await ctx.sessionPersistence.list()) remember(snapshot?.header)
  } catch (error) {
    ctx.logger?.warn?.(`session-delete: listing stored sessions failed: ${String(error)}`)
  }
  const live = ctx.get('sessions')
  if (typeof live?.list === 'function') {
    for (const session of live.list()) remember(session?.header)
  }
  const found = []
  const seen = new Set([sessionId])
  let frontier = new Set([sessionId])
  while (frontier.size > 0) {
    const next = new Set()
    for (const [id, header] of headers) {
      if (seen.has(id) || header.origin !== 'subagent') continue
      if (!frontier.has(header.parentSession)) continue
      seen.add(id)
      found.push(id)
      next.add(id)
    }
    frontier = next
  }
  return found
}

/**
 * Refuse a Session whose durable files must not disappear now.
 * @param ctx - Host context.
 * @param sessionId - Session being removed.
 * @throws {DeletionRefusal} when the Session reports running work.
 */
async function assertInactive(ctx, sessionId) {
  const activity = await ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))
  if (activity.length > 0) {
    const kinds = activity.map(entry => entry.kind).join(', ')
    throw new DeletionRefusal('active', `the session still has running work: ${kinds}`)
  }
}

/**
 * Drop register-global archive and pin entries so no stale id survives the
 * deletion. Both removals are idempotent and run after the log is gone, so a
 * failure leaves nothing visible to the user.
 * @param ctx - Host context.
 * @param sessionId - Session being removed.
 */
async function releaseWorkspaceReferences(ctx, sessionId) {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined) return
  for (const [verb, run] of [
    ['unpin', () => registry.unpinSession(sessionId)],
    ['unarchive', () => registry.unarchiveSession(sessionId)],
  ]) {
    try {
      await run()
    } catch (error) {
      ctx.logger?.warn?.(`session-delete: workspace ${verb} of '${sessionId}' failed: ${String(error)}`)
    }
  }
}

/**
 * Remove the Session's checkpoint from the projection cache, and that cache's
 * `.bak` generation copies, so a deleted Session leaves no cached title behind.
 * A cache that is not mounted, or a failing delete, only costs one stale record.
 * @param ctx - Host context.
 * @param sessionId - Session being removed.
 * @param logPath - the removed Session's absolute log path, used to locate the
 * storage root when the Harness home is not in this process's environment.
 * @returns how many backup copies were removed.
 */
async function forgetCachedProjections(ctx, sessionId, logPath) {
  const table = ctx.get('storageDomain')?.get('session_projcache')?.table('sessions')
  if (table !== undefined) {
    try {
      await table.delete(sessionId)
    } catch (error) {
      ctx.logger?.warn?.(`session-delete: projection cache delete for '${sessionId}' failed: ${String(error)}`)
    }
  }
  return await removeCacheBackups(ctx, sessionId, logPath)
}

/**
 * Remove the projection cache's generation copies for one Session. The JSONL
 * storage backend moves an unreadable record aside as
 * `<key>.json.bak.<YYYYMMDDHHmm>` instead of deleting it, so a Session's
 * checkpoint can leave several such copies beside the record.
 * @param ctx - Host context.
 * @param sessionId - Session whose copies are removed.
 * @returns how many copies were removed.
 */
async function removeCacheBackups(ctx, sessionId, logPath) {
  const prefix = `${sessionId}.json.bak.`
  let removed = 0
  for (const directory of cacheBackupDirectories(logPath)) {
    let names
    try {
      names = await readdir(directory)
    } catch {
      continue
    }
    for (const name of names) {
      if (!name.startsWith(prefix)) continue
      if (await removePath(ctx, join(directory, name), 'projection cache backup')) removed += 1
    }
  }
  return removed
}

/**
 * Candidate projection-cache directories for this deployment: one under the
 * Harness home this process sees, and one derived from the removed log's own
 * root, because the sessions root normally sits beside the storages root.
 * @param logPath - removed Session's absolute log path.
 * @returns distinct absolute `.../session_projcache/sessions` directories.
 */
function cacheBackupDirectories(logPath) {
  const roots = new Set([join(resolveHarnessHome(), 'storages')])
  if (typeof logPath === 'string') {
    const sessionsRoot = dirname(dirname(dirname(logPath)))
    if (basename(sessionsRoot) === 'sessions') roots.add(join(dirname(sessionsRoot), 'storages'))
  }
  return [...roots].map(root => join(root, 'session_projcache', 'sessions'))
}

/**
 * Read the attachment references one Session's log carries, before that log is
 * removed.
 * @param ctx - Host context.
 * @param sessionId - Session about to be deleted.
 * @returns every distinct attachment id with the reference objects it appeared in.
 */
async function sessionAttachments(ctx, sessionId) {
  const refs = new Map()
  let events
  try {
    events = await readStoredEvents(ctx.sessionPersistence, sessionId)
  } catch (error) {
    ctx.logger?.warn?.(`session-delete: reading session '${sessionId}' failed: ${String(error)}`)
    return refs
  }
  for (const event of events) collectAttachmentRefs(event, refs)
  return refs
}

/**
 * Read one stored Session's complete event log through a read-only handle.
 * @param persistence - mounted persistence backend.
 * @param sessionId - Session to read.
 * @returns the stored events.
 */
async function readStoredEvents(persistence, sessionId) {
  const handle = await persistence.open(sessionId, 'read')
  try {
    const read = await handle.read()
    return Array.isArray(read?.events) ? read.events : []
  } finally {
    await handle.close()
  }
}

/**
 * Collect every attachment reference object in one value.
 * @param value - event or nested value to walk.
 * @param refs - accumulated attachment id to reference objects.
 */
function collectAttachmentRefs(value, refs) {
  if (value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) collectAttachmentRefs(item, refs)
    return
  }
  const id = value.attachmentId
  if (typeof id === 'string' && ATTACHMENT_ID.test(id)) {
    const found = refs.get(id)
    if (found === undefined) refs.set(id, [value])
    else if (!found.includes(value)) found.push(value)
    return
  }
  for (const child of Object.values(value)) collectAttachmentRefs(child, refs)
}

/**
 * Collect every attachment id in one value.
 * @param value - event or nested value to walk.
 * @param ids - accumulated attachment ids.
 */
function collectAttachmentIds(value, ids) {
  if (value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) collectAttachmentIds(item, ids)
    return
  }
  const id = value.attachmentId
  if (typeof id === 'string' && ATTACHMENT_ID.test(id)) {
    ids.add(id)
    return
  }
  for (const child of Object.values(value)) collectAttachmentIds(child, ids)
}

/**
 * Delete the attachments only the removed Session used.
 *
 * Attachment objects are content-addressed and shared: identical bytes stored
 * for two Sessions are one object. An attachment is therefore removed only
 * when no other stored Session's log mentions its id, and never when that
 * question could not be answered.
 * @param ctx - Host context.
 * @param removedIds - Sessions that were removed.
 * @param refs - attachment ids and reference objects from their logs.
 * @returns removed and kept object counts.
 */
async function removeOrphanAttachments(ctx, removedIds, refs) {
  if (refs.size === 0) return { removed: 0, kept: 0 }
  const attachments = ctx.get('attachments')
  if (attachments === undefined) return { removed: 0, kept: refs.size }
  const shared = await referencedElsewhere(ctx, removedIds)
  if (shared === undefined) {
    ctx.logger?.warn?.(`session-delete: kept ${refs.size} attachment(s) of '${removedIds.join(', ')}': their shared use could not be proven`)
    return { removed: 0, kept: refs.size }
  }
  let removed = 0
  let kept = 0
  for (const [id, objects] of refs) {
    if (shared.has(id)) {
      kept += 1
      continue
    }
    let deleted = false
    for (const path of attachmentPaths(attachments, objects)) {
      if (await removePath(ctx, path, 'attachment object')) deleted = true
    }
    if (deleted) removed += 1
    else kept += 1
  }
  return { removed, kept }
}

/**
 * Collect the attachment ids every other stored Session references.
 * @param ctx - Host context.
 * @param excludedIds - Sessions already removed from storage.
 * @returns the referenced ids, or undefined when the scan could not finish.
 */
async function referencedElsewhere(ctx, excludedIds) {
  const persistence = ctx.sessionPersistence
  let snapshots
  try {
    snapshots = await persistence.list()
  } catch (error) {
    ctx.logger?.warn?.(`session-delete: listing stored sessions failed: ${String(error)}`)
    return undefined
  }
  const deadline = Date.now() + ATTACHMENT_SCAN_BUDGET_MS
  const ids = new Set()
  const excluded = new Set(excludedIds)
  for (const snapshot of snapshots) {
    const id = snapshot?.header?.id
    if (typeof id !== 'string' || excluded.has(id)) continue
    if (Date.now() > deadline) return undefined
    try {
      for (const event of await readStoredEvents(persistence, id)) collectAttachmentIds(event, ids)
    } catch (error) {
      ctx.logger?.warn?.(`session-delete: reading session '${id}' failed: ${String(error)}`)
      return undefined
    }
  }
  return ids
}

/**
 * Resolve the stored paths of one attachment's reference objects.
 * @param attachments - attachment service reporting host paths.
 * @param objects - reference objects that named this attachment id.
 * @returns existing paths to remove; empty when the provider cannot map them.
 */
function attachmentPaths(attachments, objects) {
  const paths = new Set()
  for (const ref of objects) {
    const isImage = typeof ref.width === 'number' && typeof ref.height === 'number'
    if (isImage) {
      try {
        const path = attachments.imageHostPath?.(ref)
        if (typeof path === 'string') paths.add(path)
      } catch { /* an unmappable reference leaves nothing to remove */ }
      continue
    }
    try {
      const alias = attachments.fileHostPath?.(ref)
      if (typeof alias !== 'string') continue
      paths.add(alias)
      const object = fileObjectPath(alias)
      if (object !== undefined) paths.add(object)
    } catch { /* an unmappable reference leaves nothing to remove */ }
  }
  return paths
}

/**
 * Derive the content object behind one named file attachment copy:
 * `<root>/files/<aa>/<sha256>/<name>` → `<root>/file-objects/<aa>/<sha256>`.
 * @param alias - named copy path reported by the attachment service.
 * @returns the object path, or undefined when the path has another shape.
 */
function fileObjectPath(alias) {
  const digestDirectory = dirname(alias)
  const prefixDirectory = dirname(digestDirectory)
  const filesDirectory = dirname(prefixDirectory)
  const root = dirname(filesDirectory)
  if (basename(filesDirectory) !== 'files') return undefined
  if (basename(root) !== 'v1' || basename(dirname(root)) !== 'attachments') return undefined
  const digest = basename(digestDirectory)
  if (!ATTACHMENT_DIGEST.test(digest)) return undefined
  return join(root, 'file-objects', basename(prefixDirectory), digest)
}

/**
 * Delete the scheduled reminders that target or involve one Session.
 * @param ctx - Host context.
 * @param sessionId - Session that was removed.
 * @returns how many reminders were deleted.
 */
async function removeSessionSchedules(ctx, sessionId) {
  const schedule = ctx.get('schedule')
  if (schedule?.catalog === undefined || schedule?.edit === undefined) return 0
  let tasks
  try {
    tasks = await schedule.catalog()
  } catch (error) {
    ctx.logger?.warn?.(`session-delete: listing scheduled reminders failed: ${String(error)}`)
    return 0
  }
  let deleted = 0
  for (const task of tasks) {
    const involved = Array.isArray(task?.involvedSessionIds) && task.involvedSessionIds.includes(sessionId)
    if (task?.target?.sessionId !== sessionId && !involved) continue
    try {
      const result = await schedule.edit({ id: task.id, action: 'delete' })
      if (result?.deleted === true) deleted += 1
    } catch (error) {
      ctx.logger?.warn?.(`session-delete: deleting scheduled reminder '${String(task?.id)}' failed: ${String(error)}`)
    }
  }
  return deleted
}

/**
 * Remove one path if it exists.
 * @param ctx - Host context for warnings.
 * @param path - absolute path to remove.
 * @param label - what the path is, for the warning.
 * @returns true when the path is gone afterwards.
 */
async function removePath(ctx, path, label) {
  try {
    await rm(path, { force: true })
    return true
  } catch (error) {
    ctx.logger?.warn?.(`session-delete: removing ${label} '${path}' failed: ${String(error)}`)
    return false
  }
}

/**
 * Resolve the Harness home the same way the shipped path helpers do.
 * @returns the absolute Harness home.
 */
function resolveHarnessHome() {
  const configured = process.env.DSH_HOME
  const selected = configured !== undefined && configured.trim() !== '' ? configured : join(homedir(), '.dsh')
  if (selected === '~') return homedir()
  if (selected.startsWith('~/') || selected.startsWith('~\\')) return resolve(join(homedir(), selected.slice(2)))
  return resolve(selected)
}


/**
 * Resolve the Session-owned directory to remove and refuse anything that is
 * not exactly that directory: `<sessions>/<project>/<encoded-id>`.
 * @param logPath - absolute path of the selected log artifact.
 * @param sessionId - Session the artifact belongs to.
 * @returns the Session-owned directory.
 * @throws {DeletionRefusal} when the path does not have the expected shape.
 */
function safeSessionDirectory(logPath, sessionId) {
  const directory = dirname(logPath)
  const project = basename(dirname(directory))
  const expected = encodeSegment(sessionId)
  if (basename(directory) !== expected || (project !== '_no-cwd' && !/^--[\s\S]*--$/.test(project))) {
    throw new DeletionRefusal('unsafe', `the stored log path for '${sessionId}' is not a session-owned directory`)
  }
  return directory
}

/**
 * Escape one Session id into the single path segment the JSONL backend uses.
 * Mirrors that backend's encoding so the resolved directory can be verified;
 * `.` and `..` are escaped, and every code unit outside `A-Za-z0-9._-` (plus
 * `~`) becomes `~XXXX`.
 * @param raw - non-empty Session id.
 * @returns the escaped path segment.
 */
function encodeSegment(raw) {
  if (raw === '.') return '~002E'
  if (raw === '..') return '~002E~002E'
  let out = ''
  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index)
    const ch = String.fromCharCode(code)
    out += ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)
      ? ch
      : `~${code.toString(16).toUpperCase().padStart(4, '0')}`
  }
  return out
}

/**
 * @param status - HTTP status.
 * @param code - stable failure code.
 * @param message - operator-facing reason.
 * @returns the JSON failure answer.
 */
function answer(status, code, message) {
  return json({ ok: false, code, message }, status)
}

/**
 * @param body - JSON-serializable answer.
 * @param status - HTTP status.
 * @returns the Fetch response the route returns.
 */
function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  })
}
