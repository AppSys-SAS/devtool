import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { ForgeAction, ForgeCodeLine, ForgeCodeTarget, ForgeItemDetail, ForgeJobOperation, ForgeKind, ForgePipelineAction } from '@appsys-sas/devtool-shared'
import { ForgeError, requestJson } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { DRAFT_TITLE, queryGitlab } from './items.js'
import { forgetGitlabJobs } from './pipelines.js'

/**
 * Gives the strategy GitLab merges a merge request with: through the merge train, once the checks pass, or both.
 * @param action The merge.
 * @param action.auto Whether it waits for the checks to pass.
 * @param action.queue Whether it goes through the merge train.
 * @returns The strategy, null to merge now.
 */
function mergeStrategy (action: { auto: boolean, queue: boolean }): string | null {
  if (action.queue) {
    return action.auto ? 'ADD_TO_MERGE_TRAIN_WHEN_CHECKS_PASS' : 'MERGE_TRAIN'
  }
  return action.auto ? 'MERGE_WHEN_CHECKS_PASS' : null
}

/** How long a merge GitLab accepted is waited for, in milliseconds. */
const MERGE_WAIT = 30_000
/** How long passes between two reads of a merge request being merged, in milliseconds. */
const MERGE_READ_EVERY = 1000

/** The quick action of GitLab ending a review asking for changes, run when written in a note. */
const REQUEST_CHANGES = '/submit_review requested_changes'

/** The global identifier of a discussion of GitLab, holding the identifier its REST API knows it by. */
const DISCUSSION_ID = /^gid:\/\/gitlab\/(?:Individual)?Discussion\/([\da-f]+)$/

/** The mutation of GitLab doing each operation on a job. */
const JOB_MUTATIONS: Record<ForgeJobOperation, string> = { retry: 'jobRetry', play: 'jobPlay', cancel: 'jobCancel' }

/**
 * Runs a mutation of the GraphQL API of GitLab.
 * @param repository The repository.
 * @param token The access token.
 * @param name The mutation, its input type named after it.
 * @param input Its input.
 * @throws {ForgeError} When GitLab refuses the mutation or tells why it did not do it.
 */
async function mutate (repository: ForgeRepository, token: string | null, name: string, input: Record<string, unknown>): Promise<void> {
  const type = `${name[0].toUpperCase()}${name.slice(1)}Input`
  const answer = await queryGitlab<Record<string, { errors: string[] } | null>>(repository, token, () => `mutation ($input: ${type}!) { result: ${name}(input: $input) { errors } }`, { input })
  const errors = answer.result?.errors ?? []
  if (errors.length) {
    throw new ForgeError(422, `GitLab: ${errors.join(', ')}`)
  }
}

/**
 * Waits for a merge GitLab accepted to be done, as it merges behind its answer: until the merge request is merged, or
 * for {@link MERGE_WAIT} at most. A read that fails ends the wait, the merge being accepted all the same.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the merge request.
 * @throws {ForgeError} When GitLab gave the merge up, with why.
 */
async function mergeDone (repository: ForgeRepository, token: string | null, number: number): Promise<void> {
  const until = Date.now() + MERGE_WAIT
  while (Date.now() < until) {
    const answer = await queryGitlab<{ project: { mergeRequest: { state: string, mergeOngoing: boolean, mergeError: string | null } | null } | null }>(
      repository,
      token,
      () => 'query ($path: ID!, $iid: String!) { project(fullPath: $path) { mergeRequest(iid: $iid) { state mergeOngoing mergeError } } }',
      { path: repository.path, iid: String(number) }
    ).catch(() => null)
    const mergeRequest = answer?.project?.mergeRequest
    if (!mergeRequest || mergeRequest.state === 'merged' || mergeRequest.state === 'closed') {
      return
    }
    if (!mergeRequest.mergeOngoing && mergeRequest.mergeError) {
      throw new ForgeError(422, `GitLab: ${mergeRequest.mergeError}`)
    }
    await delay(MERGE_READ_EVERY)
  }
}

/**
 * Calls the REST API of GitLab, about a project or not.
 * @param repository The repository.
 * @param token The access token.
 * @param method The method of the request.
 * @param path The path of the call, under the project, or under the API itself when it starts with `/`.
 * @param body What is sent, as JSON, none for nothing.
 * @returns The decoded answer.
 * @throws {ForgeError} When GitLab refuses or fails.
 */
async function rest<T> (repository: ForgeRepository, token: string | null, method: string, path: string, body?: Record<string, unknown>): Promise<T> {
  const api = `${new URL(repository.webUrl).origin}/api/v4`
  return requestJson<T>('GitLab', path.startsWith('/') ? `${api}${path}` : `${api}/projects/${encodeURIComponent(repository.path)}/${path}`, {
    method,
    headers: { ...(token ? { 'PRIVATE-TOKEN': token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {})
  })
}

/**
 * Does something to a pipeline of GitLab or to one of its jobs, or runs a new pipeline of a branch, the jobs kept being
 * forgotten whatever GitLab answers, as it changes a pipeline some time after its jobs.
 * @param repository The repository.
 * @param token The access token.
 * @param action What is done.
 * @throws {ForgeError} When GitLab refuses or fails, or cannot do it.
 */
export async function gitlabPipelineAct (repository: ForgeRepository, token: string | null, action: ForgePipelineAction): Promise<void> {
  if (action.type === 'pipeline' && action.operation === 'rerun') {
    throw new ForgeError(400, 'GitLab runs every job again through a new pipeline')
  }
  try {
    if (action.type === 'job') {
      await mutate(repository, token, JOB_MUTATIONS[action.operation], { id: action.jobId })
    } else if (action.type === 'startPipeline') {
      await rest(repository, token, 'POST', 'pipeline', { ref: action.branch })
    } else {
      await mutate(repository, token, action.operation === 'retry' ? 'pipelineRetry' : 'pipelineCancel', { id: action.pipelineId })
    }
  } finally {
    forgetGitlabJobs()
  }
}

/**
 * Finds a milestone of a project of GitLab, or of its groups, by its title.
 * @param repository The repository.
 * @param token The access token.
 * @param title The title of the milestone.
 * @returns Its number.
 * @throws {ForgeError} When the project sees no milestone of that title, or when GitLab refuses or fails.
 */
async function milestoneId (repository: ForgeRepository, token: string | null, title: string): Promise<number> {
  const found = await rest<{ id: number, title: string }[]>(repository, token, 'GET', `milestones?include_ancestors=true&title=${encodeURIComponent(title)}`)
  const milestone = found.find(entry => entry.title === title)
  if (!milestone) {
    throw new ForgeError(404, `GitLab: no milestone ${title}`)
  }
  return milestone.id
}

/**
 * Reads the commits a merge request of GitLab compares, as the position of a comment on its code names them.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the merge request.
 * @returns The commits, as the REST API of GitLab takes them.
 * @throws {ForgeError} When GitLab gives no commits compared for the merge request.
 */
async function diffRefs (repository: ForgeRepository, token: string | null, number: number): Promise<{ base_sha: string | null, start_sha: string | null, head_sha: string }> {
  const answer = await queryGitlab<{ project: { mergeRequest: { diffRefs: { baseSha: string | null, startSha: string | null, headSha: string | null } | null } | null } | null }>(
    repository,
    token,
    () => 'query ($path: ID!, $iid: String!) { project(fullPath: $path) { mergeRequest(iid: $iid) { diffRefs { baseSha startSha headSha } } } }',
    { path: repository.path, iid: String(number) }
  )
  const refs = answer.project?.mergeRequest?.diffRefs
  if (!refs?.headSha) {
    throw new ForgeError(409, 'GitLab: the merge request has no diff to comment on')
  }
  return { base_sha: refs.baseSha, start_sha: refs.startSha, head_sha: refs.headSha }
}

/**
 * Writes where a comment on lines of a merge request of GitLab goes, as its REST API takes it: the commits compared,
 * the paths, the lines in both versions when unchanged, and for several lines their range named by line codes.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the merge request.
 * @param target The lines.
 * @returns The position.
 * @throws {ForgeError} When GitLab gives no commits compared for the merge request.
 */
async function gitlabPosition (repository: ForgeRepository, token: string | null, number: number, target: ForgeCodeTarget): Promise<Record<string, unknown>> {
  const refs = await diffRefs(repository, token, number)
  const lines = (code: ForgeCodeLine): Record<string, number> => {
    const [old, current] = target.side === 'new' ? [code.unchanged ? code.other : null, code.line] : [code.line, code.unchanged ? code.other : null]
    return { ...(old === null ? {} : { old_line: old }), ...(current === null ? {} : { new_line: current }) }
  }
  const hash = createHash('sha1').update(target.path).digest('hex')
  const point = (code: ForgeCodeLine): Record<string, unknown> => {
    const [old, current] = target.side === 'new' ? [code.other, code.line] : [code.line, code.other]
    return { line_code: `${hash}_${old}_${current}`, type: code.unchanged ? null : target.side, ...lines(code) }
  }
  return {
    position_type: 'text',
    ...refs,
    old_path: target.oldPath ?? target.path,
    new_path: target.path,
    ...lines(target.end),
    ...(target.start ? { line_range: { start: point(target.start), end: point(target.end) } } : {})
  }
}

/**
 * Reads the description of an item of GitLab as it stands now.
 * @param repository The repository.
 * @param token The access token.
 * @param kind What the item is.
 * @param number Its number.
 * @returns Its description, in Markdown.
 */
async function currentDescription (repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number): Promise<string> {
  const field = kind === 'pullRequests' ? 'mergeRequest' : 'issue'
  const answer = await queryGitlab<{ project: { item: { description: string | null } | null } | null }>(repository, token, () => `query ($path: ID!, $iid: String!) { project(fullPath: $path) { item: ${field}(iid: $iid) { description } } }`, { path: repository.path, iid: String(number) })
  return answer.project?.item?.description ?? ''
}

/**
 * Checks that a comment of GitLab still holds the text a new one replaces.
 * @param current The text it holds now, in Markdown, undefined for a comment that is gone.
 * @param base The text replaced.
 * @throws {ForgeError} When the comment holds another text.
 */
function expectNote (current: string | undefined, base: string): void {
  if (current !== base) {
    throw new ForgeError(409, 'GitLab: the comment changed since it was read, edit it again from its new text')
  }
}

/**
 * Reverts the changes of a merged merge request of GitLab, or picks them, onto a branch: straight onto it, or onto a new
 * branch made from it with a new merge request into it, the new branch deleted again when the changes do not apply. A
 * blank title of the new merge request takes the one GitLab would give.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the merge request.
 * @param sha The commit that brought its changes into its target branch.
 * @param action What is done, onto which branch, and whether through a new merge request.
 * @throws {ForgeError} When the changes do not apply, or when GitLab refuses or fails.
 */
async function pickChanges (repository: ForgeRepository, token: string | null, number: number, sha: string, action: Extract<ForgeAction, { type: 'revert' | 'cherryPick' }>): Promise<void> {
  const reverted = action.type === 'revert'
  const path = `repository/commits/${sha}/${reverted ? 'revert' : 'cherry_pick'}`
  const request = action.newRequest
  if (!request) {
    await rest(repository, token, 'POST', path, { branch: action.branch })
    return
  }
  const picked = await rest<{ title: string, description: string | null }>(repository, token, 'GET', `merge_requests/${number}`)
  const branch = `${reverted ? 'revert' : 'cherry-pick'}-${sha.slice(0, 8)}`
  await rest(repository, token, 'POST', 'repository/branches', { branch, ref: action.branch })
  try {
    await rest(repository, token, 'POST', path, { branch })
  } catch (error) {
    await rest(repository, token, 'DELETE', `repository/branches/${encodeURIComponent(branch)}`).catch(() => undefined)
    throw error
  }
  const title = request.title.trim() || (reverted ? `Revert "${picked.title}"` : picked.title)
  await rest(repository, token, 'POST', 'merge_requests', {
    source_branch: branch,
    target_branch: action.branch,
    title: request.draft && !DRAFT_TITLE.test(title) ? `Draft: ${title}` : title,
    description: request.copyDescription ? picked.description ?? '' : reverted ? `Reverts !${number}` : `Picks the changes of !${number}`,
    remove_source_branch: true
  })
}

/**
 * Does something to a merge request or an issue of GitLab, or to one of its notes, discussions or checks.
 * @param repository The repository.
 * @param token The access token.
 * @param kind What the item is.
 * @param number Its number.
 * @param detail What its page shows: its identifier, its last commit and how it was merged.
 * @param action What is done.
 * @throws {ForgeError} When GitLab refuses or fails, or when the description or the comment edited changed since it was
 * read.
 */
export async function gitlabAct (repository: ForgeRepository, token: string | null, kind: ForgeKind, number: number, detail: Pick<ForgeItemDetail, 'id' | 'pullRequest'>, action: ForgeAction): Promise<void> {
  const item = { projectPath: repository.path, iid: String(number) }
  const mergeRequests = kind === 'pullRequests'
  switch (action.type) {
    case 'comment': {
      if (action.pending) {
        const discussion = action.discussionId ? DISCUSSION_ID.exec(action.discussionId)?.[1] : null
        if (!mergeRequests || discussion === undefined) {
          throw new ForgeError(400, 'GitLab keeps a review only on a merge request')
        }
        if (action.resolve === false) {
          throw new ForgeError(400, 'GitLab reopens a thread only with a reply sent now')
        }
        await rest(repository, token, 'POST', `merge_requests/${number}/draft_notes`, { note: action.body, ...(discussion ? { in_reply_to_discussion_id: discussion, resolve_discussion: action.resolve === true } : {}) })
        return
      }
      const created = action.thread && !action.discussionId ? 'createDiscussion' : 'createNote'
      await mutate(repository, token, created, { noteableId: detail.id, body: action.body, internal: action.internal, ...(action.discussionId ? { discussionId: action.discussionId } : {}) })
      if (action.discussionId && action.resolve !== null) {
        await mutate(repository, token, 'discussionToggleResolve', { id: action.discussionId, resolve: action.resolve })
      }
      return
    }
    case 'editNote':
      expectNote((await queryGitlab<{ note: { body: string } | null }>(repository, token, () => 'query ($id: NoteID!) { note(id: $id) { body } }', { id: action.noteId })).note?.body, action.base)
      return mutate(repository, token, 'updateNote', { id: action.noteId, body: action.body })
    case 'deleteNote':
      return mutate(repository, token, 'destroyNote', { id: action.noteId })
    case 'hideNote':
    case 'unhideNote':
      throw new ForgeError(400, 'GitLab does not hide comments')
    case 'resolve':
      return mutate(repository, token, 'discussionToggleResolve', { id: action.discussionId, resolve: action.resolved })
    case 'resolveWithIssue': {
      const discussion = DISCUSSION_ID.exec(action.discussionId)?.[1]
      if (!mergeRequests || !discussion) {
        throw new ForgeError(400, 'GitLab opens an issue only about a thread of a merge request')
      }
      await rest(repository, token, 'POST', 'issues', { merge_request_to_resolve_discussions_of: number, discussion_to_resolve: discussion })
      return
    }
    case 'react':
      return mutate(repository, token, action.add ? 'awardEmojiAdd' : 'awardEmojiRemove', { awardableId: action.subjectId, name: action.name })
    case 'approve':
      await rest(repository, token, 'POST', `merge_requests/${number}/${action.approved ? 'approve' : 'unapprove'}`, action.approved && detail.pullRequest?.head ? { sha: detail.pullRequest.head } : undefined)
      return
    case 'subscribe':
      return mutate(repository, token, mergeRequests ? 'mergeRequestSetSubscription' : 'issueSetSubscription', { ...item, subscribedState: action.subscribed })
    case 'lock':
      return mutate(repository, token, mergeRequests ? 'mergeRequestSetLocked' : 'issueSetLocked', { ...item, locked: action.locked })
    case 'todo':
      return action.done ? mutate(repository, token, 'todoMarkDone', { id: action.done }) : mutate(repository, token, 'todoCreate', { targetId: detail.id })
    case 'time': {
      const path = `${mergeRequests ? 'merge_requests' : 'issues'}/${number}`
      if (action.estimate !== null) {
        await (action.estimate.trim()
          ? rest(repository, token, 'POST', `${path}/time_estimate`, { duration: action.estimate.trim() })
          : rest(repository, token, 'POST', `${path}/reset_time_estimate`))
      }
      if (action.spend?.trim()) {
        await rest(repository, token, 'POST', `${path}/add_spent_time`, { duration: action.spend.trim() })
      }
      return
    }
    case 'codeComment':
    case 'fileComment': {
      if (!mergeRequests) {
        throw new ForgeError(400, 'GitLab: only the code of a merge request may be commented on')
      }
      const position = action.type === 'codeComment'
        ? await gitlabPosition(repository, token, number, action.target)
        : { position_type: 'file', ...await diffRefs(repository, token, number), old_path: action.oldPath ?? action.path, new_path: action.path }
      await (action.pending
        ? rest(repository, token, 'POST', `merge_requests/${number}/draft_notes`, { note: action.body, position })
        : rest(repository, token, 'POST', `merge_requests/${number}/discussions`, { body: action.body, position }))
      return
    }
    case 'submitReview': {
      const state = action.event === 'requestChanges' ? 'requested_changes' : 'reviewed'
      await rest(repository, token, 'POST', `merge_requests/${number}/draft_notes/bulk_publish`, { ...(action.body.trim() ? { note: action.body } : {}), reviewer_state: state })
      if (action.event === 'approve') {
        await rest(repository, token, 'POST', `merge_requests/${number}/approve`, detail.pullRequest?.head ? { sha: detail.pullRequest.head } : undefined)
      }
      return
    }
    case 'discardReview': {
      const drafts = await rest<{ id: number }[]>(repository, token, 'GET', `merge_requests/${number}/draft_notes?per_page=100`)
      for (const draft of drafts) {
        await rest(repository, token, 'DELETE', `merge_requests/${number}/draft_notes/${draft.id}`)
      }
      return
    }
    case 'updateBranch':
      if (!action.rebase) {
        throw new ForgeError(400, 'GitLab brings a branch up to date by a rebase only')
      }
      await rest(repository, token, 'PUT', `merge_requests/${number}/rebase`)
      return
    case 'cancelAutoMerge':
      await rest(repository, token, 'POST', `merge_requests/${number}/cancel_auto_merge`).catch(async (error: unknown) => {
        if (!(error instanceof ForgeError) || error.status !== 404) {
          throw error
        }
        await rest(repository, token, 'POST', `merge_requests/${number}/cancel_merge_when_pipeline_succeeds`)
      })
      return
    case 'title':
      return mutate(repository, token, mergeRequests ? 'mergeRequestUpdate' : 'updateIssue', { ...item, title: action.title })
    case 'base':
      if (!mergeRequests) {
        throw new ForgeError(400, 'GitLab: only a merge request has a target branch')
      }
      return mutate(repository, token, 'mergeRequestUpdate', { ...item, targetBranch: action.branch })
    case 'linkItems': {
      if (!mergeRequests) {
        throw new ForgeError(400, 'GitLab: only a merge request links work items')
      }
      const found = await queryGitlab<{ project: { workItems: { nodes: { id: string, iid: string }[] } | null } | null }>(repository, token, () => 'query ($path: ID!, $iids: [String!]) { project(fullPath: $path) { workItems(iids: $iids) { nodes { id iid } } } }', { path: repository.path, iids: action.numbers.map(String) })
      const nodes = found.project?.workItems?.nodes ?? []
      const unknown = action.numbers.filter(wanted => !nodes.some(node => node.iid === String(wanted)))
      if (unknown.length) {
        throw new ForgeError(404, `GitLab: no work item ${unknown.map(wanted => `#${wanted}`).join(', ')} in this project`)
      }
      return mutate(repository, token, 'mergeRequestCreateWorkItemRelations', { ...item, workItemIds: nodes.map(node => node.id), linkType: action.link === 'closes' ? 'CLOSES' : 'RELATED' })
    }
    case 'unlinkItem':
      if (!mergeRequests) {
        throw new ForgeError(400, 'GitLab: only a merge request links work items')
      }
      return mutate(repository, token, 'mergeRequestDestroyWorkItemRelations', { ...item, ids: [action.id] })
    case 'labels':
      await rest(repository, token, 'PUT', `${mergeRequests ? 'merge_requests' : 'issues'}/${number}`, { labels: action.labels.join(',') })
      return
    case 'assignees':
      return mutate(repository, token, mergeRequests ? 'mergeRequestSetAssignees' : 'issueSetAssignees', { ...item, assigneeUsernames: action.usernames, operationMode: 'REPLACE' })
    case 'reviewers':
      if (action.add.length) {
        await mutate(repository, token, 'mergeRequestSetReviewers', { ...item, reviewerUsernames: action.add, operationMode: 'APPEND' })
      }
      if (action.remove.length) {
        await mutate(repository, token, 'mergeRequestSetReviewers', { ...item, reviewerUsernames: action.remove, operationMode: 'REMOVE' })
      }
      return
    case 'rerequestReview': {
      const user = await queryGitlab<{ user: { id: string } | null }>(repository, token, () => 'query ($username: String!) { user(username: $username) { id } }', { username: action.username })
      if (!user.user) {
        throw new ForgeError(404, `GitLab: no user ${action.username}`)
      }
      return mutate(repository, token, 'mergeRequestReviewerRereview', { ...item, userId: user.user.id })
    }
    case 'milestone': {
      const milestone = action.title === null ? 0 : await milestoneId(repository, token, action.title)
      await rest(repository, token, 'PUT', `${mergeRequests ? 'merge_requests' : 'issues'}/${number}`, { milestone_id: milestone })
      return
    }
    case 'requestChanges':
      return mutate(repository, token, 'createNote', { noteableId: detail.id, body: `${action.body.trim()}\n\n${REQUEST_CHANGES}`.trim(), internal: false })
    case 'merge': {
      const sha = action.head ?? detail.pullRequest?.head
      if (!sha) {
        throw new ForgeError(409, 'GitLab: the last commit of the merge request is unknown, read it again')
      }
      const strategy = mergeStrategy(action)
      await mutate(repository, token, 'mergeRequestAccept', {
        ...item,
        sha,
        ...(action.message ? { commitMessage: action.message } : {}),
        ...(action.squash && action.squashMessage ? { squashCommitMessage: action.squashMessage } : {}),
        squash: action.squash,
        shouldRemoveSourceBranch: action.deleteBranch,
        ...(strategy ? { strategy } : {})
      })
      return strategy ? undefined : mergeDone(repository, token, number)
    }
    case 'dequeue': {
      const answer = await queryGitlab<{ project: { mergeRequest: { mergeTrainCar: { id: string } | null } | null } | null }>(
        repository,
        token,
        () => 'query ($path: ID!, $iid: String!) { project(fullPath: $path) { mergeRequest(iid: $iid) { mergeTrainCar { id } } } }',
        { path: repository.path, iid: String(number) }
      )
      const car = answer.project?.mergeRequest?.mergeTrainCar?.id
      if (!car) {
        throw new ForgeError(409, 'GitLab: the merge request is no longer in the merge train')
      }
      return mutate(repository, token, 'mergeTrainsDeleteCar', { carId: car })
    }
    case 'draft':
      return mutate(repository, token, 'mergeRequestSetDraft', { ...item, draft: action.draft })
    case 'applySuggestions':
      if (!mergeRequests || !action.ids.length) {
        throw new ForgeError(400, 'GitLab applies the suggestions of a merge request only')
      }
      await rest(repository, token, 'PUT', '/suggestions/batch_apply', { ids: action.ids.map(Number), ...(action.message ? { commit_message: action.message } : {}) })
      return
    case 'viewFile':
      throw new ForgeError(400, 'GitLab keeps the files viewed in the browser, not on the forge')
    case 'editPending':
      expectNote((await rest<{ note: string }>(repository, token, 'GET', `merge_requests/${number}/draft_notes/${encodeURIComponent(action.id)}`)).note, action.base)
      await rest(repository, token, 'PUT', `merge_requests/${number}/draft_notes/${encodeURIComponent(action.id)}`, { note: action.body })
      return
    case 'deletePending':
      await rest(repository, token, 'DELETE', `merge_requests/${number}/draft_notes/${encodeURIComponent(action.id)}`).catch((error: unknown) => {
        if (!(error instanceof ForgeError && error.status === 404)) {
          throw error
        }
      })
      return
    case 'state':
      return mergeRequests
        ? mutate(repository, token, 'mergeRequestUpdate', { ...item, state: action.open ? 'OPEN' : 'CLOSED' })
        : mutate(repository, token, 'updateIssue', { ...item, stateEvent: action.open ? 'REOPEN' : 'CLOSE' })
    case 'description': {
      if (await currentDescription(repository, token, kind, number) !== action.base) {
        throw new ForgeError(409, 'GitLab: the description changed since it was read, edit it again from its new text')
      }
      return mutate(repository, token, mergeRequests ? 'mergeRequestUpdate' : 'updateIssue', { ...item, description: action.body })
    }
    case 'job':
    case 'pipeline':
      return gitlabPipelineAct(repository, token, action)
    case 'runPipeline':
      if (!mergeRequests) {
        throw new ForgeError(400, 'GitLab: only a merge request runs a pipeline')
      }
      await rest(repository, token, 'POST', `merge_requests/${number}/pipelines`)
      return
    case 'revert':
    case 'cherryPick': {
      const sha = detail.pullRequest?.merged?.commit
      if (!mergeRequests || !sha) {
        throw new ForgeError(400, 'GitLab: only the changes of a merged merge request can be picked')
      }
      return pickChanges(repository, token, number, sha, action)
    }
    case 'sourceBranch': {
      const request = await rest<{ source_branch: string, sha: string, source_project_id: number, target_project_id: number }>(repository, token, 'GET', `merge_requests/${number}`)
      if (request.source_project_id !== request.target_project_id) {
        throw new ForgeError(400, 'GitLab: the source branch belongs to a fork, which the devtool neither deletes nor restores')
      }
      await (action.exists
        ? rest(repository, token, 'POST', 'repository/branches', { branch: request.source_branch, ref: request.sha })
        : rest(repository, token, 'DELETE', `repository/branches/${encodeURIComponent(request.source_branch)}`))
      return
    }
  }
  const unknown: never = action
  throw new ForgeError(400, `GitLab: no such action ${String((unknown as { type?: unknown }).type)}`)
}
